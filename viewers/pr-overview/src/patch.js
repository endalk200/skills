import { processFile } from "@pierre/diffs"
import { hunkText, piecesOf, rowsOf } from "../../../skills/pr-overview/scripts/spacing.mjs"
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

/** The hunks as the reader sees them. Without its spacing changes, a hunk can fall apart into a few small ones, or vanish. */
export const visibleHunks = (hunks, hideSpacing, isAnchored) =>
  hunks.flatMap((hunk) => {
    if (!hideSpacing || !hunk.spacing) return [hunk]
    return piecesOf(rowsOf(hunk, true), (row) => isAnchored(hunk, row)).map((rows) => ({ text: hunkText(rows) }))
  })

/** Whether an anchor covers a line. A line without a change has a number on both sides. */
export const isAt = ({ mark, before, after }, { line, end = line, side = "new" }) => {
  const number = side === "new" ? after : before
  return mark !== (side === "new" ? "-" : "+") && number >= line && number <= end
}

/** The lines of a hunk around an anchor, as a hunk of their own. */
export const excerpt = (hunk, at, { around = 2, most = 16 } = {}) => {
  const rows = rowsOf(hunk, true)
  const first = at.line === undefined ? 0 : Math.max(0, rows.findIndex((row) => isAt(row, at)) - around)
  const last = at.line === undefined ? most : rows.findLastIndex((row) => isAt(row, at)) + around + 1
  return { text: hunkText(rows.slice(first, Math.min(last, first + most))), cut: last - first > most }
}
