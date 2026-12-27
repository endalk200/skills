const embedded = (id) => document.getElementById(id).textContent
export const { request, files, review } = JSON.parse(embedded("data"))
export const { languages, grammars } = JSON.parse(embedded("grammars"))
export const workerSource = embedded("worker")
export const mermaidSource = () => embedded("mermaid")

export const LEVELS = {
  close: { name: "Read closely", short: "closely" },
  look: { name: "Look over", short: "to look over" },
  skim: { name: "Skim", short: "to skim" },
}
export const ASKS = { decide: "Decide", check: "Check", know: "Know" }
// In the order in which the page shows them.
export const ANSWERS = { missing: "Missing", partly: "Partly", extra: "Not asked for", done: "Done", elsewhere: "Not in this one" }
export const VERDICTS = { confirmed: "Confirmed", partly: "Partly", contradicted: "Contradicted", unverified: "Not verified" }

/** What is left to read of a hunk. Lines that only changed in spacing are not. */
export const counted = (hunk) => ({ additions: (hunk.spacing ?? hunk).additions, deletions: (hunk.spacing ?? hunk).deletions })
export const byPath = new Map(files.map((file) => [file.path, file]))
export const units = new Map()
for (const file of files) {
  if (file.hunks.length === 0) units.set(file.id, { file, additions: 0, deletions: 0 })
  for (const hunk of file.hunks) units.set(hunk.id, { file, hunk, ...counted(hunk) })
}
export const sum = (rows) =>
  rows.reduce((t, r) => ({ additions: t.additions + r.additions, deletions: t.deletions + r.deletions }), { additions: 0, deletions: 0 })
export const linesIn = ({ additions, deletions }) => additions + deletions
export const totals = sum(files)
export const toRead = sum([...units.values()])
export const spacingLines = linesIn(totals) - linesIn(toRead)

export const groups = review.groups.map((group, index) => {
  const rows = group.parts.flatMap((part) => part.units.map((id) => units.get(id)))
  return {
    ...{ notes: [], ...group, index, page: `g${index + 1}`, size: sum(rows) },
    files: new Set(rows.map(({ file }) => file)).size,
    units: new Set(group.parts.flatMap((part) => part.units)),
  }
})
export const attention = review.attention ?? []

export const hunkAt = ({ file, line, side = "new" }) => {
  const target = byPath.get(file)
  if (line === undefined) return target.hunks[0]
  return target.hunks.find((hunk) => line >= hunk[`${side}Start`] && line < hunk[`${side}Start`] + hunk[`${side}Lines`])
}
export const unitAt = (at) => hunkAt(at)?.id ?? byPath.get(at.file).id
export const groupOf = (at) => groups.find((group) => group.units.has(unitAt(at)))
export const placeName = ({ file, line, end }) =>
  `${file.split("/").at(-1)}${line === undefined ? "" : `:${line}${end > line ? `–${end}` : ""}`}`

// A sandboxed page has no storage. What the reader chose then lasts only while the page stays open.
const store = (key, fallback) => {
  let value = fallback
  try {
    value = { ...fallback, ...JSON.parse(localStorage.getItem(key)) }
  } catch {}
  return {
    value,
    save: () => {
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {}
    },
  }
}
const read = store(`pr-overview:${request.url}@${request.headSha}`, {})
const chosen = store("pr-overview:view", { rail: true, wrap: true, words: true, hideSpacing: true })
export const view = chosen.value
view.theme ??= matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
export const choose = (changes) => {
  Object.assign(view, changes)
  chosen.save()
}
export const isRead = (group) => read.value[group.page] === true
export const setRead = (group, done) => {
  read.value[group.page] = done
  read.save()
}
export const readCount = () => groups.filter(isRead).length
