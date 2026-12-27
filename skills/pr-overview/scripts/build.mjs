#!/usr/bin/env node
// Checks <workdir>/review.json against the diff, and writes the page to <workdir>/page. Usage: build.mjs <workdir>
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { extname, join, resolve, sep } from "node:path"
import { runInThisContext } from "node:vm"
import { brotliDecompressSync } from "node:zlib"

const work = process.argv[2] && resolve(process.argv[2])
if (!work) {
  console.error("Usage: build.mjs <workdir>")
  process.exit(1)
}
const viewer = join(import.meta.dirname, "..", "viewer")
const json = async (path) => JSON.parse(await readFile(path, "utf8"))
/** The viewer is stored compressed, which makes it six times smaller. */
const shipped = async (name) => brotliDecompressSync(await readFile(join(viewer, `${name}.br`))).toString()
const [request, files, review] = await Promise.all(
  ["request.json", "diff.json", "review.json"].map((name) => json(join(work, name))),
)

const problems = []
const need = (value, place) => {
  if (typeof value !== "string" || value.trim() === "") problems.push(`${place} is missing`)
}
const oneOf = (value, allowed, place) => {
  if (!allowed.includes(value)) problems.push(`${place} is ${JSON.stringify(value)}, but must be one of: ${allowed.join(", ")}`)
}
const list = (value, place) => {
  if (value === undefined || Array.isArray(value)) return value ?? []
  problems.push(`${place} must be a list`)
  return []
}

const hunkFile = new Map()
const byId = new Map(files.map((file) => [file.id, file]))
const byPath = new Map(files.map((file) => [file.path, file]))
// A file without text changes still has to be placed, so it stands in for its own hunk.
const unitsOf = (file) => (file.hunks.length === 0 ? [file.id] : file.hunks.map((hunk) => hunk.id))
for (const file of files) for (const unit of unitsOf(file)) hunkFile.set(unit, file)

const checkAnchor = (at, place) => {
  if (at === undefined) return problems.push(`${place}.at is missing`)
  const file = byPath.get(at.file)
  if (!file) return problems.push(`${place}.at names ${at.file}, which this diff does not change`)
  if (at.line === undefined) return
  const side = at.side ?? "new"
  oneOf(side, ["new", "old"], `${place}.at.side`)
  const inside = (line) =>
    file.hunks.some((hunk) => line >= hunk[`${side}Start`] && line < hunk[`${side}Start`] + hunk[`${side}Lines`])
  if (!inside(at.line)) problems.push(`${place}.at points to ${side} line ${at.line} of ${at.file}, which is outside the diff`)
  if (at.end !== undefined && (at.end < at.line || !inside(at.end))) problems.push(`${place}.at.end is ${at.end}, which is outside the diff`)
}

need(review.title, "title")
need(review.summary, "summary")
need(review.description, "description")
if (review.background !== undefined) need(review.background, "background")
for (const [name, text] of Object.entries(review.danger ?? {})) {
  oneOf(name, ["door", "blastRadius", "notice", "deploy"], "A name in danger")
  need(text, `danger.${name}`)
}
const diagrams = []
const checkDiagram = (diagram, place) => {
  need(diagram.title, `${place}.title`)
  need(diagram.mermaid, `${place}.mermaid`)
  diagrams.push({ source: diagram.mermaid, place })
}
list(review.diagrams, "diagrams").forEach((diagram, i) => checkDiagram(diagram, `diagrams[${i}]`))
list(review.attention, "attention").forEach((item, i) => {
  const place = `attention[${i}]`
  oneOf(item.ask, ["decide", "check", "know"], `${place}.ask`)
  need(item.title, `${place}.title`)
  need(item.body, `${place}.body`)
  checkAnchor(item.at, place)
})
list(review.behavior, "behavior").forEach((row, i) => {
  need(row.before, `behavior[${i}].before`)
  need(row.after, `behavior[${i}].after`)
})
list(review.asked, "asked").forEach((row, i) => {
  const place = `asked[${i}]`
  need(row.what, `${place}.what`)
  oneOf(row.verdict, ["done", "partly", "missing", "extra", "elsewhere"], `${place}.verdict`)
  need(row.evidence, `${place}.evidence`)
  if (row.at) checkAnchor(row.at, place)
  else if (["done", "extra"].includes(row.verdict)) problems.push(`${place}.at is missing, and something that was built needs the lines that show it`)
})
list(review.claims, "claims").forEach((claim, i) => {
  const place = `claims[${i}]`
  need(claim.claim, `${place}.claim`)
  oneOf(claim.verdict, ["confirmed", "partly", "contradicted", "unverified"], `${place}.verdict`)
  need(claim.evidence, `${place}.evidence`)
  if (claim.at) checkAnchor(claim.at, place)
  else if (["partly", "contradicted"].includes(claim.verdict)) problems.push(`${place}.at is missing, and a claim that is not true needs the lines that show it`)
})

const MEDIA = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".mov", ".webm"]
const mediaFiles = new Set()
for (const [i, entry] of list(review.media, "media").entries()) {
  need(entry.title, `media[${i}].title`)
  const shots = list(entry.shots, `media[${i}].shots`)
  if (shots.length === 0) problems.push(`media[${i}].shots is empty`)
  for (const [s, shot] of shots.entries()) {
    const place = `media[${i}].shots[${s}].file`
    const path = resolve(work, shot.file ?? "")
    const inside = path.startsWith(join(work, "media") + sep)
    if (!inside || !MEDIA.includes(extname(path).toLowerCase())) problems.push(`${place} must be a picture or video in media/`)
    else if (!(await stat(path).catch(() => undefined))?.isFile()) problems.push(`${place} is ${shot.file}, which does not exist`)
    else mediaFiles.add(shot.file)
  }
}

const placed = new Map()
const groups = list(review.groups, "groups")
if (groups.length === 0) problems.push("groups is empty")
groups.forEach((group, i) => {
  const place = `groups[${i}]`
  need(group.title, `${place}.title`)
  need(group.description, `${place}.description`)
  need(group.area, `${place}.area`)
  need(group.reason, `${place}.reason`)
  oneOf(group.level, ["close", "look", "skim"], `${place}.level`)
  if (group.diagram) checkDiagram(group.diagram, `${place}.diagram`)
  list(group.notes, `${place}.notes`).forEach((note, n) => {
    need(note.body, `${place}.notes[${n}].body`)
    checkAnchor(note.at, `${place}.notes[${n}]`)
  })
  const parts = list(group.parts, `${place}.parts`)
  if (parts.length === 0) problems.push(`${place}.parts is empty`)
  parts.forEach((part, p) => {
    const where = `${place}.parts[${p}]`
    need(part.title, `${where}.title`)
    need(part.description, `${where}.description`)
    const units = list(part.hunks, `${where}.hunks`).flatMap((id) => {
      if (byId.has(id)) return unitsOf(byId.get(id))
      if (hunkFile.has(id)) return [id]
      problems.push(`${where}.hunks has ${id}, which does not exist`)
      return []
    })
    if (units.length === 0) problems.push(`${where}.hunks is empty`)
    for (const unit of units) {
      if (placed.has(unit)) problems.push(`${unit} (${hunkFile.get(unit).path}) is in ${placed.get(unit)} and in ${where}`)
      placed.set(unit, where)
    }
    part.units = units
  })
})
for (const [unit, file] of hunkFile) if (!placed.has(unit)) problems.push(`${unit} (${file.path}) is in no group`)

const mermaid = diagrams.length > 0 ? await shipped("mermaid.js") : ""
if (mermaid) {
  runInThisContext(mermaid)
  for (const { source, place } of diagrams) {
    await globalThis.mermaid.parse(source).catch((error) => problems.push(`${place}.mermaid: ${error.message}`))
  }
}

if (problems.length > 0) {
  console.error(`review.json has ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n- ${problems.join("\n- ")}`)
  process.exit(1)
}

// Grammars are large, so the page carries only the ones that this diff needs.
const { extensions, languages, grammars: known } = JSON.parse(await shipped("languages.json"))
const languageOf = (path) => {
  const name = path.split("/").at(-1)
  const parts = name.split(".")
  const candidates = [name, ...parts.map((_, i) => parts.slice(i + 1).join("."))]
  const found = candidates.map((candidate) => extensions[candidate]).find((language) => language in languages)
  return found ?? "text"
}
for (const file of files) file.language = languageOf(file.path)
const used = [...new Set(files.map((file) => file.language))].filter((language) => language !== "text")
const names = [...new Set(used.flatMap((language) => languages[language]))]
const grammars = {
  languages: Object.fromEntries(used.map((language) => [language, languages[language]])),
  grammars: Object.fromEntries(names.map((name) => [name, known[name]])),
}

const [page, css, app, worker] = await Promise.all(["index.html", "app.css", "app.js", "worker.js"].map(shipped))
const escapeHtml = (value) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
const data = (value) => JSON.stringify(value).replaceAll("<", "\\u003c")
const code = (value) => value.replace(/<(?=\/script|!--)/gi, "<\\")
const parts = {
  title: escapeHtml(`#${request.number} ${review.title}`),
  ...{ css, app: code(app), worker: code(worker), mermaid: code(mermaid) },
  ...{ data: data({ request, files, review }), grammars: data(grammars) },
}
const html = page.replace(/\{\{(\w+)\}\}/g, (_, name) => parts[name])
const output = join(work, "page")
await rm(output, { recursive: true, force: true })
await mkdir(output)
await writeFile(join(output, "index.html"), html)
for (const file of mediaFiles) await cp(join(work, file), join(output, file))

// The page contains the diff and the changed files, so a secret in them becomes public with it.
const SECRET = /AKIA[0-9A-Z]{16}|gh[pousr]_\w{30,}|glpat-[\w-]{20}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY/
for (const file of files) if (SECRET.test(file.content ?? "") || file.hunks.some((hunk) => SECRET.test(hunk.text))) console.warn(`Possible secret in ${file.path}`)
if (request.issues?.length > 0 && !review.asked?.length) console.warn(`The request names ${request.issues.map(({ name }) => name).join(", ")}, but "asked" is empty. Leave it so only when issues.txt says nothing about this change.`)
console.log(`${groups.length} groups hold all ${hunkFile.size} hunks. Every anchor is in the diff.\n${join(output, "index.html")} (${(html.length / 1e6).toFixed(1)} MB${mediaFiles.size > 0 ? `, and ${mediaFiles.size} pictures or videos` : ""})`)
