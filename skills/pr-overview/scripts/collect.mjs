#!/usr/bin/env node
// Collects one pull or merge request into a work directory. Usage: collect.mjs <url> <workdir> [--reference <clone>]
import { execFile, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { buffer } from "node:stream/consumers"
import { setTimeout } from "node:timers/promises"
import { parseArgs, promisify } from "node:util"
import { findSpacing, piecesOf, rowsOf } from "./spacing.mjs"

const fail = (message) => {
  console.error(message)
  process.exit(1)
}
process.on("uncaughtException", (error) => fail(error.stderr?.trim() || error.stack))
const execute = promisify(execFile)
const NETWORK = /i\/o timeout|timed out|connection re(set|fused)|stream error|unexpected EOF|could not resolve host|HTTP 50\d/i
/** Every command here only reads, so one that the network interrupted can run again. */
const run = async (command, args, options = {}, attempts = 4) => {
  try {
    return (await execute(command, args, { maxBuffer: 1 << 30, ...options })).stdout
  } catch (error) {
    if (attempts === 1 || !NETWORK.test(error.stderr)) throw error
    await setTimeout(1000)
    return run(command, args, options, attempts - 1)
  }
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { reference: { type: "string" } } })
const [link, out] = positionals
if (!link || !out) fail("Usage: collect.mjs <pull or merge request url> <workdir> [--reference <local clone>]")
const { host, pathname, origin } = new URL(link)
const github = /^\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(pathname)
const gitlab = /^\/(.+?)\/-\/merge_requests\/(\d+)/.exec(pathname)
if (!github && !gitlab) fail(`${link} is not a pull request or merge request link`)
const [, repo, number] = github ?? gitlab
const work = resolve(out)
const clone = join(work, "repo")
await mkdir(work, { recursive: true })

const readGithub = async () => {
  const fields =
    "number,title,body,state,isDraft,url,author,baseRefName,headRefName,baseRefOid,headRefOid,mergeable,reviewDecision,statusCheckRollup,closingIssuesReferences"
  const [view, visibility] = await Promise.all([
    run("gh", ["pr", "view", number, "-R", `${host}/${repo}`, "--json", fields]),
    run("gh", ["api", "--hostname", host, `repos/${repo}`, "--jq", ".visibility"]),
  ])
  const pr = JSON.parse(view)
  const checks = pr.statusCheckRollup.map((check) => ({
    name: check.name ?? check.context,
    result: (check.conclusion || check.state || check.status || "").toLowerCase(),
  }))
  return {
    visibility: visibility.trim(),
    ...{ url: pr.url, number: pr.number, title: pr.title, body: pr.body, author: pr.author.login },
    ...{ state: pr.state.toLowerCase(), draft: pr.isDraft, base: pr.baseRefName, head: pr.headRefName },
    ...{ baseSha: pr.baseRefOid, headSha: pr.headRefOid },
    conflicts: pr.mergeable === "CONFLICTING",
    review: (pr.reviewDecision || "none").toLowerCase(),
    closes: pr.closingIssuesReferences.map((issue) => ({ repo: `${issue.repository.owner.login}/${issue.repository.name}`, number: issue.number })),
    checks: {
      passed: checks.filter(({ result }) => ["success", "neutral", "skipped"].includes(result)).map((c) => c.name),
      failed: checks.filter(({ result }) => /fail|error|cancel|timed_out|action_required/.test(result)).map((c) => c.name),
      pending: checks.filter(({ result }) => /pending|queued|progress|waiting|expected/.test(result)).map((c) => c.name),
    },
  }
}

const readGitlab = async () => {
  const api = async (path) =>
    JSON.parse(await run("glab", ["api", "--hostname", host, `projects/${encodeURIComponent(repo)}${path}`]))
  const [mr, project] = await Promise.all([api(`/merge_requests/${number}`), api("")])
  // The pipeline of a fork belongs to the fork.
  const pipeline = mr.head_pipeline
  const listed = pipeline
    ? await run("glab", ["api", "--hostname", host, `projects/${pipeline.project_id}/pipelines/${pipeline.id}/jobs?per_page=100`])
        .then(JSON.parse)
        .catch(() => [])
    : []
  // Jobs can be unreadable, and a broken configuration fails without any. The pipeline then counts as one check.
  const jobs = pipeline && listed.length === 0 ? [{ name: "pipeline", status: pipeline.status }] : listed
  const closes = await api(`/merge_requests/${number}/closes_issues`).catch(() => [])
  const approvals = await api(`/merge_requests/${number}/approvals`).catch(() => undefined)
  return {
    visibility: project.visibility ?? "unknown",
    ...{ url: mr.web_url, number: mr.iid, title: mr.title, body: mr.description ?? "", author: mr.author.username },
    ...{ state: mr.state === "opened" ? "open" : mr.state, draft: mr.draft, base: mr.target_branch, head: mr.source_branch },
    ...{ baseSha: mr.diff_refs.base_sha, headSha: mr.diff_refs.head_sha },
    conflicts: mr.has_conflicts,
    review: approvals?.approved_by?.length ? "approved" : "none",
    closes: closes.map((issue) => ({ repo: /^\/(.+?)\/-\//.exec(new URL(issue.web_url).pathname)[1], number: issue.iid })),
    checks: {
      passed: jobs.filter((job) => job.status === "success").map((job) => job.name),
      failed: jobs.filter((job) => job.status === "failed" && !job.allow_failure).map((job) => job.name),
      pending: jobs.filter((job) => /pending|running|created|preparing/.test(job.status)).map((job) => job.name),
    },
  }
}

// The code comes from git and not from the forge's diff API, which refuses large requests.
const cloneRepository = async () => {
  if (existsSync(clone)) return
  const helper = github ? "!gh auth git-credential" : "!glab auth git-credential"
  const reference = values.reference ? ["--reference-if-able", resolve(values.reference), "--dissociate"] : []
  const args = ["clone", "--quiet", "--no-checkout", "--filter=blob:none", ...reference]
  await run("git", [...args, "-c", `credential.helper=${helper}`, `${origin}/${repo}.git`, clone])
}

// Screenshots and recordings that the author attached. Only the forge's own uploads count, so that a description cannot
// make this computer fetch another address.
const MEDIA = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" }
const MEDIA_LIMIT = 40_000_000
const findGithubMedia = async () => {
  // The rendered description has addresses that also work for a private repository. They expire after a few minutes.
  const accept = "Accept: application/vnd.github.html+json"
  const html = await run("gh", ["api", "--hostname", host, `repos/${repo}/pulls/${number}`, "-H", accept, "--jq", ".body_html // \"\""])
  const decode = (text) => text.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
  return [...html.matchAll(/<(?:img|video)\b[^>]*>/g)].flatMap(([tag]) => {
    const [, address] = /\ssrc="([^"]+)"/.exec(tag) ?? []
    if (!address) return []
    const url = new URL(decode(address), origin)
    const uploaded = /^(private-)?user-images\.githubusercontent\.com$/.test(url.hostname) || url.pathname.startsWith("/user-attachments/")
    if (url.protocol !== "https:" || !uploaded) return []
    return [{ alt: decode(/\salt="([^"]*)"/.exec(tag)?.[1] ?? ""), read: () => fetch(url, { signal: AbortSignal.timeout(60_000) }) }]
  })
}
const findGitlabMedia = async (body) =>
  [...body.matchAll(/!\[([^\]]*)\]\(\/uploads\/([0-9a-f]{32})\/([^)\s]+)\)/g)].map(([, alt, secret, name]) => ({
    alt,
    read: async () => {
      const path = `projects/${encodeURIComponent(repo)}/uploads/${secret}/${encodeURIComponent(decodeURIComponent(name))}`
      const { stdout } = await execute("glab", ["api", "--hostname", host, path], { encoding: "buffer", maxBuffer: MEDIA_LIMIT })
      const types = Object.entries(MEDIA).find(([, extension]) => name.toLowerCase().replace("jpeg", "jpg").endsWith(`.${extension}`))
      return new Response(stdout, { headers: { "content-type": types?.[0] ?? "" } })
    },
  }))
// What people and bots already said about the request.
const pages = async (command, ...args) => {
  const out = await run(command, ["api", "--hostname", host, "--paginate", ...args])
  // Each page is a list of its own, and the tools print them one after another.
  return JSON.parse(`[${out.trim().replace(/\]\s*\[/g, "],[") || "[]"}]`).flat()
}
const readDiscussion = async () => {
  if (gitlab) {
    const notes = await pages("glab", `projects/${encodeURIComponent(repo)}/merge_requests/${number}/notes?per_page=100&sort=asc`)
    return notes.filter((note) => !note.system).map((note) => ({ author: note.author.username, date: note.created_at, body: note.body, place: note.position && `${note.position.new_path}:${note.position.new_line ?? ""}` }))
  }
  const [reviews, lines, general] = await Promise.all([`pulls/${number}/reviews`, `pulls/${number}/comments`, `issues/${number}/comments`].map((path) => pages("gh", `repos/${repo}/${path}?per_page=100`)))
  return [
    ...reviews.map((entry) => ({ date: entry.submitted_at, author: entry.user?.login, body: entry.body, place: `review, ${entry.state.toLowerCase()}` })),
    ...lines.map((entry) => ({ date: entry.created_at, author: entry.user?.login, body: entry.body, place: `${entry.path}:${entry.line ?? "outdated"}` })),
    ...general.map((entry) => ({ date: entry.created_at, author: entry.user?.login, body: entry.body })),
  ]
}

// The issues that the request names, because they say what it was meant to do. The description can name any repository, and
// this computer can read private ones, so a public request only brings in what the public can read.
const ISSUE_LIMIT = 5
const ISSUE_LINK = github ? /^\/([^/]+\/[^/]+)\/issues\/(\d+)/ : /^\/(.+?)\/-\/(?:issues|work_items)\/(\d+)/
const findIssues = ({ closes, title, body }) => {
  const text = `${title}\n${body}`.replace(/<!--[^]*?-->|```[^]*?```|`[^`\n]*`/g, " ")
  const linked = [...text.matchAll(/https?:\/\/[^\s)\]>"']+/g)].flatMap(([address]) => {
    const url = URL.parse(address)
    const [, place, issue] = (url?.host === host && ISSUE_LINK.exec(url.pathname)) || []
    return issue ? [{ repo: place, number: +issue }] : []
  })
  const named = [...text.matchAll(/(?<![\w/&#-])((?:[\w.-]+\/)+[\w.-]+)?#(\d+)\b/g)].map(([, place = repo, issue]) => ({ repo: place, number: +issue }))
  const all = [...closes, ...named, ...linked]
  const name = (issue) => `${issue.repo}#${issue.number}`.toLowerCase()
  return all.filter((issue, index) => all.findIndex((other) => name(other) === name(issue)) === index)
}
const readIssue = async (issue, isPublic) => {
  const project = github ? `repos/${issue.repo}` : `projects/${encodeURIComponent(issue.repo)}`
  const api = async (path) => JSON.parse(await run(github ? "gh" : "glab", ["api", "--hostname", host, `${project}${path}`]))
  if (isPublic && issue.repo.toLowerCase() !== repo.toLowerCase() && (await api("")).visibility !== "public") return undefined
  const entry = await api(`/issues/${issue.number}`)
  // GitHub numbers pull requests together with issues.
  if (entry.pull_request || (isPublic && entry.confidential)) return undefined
  const place = `${project}/issues/${issue.number}`
  // GitLab only shows comments to someone who is signed in.
  const listed = await pages(github ? "gh" : "glab", `${place}/${github ? "comments" : "notes"}?per_page=100`).catch(() => {
    console.warn(`The comments of ${issue.repo}#${issue.number} could not be read`)
    return []
  })
  const comments = listed.filter((note) => !note.system && !(isPublic && (note.internal || note.confidential))).sort((a, b) => a.created_at.localeCompare(b.created_at))
  return {
    ...{ name: issue.repo.toLowerCase() === repo.toLowerCase() ? `#${issue.number}` : `${issue.repo}#${issue.number}`, title: entry.title },
    ...{ url: entry.html_url ?? entry.web_url, state: entry.state === "opened" ? "open" : entry.state, body: (entry.body ?? entry.description ?? "").trim() },
    comments: comments.map((comment) => ({ author: (comment.user ?? comment.author)?.login ?? comment.author?.username ?? "deleted user", body: comment.body })),
  }
}
const readIssues = async (pr) => {
  const found = findIssues(pr)
  const read = await Promise.all(found.slice(0, ISSUE_LIMIT).map((issue) =>
    readIssue(issue, pr.visibility === "public").catch(() => {
      console.warn(`${issue.repo}#${issue.number} could not be read`)
      return undefined
    }),
  ))
  if (found.length > ISSUE_LIMIT) console.warn(`The request names ${found.length} issues or requests. Only the first ${ISSUE_LIMIT} were looked at.`)
  return read.filter(Boolean)
}

const collectMedia = async (found) => {
  const saved = await Promise.all(found.map(async ({ alt, read }, index) => {
    try {
      const response = await read()
      const extension = MEDIA[response.headers.get("content-type")?.split(";")[0]]
      if (!response.ok || !extension || Number(response.headers.get("content-length")) > MEDIA_LIMIT) return undefined
      const file = `media/${index + 1}.${extension}`
      await writeFile(join(work, file), Buffer.from(await response.arrayBuffer()))
      return { file, alt }
    } catch (error) {
      console.warn(`An attachment could not be downloaded: ${error.message}`)
      return undefined
    }
  }))
  return saved.filter(Boolean)
}

await mkdir(join(work, "media"), { recursive: true })
const readRequest = github ? readGithub() : readGitlab()
const findMedia = github ? findGithubMedia() : readRequest.then(({ body }) => findGitlabMedia(body))
const [{ closes, ...pr }, issues, media, discussion] = await Promise.all([
  readRequest,
  readRequest.then(readIssues),
  findMedia.then(collectMedia),
  readDiscussion().catch(({ stderr, message }) => {
    console.warn(`The discussion could not be read, so look at it on the page of the request: ${(stderr || message).trim()}`)
    return []
  }),
  cloneRepository(),
])
const comments = discussion.filter(({ body }) => body?.trim()).sort((a, b) => a.date.localeCompare(b.date))
const git = (...args) => run("git", ["-c", "core.quotePath=false", ...args], { cwd: clone })
const ref = github ? `refs/pull/${number}/head` : `refs/merge-requests/${number}/head`
await git("fetch", "--quiet", "origin", ref, pr.baseSha)
await git("checkout", "--quiet", "--detach", pr.headSha)
const mergeBase = (await git("merge-base", pr.baseSha, pr.headSha)).trim()
const range = ["-M", mergeBase, pr.headSha]
const patch = await git("diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", ...range)
const status = (await git("diff", "--name-status", "-z", ...range)).split("\0")

const names = []
for (let at = 0; at < status.length && status[at]; ) {
  const kind = status[at][0]
  const renamed = kind === "R" || kind === "C"
  names.push({ kind, path: status[at + (renamed ? 2 : 1)], ...(renamed ? { from: status[at + 1] } : {}) })
  at += renamed ? 3 : 2
}

const KINDS = { A: "added", D: "deleted", M: "modified", R: "renamed", C: "copied", T: "modified" }
const sections = patch === "" ? [] : patch.split(/^(?=diff --git )/m)
if (sections.length !== names.length) fail(`Read ${names.length} files, but the patch has ${sections.length}`)
const files = sections.map((section, index) => {
  const { kind, path, from } = names[index]
  const [head, ...bodies] = section.split(/^(?=@@ )/m)
  const id = `F${index + 1}`
  const hunks = bodies.map((text, at) => {
    const [, oldStart, oldLines = "1", newStart, newLines = "1"] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text)
    const lines = text.split("\n").slice(1)
    const hunk = {
      ...{ id: `${id}.${at + 1}`, text },
      ...{ oldStart: +oldStart, oldLines: +oldLines, newStart: +newStart, newLines: +newLines },
      additions: lines.filter((line) => line.startsWith("+")).length,
      deletions: lines.filter((line) => line.startsWith("-")).length,
    }
    return { ...hunk, spacing: findSpacing(path, hunk) }
  })
  const sum = (key) => hunks.reduce((total, hunk) => total + hunk[key], 0)
  // The place of the file on the request's own diff page.
  const link = github
    ? `${pr.url}/files#diff-${createHash("sha256").update(path).digest("hex")}`
    : `${pr.url}/diffs#${createHash("sha1").update(path).digest("hex")}`
  return { id, path, from, status: KINDS[kind], additions: sum("additions"), deletions: sum("deletions"), link, head, hunks }
})

// The new version of each changed file lets the page show the lines around a change. It is read from git and not from the
// checkout, where a request could have placed a link to a file of this computer.
const FILE_LIMIT = 300_000
const TOTAL_LIMIT = 4_000_000
const changed = files.filter((file) => file.hunks.length > 0 && (file.status === "modified" || file.status === "renamed"))
const batch = spawn("git", ["cat-file", "--batch"], { cwd: clone, stdio: ["pipe", "pipe", "inherit"] })
batch.stdin.end(changed.map(({ path }) => `${pr.headSha}:${path}\n`).join(""))
const blobs = await buffer(batch.stdout)
let at = 0
let embedded = 0
for (const file of changed) {
  const end = blobs.indexOf(10, at)
  const [, type, size] = blobs.toString("utf8", at, end).split(" ")
  if (type !== "blob") fail(`Git has no content for ${file.path}`)
  const content = blobs.subarray(end + 1, end + 1 + Number(size))
  at = end + 2 + Number(size)
  if (content.length > FILE_LIMIT || embedded + content.length > TOTAL_LIMIT) continue
  file.content = content.toString("utf8")
  embedded += content.length
}

// The diff as the agent reads it: every hunk under its id, every line with the number that an anchor uses. Minified code
// and lockfiles have lines that would fill the agent's view on their own.
const shorten = (line, path) => {
  // In a document, a long line is a paragraph to read.
  const limit = /\.(mdx?|txt|rst|adoc)$/i.test(path) ? 4000 : 400
  return line.length > limit ? `${line.slice(0, limit)}… (${line.length - limit} more characters, see repo/)` : line
}
const readable = files.map((file) => {
  const title = `=== ${file.id} ${file.path} (${file.status}${file.from ? ` from ${file.from}` : ""}, +${file.additions} -${file.deletions})`
  const hunks = file.hunks.map((hunk) => {
    const rows = rowsOf(hunk, true)
    const pieces = hunk.spacing ? piecesOf(rows) : [rows]
    const hidden = hunk.additions + hunk.deletions - (hunk.spacing?.additions ?? 0) - (hunk.spacing?.deletions ?? 0)
    const numbered = pieces.map((piece) => piece.flatMap(({ mark, text, before, after, spaced, end }) => {
      const label = { "-": "old", "+": "new" }[mark] ?? (spaced ? " ~ " : "   ")
      return [`${label} ${String(mark === "-" ? before : after).padStart(5)} ${mark}${shorten(text, file.path)}`, ...(end ? [`          ${end}`] : [])]
    }).join("\n"))
    const header = `--- ${hunk.id} ${hunk.text.slice(0, hunk.text.indexOf("\n"))}`
    if (!hunk.spacing) return [header, ...numbered].join("\n")
    return [`${header}\n(${hidden} of its changed lines only changed in spacing. They are left out, or marked with ~)`, numbered.join("\n...\n")].join("\n")
  })
  return [title, ...(hunks.length ? hunks : ["(no text changes: binary, mode, or pure rename)"])].join("\n")
})

const total = (key) => files.reduce((sum, file) => sum + file[key], 0)
const request = { forge: github ? "github" : "gitlab", host, repo, ...pr, issues: issues.map(({ name, title, url, state }) => ({ name, title, url, state })), mergeBase, media, collectedAt: new Date().toISOString() }
await Promise.all([
  writeFile(join(work, "request.json"), JSON.stringify(request, null, 2)),
  writeFile(join(work, "diff.json"), JSON.stringify(files)),
  writeFile(join(work, "discussion.txt"), comments.map(({ author, date, place, body }) => `=== ${author ?? "deleted user"}, ${date}${place ? `, ${place}` : ""}\n${body.trim()}\n`).join("\n")),
  writeFile(join(work, "issues.txt"), issues.map(({ name, title, state, url, body, comments }) => [`=== ${name} ${title} (${state}, ${url})`, body, ...comments.map((comment) => `--- comment by ${comment.author}\n${comment.body.trim()}`)].join("\n\n") + "\n").join("\n")),
  writeFile(join(work, "diff.txt"), readable.join("\n\n") + "\n"),
])
console.log(`${pr.title}\n${files.length} files, +${total("additions")} -${total("deletions")}, head ${pr.headSha.slice(0, 7)}, ${pr.visibility} repository\n`)
const spacingOf = (file) => file.hunks.reduce((sum, { additions, deletions, spacing }) => sum + (spacing ? additions + deletions - spacing.additions - spacing.deletions : 0), 0)
let line = 1
console.log("The number after @ is the line of diff.txt where the file starts.")
for (const [index, file] of files.entries()) {
  const spacing = spacingOf(file)
  console.log(`${file.id.padEnd(5)}${`+${file.additions} -${file.deletions}`.padEnd(13)}${String(file.hunks.length).padStart(3)} hunks  @${String(line).padEnd(6)} ${file.path}${spacing > 0 ? `  (${spacing} of these lines only changed in spacing)` : ""}`)
  line += readable[index].split("\n").length + 1
}
if (media.length === 0) console.log("\nThe author attached no pictures or videos.")
else console.log(`\nAttached by the author, in the order of the description:\n${media.map(({ file, alt }) => `${file}  ${alt}`).join("\n")}`)
const quiet = files.reduce((sum, file) => sum + spacingOf(file), 0)
if (quiet > 0) console.log(`\n${quiet} of the changed lines only changed in spacing. diff.txt leaves them out, and the page hides them until the reader asks.`)
if (issues.length > 0) console.log(`\nIssues that the request names: ${join(work, "issues.txt")}\n${issues.map(({ name, title }) => `${name}  ${title}`).join("\n")}`)
console.log(`\nDescription and checks: ${join(work, "request.json")}\nDiscussion, ${comments.length} entries: ${join(work, "discussion.txt")}\nDiff with ids:          ${join(work, "diff.txt")}\nCode at the head:       ${clone}`)
