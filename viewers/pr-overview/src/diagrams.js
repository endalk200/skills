import { enlarge, h, inline } from "./dom.js"
import { mermaidSource, view } from "./review.js"

let ready
const load = () =>
  (ready ??= new Promise((done) => {
    // Three megabytes of script, so the page shows first.
    setTimeout(() => {
      document.head.append(h("script", {}, mermaidSource()))
      done(window.mermaid)
    }, 50)
  }))

let drawn = 0
const draw = async (box, source) => {
  const mermaid = await load()
  const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: "ui-sans-serif, system-ui, sans-serif",
    sequence: { actorMargin: 32, width: 140, messageFontSize: 14, actorFontSize: 14, noteFontSize: 14, wrap: true, mirrorActors: false },
    themeVariables: {
      ...{ darkMode: view.theme === "dark", fontSize: "14px", background: color("--ground"), primaryColor: color("--raised") },
      ...{ primaryTextColor: color("--ink"), primaryBorderColor: color("--edge-strong"), lineColor: color("--quiet") },
      ...{ secondaryColor: color("--raised"), tertiaryColor: color("--ground"), noteBkgColor: color("--mark"), noteTextColor: color("--ink") },
      ...{ noteBorderColor: color("--edge"), edgeLabelBackground: color("--ground"), clusterBkg: color("--ground"), clusterBorder: color("--edge") },
    },
  })
  try {
    box.innerHTML = (await mermaid.render(`diagram-${drawn++}`, source)).svg
  } catch (error) {
    box.replaceChildren(h("p", { class: "quiet" }, `This diagram could not be drawn: ${error.message}`), h("pre", {}, source))
  }
}

const shown = new Set()
export const diagramNode = ({ title, caption, mermaid }) => {
  const box = h("div", { class: "drawing", role: "img", "aria-label": title })
  shown.add({ box, mermaid })
  draw(box, mermaid)
  const open = () => {
    const large = h("div", { class: "drawing" })
    enlarge(title, large)
    draw(large, mermaid)
  }
  return h("figure", {}, h("figcaption", {}, h("div", {}, h("h3", {}, title), caption && inline(caption, "p")), h("button", { onclick: open }, "Enlarge")), box)
}
/** Diagrams carry their colors, so another theme needs another drawing. */
export const redrawDiagrams = () => {
  for (const entry of shown) {
    if (entry.box.isConnected) draw(entry.box, entry.mermaid)
    else shown.delete(entry)
  }
}
