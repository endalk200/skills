import { allItems, fileId, itemsOf, notesOf, openCode, partId } from "./code.js"
import { diagramNode, redrawDiagrams } from "./diagrams.js"
import { counts, enlarge, h, inline, plural, prose } from "./dom.js"
import { overviewPage } from "./overview.js"
import { LEVELS, byPath, choose, files, groupOf, groups, isRead, readCount, setRead, spacingLines, toRead, unitAt, units, view } from "./review.js"

const app = document.getElementById("app")
const rail = h("nav", { "aria-label": "Parts of the change" })
const main = h("main", {})
app.append(rail, main)

const pages = ["overview", ...groups.map((group) => group.page), "files"]
const scrolled = new Map()
let page = "overview"
let open
let bar
const currentGroup = () => groups.find((group) => group.page === page)

// ---------------------------------------------------------------- the rail

const railRow = (id, mark, title, detail) =>
  h("button", { class: "rail-row", "aria-current": page === id ? "page" : undefined, onclick: () => go(id) }, mark, h("span", {}, h("b", {}, title), h("small", {}, detail)))

const renderRail = () => {
  const top = rail.scrollTop
  const rows = groups.map((group) => {
    const mark = h("span", { class: `number ${group.level}`, title: LEVELS[group.level].name }, isRead(group) ? "✓" : String(group.index + 1))
    const row = railRow(group.page, mark, group.title, [`${group.area} `, counts(group.size)])
    if (group !== currentGroup() || group.parts.length < 2) return row
    const parts = group.parts.map((part, p) => h("button", { class: "part-row", onclick: () => open.goToItem(partId(group, p)) }, part.title))
    return [row, h("div", { class: "parts" }, parts)]
  })
  rail.replaceChildren(
    railRow("overview", h("span", { class: "number" }, "≡"), "Overview", `${readCount()} of ${plural(groups.length, "group")} read`),
    h("div", { class: "rail-groups" }, rows),
    railRow("files", h("span", { class: "number" }, "±"), "All files", [`${plural(files.length, "file")} `, counts(toRead)]),
    h("div", { class: "settings" }, h("button", { class: "small", onclick: toggleTheme }, view.theme === "dark" ? "Light theme" : "Dark theme"), h("button", { class: "small", onclick: showKeys }, "Shortcuts")),
  )
  rail.scrollTop = top
}

// ---------------------------------------------------------------- the bar above the code

const codeBar = (group) => {
  const notes = group ? notesOf(group) : []
  let file = 0
  let note = -1
  const list = h("select", { "aria-label": "Go to a file", onchange: () => open.goToFile(list.selectedIndex) })
  const step = (by) => open.goToFile(Math.max(0, Math.min(open.files.length - 1, file + by)))
  const goToNote = (by) => {
    if (notes.length === 0) return
    note = (note + by + notes.length) % notes.length
    open.showPlace(placeOf(group, notes[note].at), notes[note].at)
    position.textContent = `Note ${note + 1} of ${notes.length}`
  }
  const position = h("span", {}, plural(notes.length, "note"))
  const toggle = (text, title, isOn, press) => {
    const button = h("button", { title, onclick: press, "aria-pressed": String(isOn()) }, text)
    button.update = () => button.setAttribute("aria-pressed", String(isOn()))
    return button
  }
  const toggles = [
    toggle("Unified", "One column (U)", () => view.layout === "unified", () => setView({ layout: "unified" })),
    toggle("Split", "Two columns (U)", () => view.layout === "split", () => setView({ layout: "split" })),
    toggle("Wrap", "Wrap long lines (W)", () => view.wrap, () => setView({ wrap: !view.wrap })),
    toggle("Word diff", "Mark the words that changed inside a line (D)", () => view.words, () => setView({ words: !view.words })),
    ...(spacingLines > 0 ? [toggle("Hide spacing", "Hide lines that only changed in spacing, such as their indentation (S)", () => view.hideSpacing, () => toggleSpacing())] : []),
  ]
  const fold = h("button", { title: "Fold or show every file (X)", onclick: () => {
    folded = !folded
    open.foldAll(folded)
    fold.textContent = folded ? "Show files" : "Fold files"
  } }, "Fold files")
  let folded = false
  const node = h("div", { class: "bar-top", role: "toolbar", "aria-label": "Diff view" },
    h("button", { title: "Show or hide the list of groups ([)", "aria-label": "Show or hide the list of groups", onclick: toggleRail }, "☰"),
    h("div", { class: "files" }, h("button", { "aria-label": "Previous file", title: "Previous file (H)", onclick: () => step(-1) }, "‹"), list, h("button", { "aria-label": "Next file", title: "Next file (L)", onclick: () => step(1) }, "›")),
    notes.length > 0 && h("div", { class: "notes" }, h("button", { "aria-label": "Previous note", title: "Previous note (P)", onclick: () => goToNote(-1) }, "‹"), position, h("button", { "aria-label": "Next note", title: "Next note (N)", onclick: () => goToNote(1) }, "›")),
    h("span", { class: "gap" }),
    h("button", { title: "Find in the code (/)", onclick: () => open.find() }, "Find"),
    fold,
    h("div", { class: "segments" }, toggles.slice(0, 2)),
    ...toggles.slice(2),
  )
  return {
    ...{ node, step, goToNote, fold: () => fold.click(), update: () => toggles.forEach((button) => button.update()) },
    fill: () => {
      const options = open.files.map(({ path }, index) => h("option", {}, `${index + 1} of ${open.files.length}: ${path.split("/").at(-1)}`))
      const parts = group?.parts.map((part) => h("optgroup", { label: part.title }, options.splice(0, new Set(part.units.map((id) => units.get(id).file)).size)))
      list.replaceChildren(...(parts ?? options))
    },
    moved: ({ file: index, part }) => {
      file = Math.max(0, index)
      list.selectedIndex = file
      rail.querySelectorAll(".part-row").forEach((row, p) => row.toggleAttribute("data-here", p === Math.max(0, part)))
    },
  }
}

const setView = (changes) => {
  choose(changes)
  open?.refresh?.()
  bar?.update()
}
const toggleSpacing = () => {
  choose({ hideSpacing: !view.hideSpacing })
  open?.respace?.()
  bar?.update()
}
const toggleRail = () => {
  choose({ rail: !view.rail })
  app.classList.toggle("focus", !view.rail)
}
const toggleTheme = () => {
  choose({ theme: view.theme === "dark" ? "light" : "dark" })
  document.documentElement.dataset.theme = view.theme
  open.setTheme?.()
  open.refresh?.()
  redrawDiagrams()
  renderRail()
}

// ---------------------------------------------------------------- pages

const toggleRead = (group) => {
  setRead(group, !isRead(group))
  renderRail()
  for (const button of main.querySelectorAll("button.read")) button.textContent = isRead(group) ? "Read ✓" : "Mark as read"
}

const introOf = (group) =>
  h("div", { class: "intro" },
    h("p", { class: "quiet" }, `${group.index + 1} of ${groups.length}, ${group.area}`),
    h("div", { class: "section-head" }, inline(group.title, "h1"), h("button", { class: "read", onclick: () => toggleRead(group) }, isRead(group) ? "Read ✓" : "Mark as read")),
    prose(group.description, "summary"),
    h("p", {}, h("span", { class: `ask ${group.level}` }, LEVELS[group.level].name), " ", inline(group.reason)),
    group.diagram && diagramNode(group.diagram),
  )

const outroOf = (group) => {
  const next = groups[group.index + 1]
  const finish = () => {
    setRead(group, true)
    go(next?.page ?? "overview")
  }
  return h("div", { class: "outro" }, h("button", { class: "primary", onclick: finish }, next ? `Mark as read, and go to ${next.index + 1}. ${next.title}` : "Mark as read, and go back to the overview"))
}

const placeOf = (group, at) => {
  const unit = unitAt(at)
  return fileId(group.parts.findIndex((part) => part.units.includes(unit)), byPath.get(at.file))
}
const showPlace = (at) => {
  const group = groupOf(at)
  go(group.page)
  open.showPlace(placeOf(group, at), at)
}

const render = () => {
  open?.close()
  open = undefined
  bar = undefined
  main.className = page === "overview" ? "reading" : "code"
  if (page === "overview") {
    open = overviewPage({ go, showPlace })
    main.replaceChildren(open.node)
    main.scrollTop = scrolled.get(page) ?? 0
    return renderRail()
  }
  const group = currentGroup()
  const root = h("div", { class: "scroller", tabindex: "-1" })
  // Where there is room, the two versions start next to each other.
  view.layout ??= main.clientWidth >= 1200 ? "split" : "unified"
  bar = codeBar(group)
  main.replaceChildren(bar.node, root)
  renderRail()
  const intro = group ? introOf(group) : h("div", { class: "intro" }, h("h1", {}, "All files"), h("p", {}, "The complete diff in the order of the request, without any grouping."))
  open = openCode({ root, intro, outro: group ? outroOf(group) : h("div", { class: "outro" }), items: group ? itemsOf(group) : allItems(), onMove: bar.moved })
  bar.fill()
  root.focus({ preventScroll: true })
}
const go = (id) => {
  if (page === "overview") scrolled.set(page, main.scrollTop)
  page = id
  render()
  rail.querySelector("[aria-current]").scrollIntoView({ block: "nearest", inline: "nearest" })
}

const KEYS = [
  ["J / K", "Next or previous group", { j: () => move(1), k: () => move(-1) }],
  ["L / H", "Next or previous file", { l: () => bar?.step(1), h: () => bar?.step(-1) }],
  ["N / P", "Next or previous note", { n: () => bar?.goToNote(1), p: () => bar?.goToNote(-1) }],
  ["R", "Mark the group as read", { r: () => currentGroup() && toggleRead(currentGroup()) }],
  ["O", "Overview", { o: () => go("overview") }],
  ["/", "Find in the code", { "/": () => open.find?.() }],
  ["U", "Unified or split", { u: () => setView({ layout: view.layout === "split" ? "unified" : "split" }) }],
  ["W", "Wrap long lines", { w: () => setView({ wrap: !view.wrap }) }],
  ["D", "Mark changed words", { d: () => setView({ words: !view.words }) }],
  ...(spacingLines > 0 ? [["S", "Hide or show spacing changes", { s: () => toggleSpacing() }]] : []),
  ["X", "Fold or show every file", { x: () => bar?.fold() }],
  ["[", "Show or hide the list of groups", { "[": () => toggleRail() }],
  ["T", "Light or dark", { t: () => toggleTheme() }],
]
const actions = Object.assign({}, ...KEYS.map(([, , keys]) => keys))
const move = (by) => {
  const next = pages[pages.indexOf(page) + by]
  if (next) go(next)
}
const showKeys = () => enlarge("Shortcuts", h("dl", { class: "keys" }, KEYS.map(([keys, text]) => [h("dt", {}, keys.split(" / ").map((key) => h("kbd", {}, key))), h("dd", {}, text)])))

document.addEventListener("keydown", (event) => {
  // The search panel sits in the page and takes its own keys.
  const typing = event.composedPath().some((node) => node instanceof Element && node.matches("input, textarea, select, dialog"))
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return
  const action = event.key === "?" ? showKeys : actions[event.key.toLowerCase()]
  if (action === undefined) return
  event.preventDefault()
  action()
})

document.documentElement.dataset.theme = view.theme
app.classList.toggle("focus", !view.rail)
render()
