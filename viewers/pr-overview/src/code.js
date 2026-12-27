import { CodeView, FileDiff, registerCustomLanguage, registerCustomTheme } from "@pierre/diffs"
import { getOrCreateWorkerPoolSingleton } from "@pierre/diffs/worker"
import pierreDark from "@pierre/theme/pierre-dark"
import pierreLight from "@pierre/theme/pierre-light"
import { counts, h, inline, link, plural, prose } from "./dom.js"
import { excerpt, isAt, oldContent, parsePatch, visibleHunks } from "./patch.js"
import { ASKS, attention, counted, files, grammars, groupOf, hunkAt, languages, linesIn, request, sum, unitAt, units, view, workerSource } from "./review.js"

for (const theme of [pierreDark, pierreLight]) registerCustomTheme(theme.name, async () => ({ default: theme }))
for (const [name, parts] of Object.entries(languages)) {
  registerCustomLanguage(name, async () => ({ default: parts.map((part) => grammars[part]) }))
}
const theme = { dark: "pierre-dark", light: "pierre-light" }
const wordDiff = () => (view.words ? "word-alt" : "none")

// A worker cannot be loaded by address from a sandbox or from disk, so it starts from text in the page.
const workers = (() => {
  try {
    const address = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }))
    return getOrCreateWorkerPoolSingleton({
      poolOptions: { workerFactory: () => new Worker(address) },
      highlighterOptions: { theme, langs: Object.keys(languages), lineDiffType: wordDiff() },
    })
  } catch {
    return undefined
  }
})()

const appearance = () => ({
  ...{ theme, themeType: view.theme, diffStyle: view.layout, overflow: view.wrap ? "wrap" : "scroll", lineDiffType: wordDiff() },
})

// The scroller only knows files, so the heading of a part is a file with one empty line. Without its gutter, that line is
// the space below the text.
const HEADING_CSS = `
  pre[data-file] [data-gutter] { display: none }
  pre[data-file] [data-code] { grid-template-columns: minmax(0, 1fr) }
  pre[data-file] [data-content] { grid-column: 1 }
  pre[data-file] * { background: transparent !important }`

const noteNode = (note) => {
  if (note.part) return h("div", { class: "part-text" }, prose(note.part.description))
  if (note.empty) return h("div", { class: "part-text quiet" }, note.empty)
  return h("div", { class: "note" },
    h("div", { class: "note-head" }, h("span", { class: `ask ${note.ask ?? "note"}` }, note.ask ? ASKS[note.ask] : "Note"), note.title && inline(note.title, "strong")),
    prose(note.body),
  )
}

const annotate = (file, hunks, notes, isVisible) => {
  const wanted = new Set(hunks)
  const rows = notes
    .filter(({ at }) => at.file === file.path && (at.line === undefined || wanted.has(hunkAt(at))))
    .map((note) => ({ side: note.at.side === "old" ? "deletions" : "additions", lineNumber: note.at.line === undefined ? 0 : (note.at.end ?? note.at.line), metadata: note }))
  if (isVisible) return rows
  const empty = hunks.length === 0 ? "No text changes: this file is binary, was only renamed, or changed its mode." : "Only the spacing changed here."
  return [...rows, { side: "additions", lineNumber: 0, metadata: { empty } }]
}

/** One scroller with any number of files, of which only the visible ones exist in the page. */
export const openCode = ({ root, items: wanted, intro, outro, onMove }) => {
  const entries = new Map()
  const sources = new WeakMap()
  const hides = (entry) => view.hideSpacing && !entry.spaced
  const make = (id, entry, version = 0) => {
    const { file, hunks, notes, heading } = entry
    if (heading) {
      const annotations = [{ lineNumber: 0, metadata: { part: heading } }]
      return { id, type: "file", version, file: { name: `${id}.txt`, contents: "", lang: "text" }, annotations }
    }
    const anchors = notes.filter(({ at }) => at.file === file.path && at.line !== undefined)
    const visible = visibleHunks(hunks, hides(entry), (hunk, row) => anchors.some(({ at }) => hunkAt(at) === hunk && isAt(row, at)))
    const fileDiff = parsePatch(file, visible, `${id}:${hunks.length}:${hides(entry)}`)
    sources.set(fileDiff, id)
    return { id, type: "diff", version, fileDiff, annotations: annotate(file, hunks, notes, visible.length > 0) }
  }
  const items = wanted.map((entry) => {
    entries.set(entry.id, entry)
    return make(entry.id, entry)
  })
  const replace = (id, changes) => {
    const item = scroller.getItem(id)
    scroller.updateItem({ ...item, ...changes, version: (item.version ?? 0) + 1 })
  }
  const change = (id, changes) => {
    const { fileDiff, annotations } = make(id, Object.assign(entries.get(id), changes))
    replace(id, { fileDiff, annotations, collapsed: false })
  }
  const showWholeFile = (id) => change(id, { hunks: entries.get(id).file.hunks })
  const toggle = (id) => replace(id, { collapsed: !scroller.getItem(id).collapsed })

  const headerNode = (item) => {
    const { file, hunks, heading } = entries.get(item.id)
    const hidden = hides(entries.get(item.id))
    if (heading) return h("div", { class: "part-title" }, h("h2", {}, heading.title))
    const slash = file.path.lastIndexOf("/") + 1
    const missing = file.hunks.length - hunks.length
    const spacing = linesIn(sum(hunks)) - linesIn(sum(hunks.map(counted)))
    return h("div", { class: "file-title" },
      h("button", { class: "fold", "aria-expanded": String(!item.collapsed), "aria-label": item.collapsed ? "Show this file" : "Fold this file", onclick: () => toggle(item.id) }),
      h("span", { class: "path", title: file.from ? `${file.from} → ${file.path}` : file.path }, h("span", { class: "folder" }, file.path.slice(0, slash)), h("b", {}, file.path.slice(slash))),
      file.status !== "modified" && h("span", { class: "tag" }, file.status),
      missing > 0 && h("button", { class: "small", title: "The other changes in this file belong to another part", onclick: () => showWholeFile(item.id) }, `Show ${plural(missing, "more change")}`),
      hidden && spacing > 0 && h("button", { class: "small", title: "These lines only changed in spacing, such as their indentation", onclick: () => change(item.id, { spaced: true }) }, `Show ${plural(spacing, "spacing change")}`),
      counts(sum(hidden ? hunks.map(counted) : hunks)),
      link(file.link, request.forge === "github" ? "GitHub" : "GitLab"),
    )
  }

  const loadDiffFiles = async (fileDiff) => {
    const id = sources.get(fileDiff)
    const { file, hunks } = entries.get(id)
    if (file.content === undefined) throw new Error(`${file.path} is too large to carry its unchanged lines`)
    // Unchanged lines around a few hunks would hide the other changes, so the whole file takes their place first.
    if (hunks.length < file.hunks.length) showWholeFile(id)
    return { oldFile: { name: file.from ?? file.path, contents: oldContent(file) }, newFile: { name: file.path, contents: file.content } }
  }

  const scroller = new CodeView(
    {
      ...appearance(),
      stickyHeaders: true,
      hunkSeparators: "line-info",
      expansionLineCount: 20,
      loadDiffFiles,
      unsafeCSS: HEADING_CSS,
      layout: { paddingTop: 0, paddingBottom: 0, gap: 16 },
      renderCustomHeader: (_, context) => headerNode(context.item),
      renderAnnotation: (annotation) => noteNode(annotation.metadata),
      renderCodeViewHeader: () => intro,
      renderCodeViewFooter: () => outro,
    },
    workers,
  )
  scroller.setup(root)
  scroller.setItems(items)
  scroller.render(true)

  const diffs = items.filter((item) => item.type === "diff").map(({ id }) => id)
  /** The last of these items whose top the reader has passed. */
  const passed = (ids, top) => {
    let [low, high] = [0, ids.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (scroller.getTopForItem(ids[middle]) <= top + 60) low = middle + 1
      else high = middle
    }
    return low - 1
  }
  if (onMove) {
    const headings = items.filter((item) => item.type === "file").map(({ id }) => id)
    let waiting = false
    const report = () => {
      waiting = false
      onMove({ file: passed(diffs, root.scrollTop), part: passed(headings, root.scrollTop) })
    }
    scroller.subscribeToScroll(() => {
      if (waiting) return
      waiting = true
      requestAnimationFrame(report)
    })
    report()
  }

  const goToItem = (id) => scroller.scrollTo({ type: "item", id, align: "start", behavior: "instant" })
  return {
    files: diffs.map((id) => entries.get(id).file),
    goToFile: (index) => goToItem(diffs[index]),
    goToItem,
    showPlace: (id, at) => {
      if (at.line === undefined) return goToItem(id)
      if (scroller.getItem(id).collapsed) toggle(id)
      const side = at.side === "old" ? "deletions" : "additions"
      const range = { start: at.line, end: at.end ?? at.line, side, endSide: side }
      scroller.setSelectedLines({ id, range })
      scroller.scrollTo({ type: "range", id, range, align: "center", behavior: "instant" })
    },
    foldAll: (collapsed) => {
      // One update for all, because a change request can have a thousand files.
      scroller.setItems([...entries.keys()].map((id) => {
        const item = scroller.getItem(id)
        return item.type === "file" ? item : { ...item, collapsed, version: (item.version ?? 0) + 1 }
      }))
      scroller.render()
    },
    find: () => scroller.openSearch({ scope: "all" }),
    /** Hiding or showing spacing changes makes other diffs of the same files, so the reader is put back at the same file. */
    respace: () => {
      const here = diffs[Math.max(0, passed(diffs, root.scrollTop))]
      const next = [...entries].map(([id, entry]) => {
        const item = scroller.getItem(id)
        delete entry.spaced
        return entry.heading ? item : { ...make(id, entry, (item.version ?? 0) + 1), collapsed: item.collapsed }
      })
      scroller.setItems(next)
      scroller.render()
      if (root.scrollTop > 0) goToItem(here)
    },
    refresh: () => {
      workers?.setRenderOptions({ lineDiffType: wordDiff() })
      scroller.setOptions({ ...scroller.options, ...appearance() })
      scroller.render()
    },
    close: () => scroller.cleanUp(),
  }
}

export const itemsOf = (group) => {
  const notes = notesOf(group)
  return group.parts.flatMap((part, p) => {
    const perFile = Map.groupBy(part.units, (id) => units.get(id).file)
    return [
      { id: partId(group, p), heading: part },
      ...[...perFile].map(([file, ids]) => ({ id: fileId(p, file), file, notes, hunks: file.hunks.filter(({ id }) => ids.includes(id)) })),
    ]
  })
}
export const allItems = () => files.map((file) => ({ id: `all:${file.id}`, file, hunks: file.hunks, notes: [] }))
export const partId = (group, p) => `${group.page}-part-${p}`
export const fileId = (p, file) => `${p}:${file.id}`
/** The notes of a group in the order in which its code shows them. */
export const notesOf = (group) => {
  const order = [...group.units]
  return [...attention.filter(({ at }) => groupOf(at) === group), ...group.notes].sort(
    (a, b) => order.indexOf(unitAt(a.at)) - order.indexOf(unitAt(b.at)) || (a.at.line ?? 0) - (b.at.line ?? 0),
  )
}

/** A few lines of code that belong to a sentence. */
export const excerptNode = (at) => {
  const hunk = hunkAt(at)
  if (hunk === undefined) return undefined
  const { file } = units.get(hunk.id)
  const { text, cut } = excerpt(hunk, at)
  const box = h("div", { class: "excerpt-code" })
  const diff = new FileDiff({ ...appearance(), diffStyle: "unified", overflow: "wrap", disableFileHeader: true, hunkSeparators: "simple" }, workers)
  diff.render({ fileDiff: parsePatch(file, [{ text }], `excerpt:${at.file}:${at.line}:${at.end}:${at.side}`), containerWrapper: box })
  return { box, cut, setTheme: () => diff.setThemeType(view.theme), close: () => diff.cleanUp() }
}
