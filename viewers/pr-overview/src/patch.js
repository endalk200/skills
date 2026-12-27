import { processFile } from "@pierre/diffs"
import { request } from "./review.js"

export const parsePatch = (file, hunks, name) => {
  const text = file.head + hunks.map((hunk) => hunk.text).join("")
  const diff = processFile(text, { isGitDiff: true, cacheKey: `${request.headSha}:${name}` })
  if (diff !== undefined) diff.lang = file.language
  return diff
}

const splitLines = (text) => text.split(/(?<=\n)/)

/** The file as it was before the change. The page carries only the new version, and the patch leads back. */
export const oldContent = (file) => {
  const lines = splitLines(file.content)
  const old = []
  let at = 0
  for (const hunk of file.hunks) {
    // An empty range names the line before it.
    const start = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1
    old.push(...lines.slice(at, start))
    at = start + hunk.newLines
    const rows = splitLines(hunk.text).slice(1)
    rows.forEach((row, index) => {
      if (row[0] !== " " && row[0] !== "-") return
      const last = rows[index + 1]?.startsWith("\\")
      old.push(last ? row.slice(1).replace(/\n$/, "") : row.slice(1))
    })
  }
  return [...old, ...lines.slice(at)].join("")
}

/** The lines of a hunk around an anchor, as a hunk of their own. */
export const excerpt = (hunk, { line, end = line, side = "new" }, { around = 2, most = 16 } = {}) => {
  let before = hunk.oldStart
  let after = hunk.newStart
  const rows = hunk.text.replace(/\n$/, "").split("\n").slice(1).filter((row) => !row.startsWith("\\")).map((text) => {
    const row = { text, before, after }
    if (text[0] !== "+") before++
    if (text[0] !== "-") after++
    return row
  })
  const isAt = ({ text, before, after }, wanted) =>
    side === "new" ? text[0] !== "-" && after === wanted : text[0] !== "+" && before === wanted
  const first = line === undefined ? 0 : Math.max(0, rows.findIndex((row) => isAt(row, line)) - around)
  const last = line === undefined ? most : rows.findIndex((row) => isAt(row, end)) + around + 1
  const shown = rows.slice(first, Math.min(last, first + most))
  const olds = shown.filter(({ text }) => text[0] !== "+").length
  const news = shown.filter(({ text }) => text[0] !== "-").length
  const start = (value, count) => (count === 0 ? value - 1 : value)
  const header = `@@ -${start(shown[0].before, olds)},${olds} +${start(shown[0].after, news)},${news} @@`
  return { text: `${[header, ...shown.map(({ text }) => text)].join("\n")}\n`, cut: last - first > most }
}
