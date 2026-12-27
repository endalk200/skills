// Finds the lines of a hunk whose text stayed the same and only got another indentation. The collector stores what it
// finds, and the page is built with this file too, so it uses nothing from Node.

// Indentation has a meaning in these files, so a change of it is a change of the code.
const INDENTED = /\.(py|pyi|pyx|ya?ml|haml|pug|jade|slim|sass|styl|coffee|nim|hs|lhs|elm|fs|fsx|gd|mk|mdx?|rst)$|(^|\/)(GNU)?[Mm]akefile$/
// Comparing takes memory for every pair of lines. A hunk above this keeps its ordinary diff.
const PAIRS = 40_000_000

/** The two sides of a hunk. A last line without a line break differs from the same line with one. */
const sidesOf = (hunk) => {
  const old = []
  const now = []
  let last = []
  for (const row of hunk.text.replace(/\n$/, "").split("\n").slice(1)) {
    if (row.startsWith("\\")) {
      for (const line of last) line.end = row
      continue
    }
    last = []
    if (row[0] !== "+") last.push(old[old.push({ text: row.slice(1) }) - 1])
    if (row[0] !== "-") last.push(now[now.push({ text: row.slice(1) }) - 1])
  }
  return { old, now }
}

/** Runs of equal lines as [index before, index after, length], with the counts that remain, or undefined. */
export const findSpacing = (path, hunk) => {
  if (INDENTED.test(path) || hunk.additions === 0 || hunk.deletions === 0) return undefined
  const { old, now } = sidesOf(hunk)
  const key = ({ text, end = "" }) => `${text.trim()}${end}`
  const [a, b] = [old.map(key), now.map(key)]
  if (a.length * b.length > PAIRS) return undefined
  // The longest common sequence, from the end, so that walking it from the start keeps the first match.
  const width = b.length + 1
  const best = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const at = i * width + j
      best[at] = a[i] === b[j] ? best[at + width + 1] + 1 : Math.max(best[at + width], best[at + 1])
    }
  }
  const runs = []
  let moved = 0
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      const run = runs.at(-1)
      if (run && run[0] + run[2] === i && run[1] + run[2] === j) run[2]++
      else runs.push([i, j, 1])
      if (old[i].text !== now[j].text) moved++
      i++
      j++
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++
    else j++
  }
  if (moved === 0) return undefined
  return { runs, additions: b.length - best[0], deletions: a.length - best[0] }
}

/** Every line of a hunk with its place. A line that only got another indentation is unchanged, and `spaced`. */
export const rowsOf = (hunk, hideSpacing) => {
  const rows = []
  if (!hideSpacing || !hunk.spacing) {
    // An empty range names the line before it, as in a file that is new.
    let before = hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart
    let after = hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart
    for (const row of hunk.text.replace(/\n$/, "").split("\n").slice(1)) {
      if (row.startsWith("\\")) {
        rows.at(-1).end = row
        continue
      }
      rows.push({ mark: row[0], text: row.slice(1), before, after })
      if (row[0] !== "+") before++
      if (row[0] !== "-") after++
    }
    return rows
  }
  const { old, now } = sidesOf(hunk)
  let i = 0
  let j = 0
  const place = () => ({ before: hunk.oldStart + i, after: hunk.newStart + j })
  for (const [oldAt, newAt, length] of [...hunk.spacing.runs, [old.length, now.length, 0]]) {
    for (; i < oldAt; i++) rows.push({ mark: "-", ...old[i], ...place() })
    for (; j < newAt; j++) rows.push({ mark: "+", ...now[j], ...place() })
    for (const end = i + length; i < end; i++, j++) rows.push({ mark: " ", ...now[j], ...place(), spaced: old[i].text !== now[j].text })
  }
  return rows
}

/** Splits rows where many lines in a row are unchanged. `keep` says which unchanged lines must stay. */
export const piecesOf = (rows, keep = () => false, around = 3) => {
  const shown = new Uint8Array(rows.length)
  rows.forEach((row, index) => {
    if (row.mark !== " " || keep(row)) shown.fill(1, Math.max(0, index - around), index + around + 1)
  })
  const pieces = []
  rows.forEach((row, index) => {
    if (shown[index]) (shown[index - 1] ? pieces.at(-1) : pieces[pieces.push([]) - 1]).push(row)
  })
  return pieces
}

/** Rows as the text of a hunk. */
export const hunkText = (rows) => {
  const olds = rows.filter(({ mark }) => mark !== "+").length
  const news = rows.filter(({ mark }) => mark !== "-").length
  const start = (value, count) => (count === 0 ? value - 1 : value)
  const header = `@@ -${start(rows[0].before, olds)},${olds} +${start(rows[0].after, news)},${news} @@`
  return `${[header, ...rows.flatMap(({ mark, text, end }) => (end ? [mark + text, end] : [mark + text]))].join("\n")}\n`
}
