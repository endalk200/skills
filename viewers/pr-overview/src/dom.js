import { Marked } from "marked"

export const h = (tag, props = {}, ...children) => {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value)
    else if (name === "html") node.innerHTML = value
    else node.setAttribute(name, value === true ? "" : value)
  }
  node.append(...children.flat(Infinity).filter((child) => child !== undefined && child !== null && child !== false))
  return node
}
export const link = (href, ...children) => h("a", { href, target: "_blank", rel: "noreferrer" }, ...children)
export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`
export const counts = ({ additions, deletions }) =>
  h("span", { class: "counts" }, additions > 0 && h("ins", {}, `+${additions}`), deletions > 0 && h("del", {}, `−${deletions}`))

const escapeHtml = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
const anchor = (href, html) => `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${html}</a>`
// The original description comes from the request, so its HTML is dropped, and only web links stay links.
const marked = new Marked({
  gfm: true,
  renderer: {
    html: () => "",
    image: ({ href, text }) => (/^https?:/.test(href) ? anchor(href, escapeHtml(text || "Image")) : ""),
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens)
      return /^https?:/.test(href) ? anchor(href, text) : text
    },
  },
})
export const prose = (text, className = "prose") => h("div", { class: className, html: marked.parse(text) })
export const inline = (text, tag = "span", props = {}) => h(tag, { ...props, html: marked.parseInline(text) })

/** A large view of a picture, a video or a diagram. */
export const enlarge = (title, ...content) => {
  const close = () => dialog.close()
  const dialog = h("dialog", { "aria-label": title, onclose: () => dialog.remove(), onclick: ({ target }) => target === dialog && close() },
    h("header", {}, h("strong", {}, title), h("button", { onclick: close }, "Close")),
    h("div", { class: "enlarged" }, ...content),
  )
  document.body.append(dialog)
  dialog.showModal()
}
