import { excerptNode } from "./code.js"
import { diagramNode } from "./diagrams.js"
import { counts, enlarge, h, inline, link, plural, prose } from "./dom.js"
import { ANSWERS, ASKS, LEVELS, VERDICTS, attention, groups, isRead, linesIn, placeName, request, review, spacingLines, toRead, totals } from "./review.js"

const section = (title, ...children) => h("section", {}, h("h2", {}, title), ...children)
const facts = (rows) => h("dl", {}, rows.filter(([, value]) => value).map(([term, value]) => [h("dt", {}, term), h("dd", {}, value)]))

const checksText = ({ passed, failed, pending }) => {
  if (failed.length > 0) return h("span", { class: "bad", title: failed.join("\n") }, `${failed.length} failing: ${failed.slice(0, 3).join(", ")}${failed.length > 3 ? "…" : ""}`)
  if (pending.length > 0) return h("span", { title: pending.join("\n") }, `${pending.length} still running, ${passed.length} passed`)
  return passed.length > 0 ? h("span", { title: passed.join("\n") }, `${passed.length} passed`) : undefined
}
const REVIEWS = { approved: "Approved", changes_requested: "Changes requested", review_required: "Still needed" }

const readingPlan = () => {
  const all = linesIn(toRead)
  const rows = Object.keys(LEVELS)
    .map((level) => ({ level, lines: groups.filter((group) => group.level === level).reduce((total, group) => total + linesIn(group.size), 0) }))
    .filter(({ lines }) => lines > 0)
  const close = rows.find(({ level }) => level === "close")?.lines ?? 0
  return [
    h("p", { class: "plan" }, close === 0 ? h("strong", {}, "No close reading needed") : [h("strong", {}, String(close)), ` of ${all} changed lines need close reading`]),
    h("div", { class: "bar", "aria-hidden": "true" }, rows.map(({ level, lines }) => h("i", { class: level, style: `flex:${lines}` }))),
    h("p", { class: "legend" }, rows.map(({ level, lines }) => h("span", { class: level }, `${lines} ${LEVELS[level].short}`))),
    spacingLines > 0 && h("p", { class: "legend" }, `${plural(spacingLines, "more line")} only changed in spacing`),
  ]
}

const hero = (go) => {
  const next = groups.find((group) => !isRead(group)) ?? groups[0]
  const state = `${request.state[0].toUpperCase()}${request.state.slice(1)}${request.draft && request.state === "open" ? ", draft" : ""}`
  return h("header", { class: "hero" },
    h("div", { class: "lead" },
      h("p", { class: "quiet" }, link(request.url, `${request.repo} #${request.number}`), ` by ${request.author}`),
      inline(review.title, "h1"),
      review.title !== request.title && h("p", { class: "quiet" }, "Original title: ", request.title),
      prose(review.summary, "summary"),
      review.background && h("details", {}, h("summary", {}, "New to this code? How it worked before"), prose(review.background)),
      h("button", { class: "primary", onclick: () => go(next.page) }, next.index === 0 ? "Start reading" : `Continue with ${next.index + 1}. ${next.title}`),
    ),
    h("aside", {},
      readingPlan(),
      facts([
        ["Status", state],
        [request.issues?.length > 1 ? "Issues" : "Issue", request.issues?.length > 0 && h("ul", {}, request.issues.map(({ name, title, url }) => h("li", {}, link(url, `${name} ${title}`))))],
        ["Conflicts", request.state === "open" && request.conflicts && h("span", { class: "bad" }, "With the base branch")],
        ["Checks", checksText(request.checks)],
        ["Review", REVIEWS[request.review]],
        ["Branch", h("span", {}, h("code", {}, request.head), " into ", h("code", {}, request.base))],
        ["Size", h("span", {}, `${plural(new Set(groups.flatMap((group) => [...group.units].map((id) => id.split(".")[0]))).size, "file")} `, counts(totals))],
      ]),
    ),
  )
}

const VIDEO = /\.(mp4|webm|mov)$/i
const shotNode = (title, { file, label, alt }) => {
  const name = alt ?? `${title}${label ? `, ${label.toLowerCase()}` : ""}`
  const picture = () => h("img", { src: file, alt: name, loading: "lazy", decoding: "async" })
  return h("div", { class: "shot" },
    label && h("span", { class: "label" }, label),
    VIDEO.test(file)
      ? h("video", { src: file, controls: true, muted: true, playsinline: true, preload: "metadata", "aria-label": name })
      : h("button", { class: "picture", "aria-label": `Enlarge: ${name}`, onclick: () => enlarge(label ? `${title}: ${label}` : title, picture()) }, picture()),
  )
}
const mediaNode = ({ title, caption, shots }) =>
  h("figure", {}, h("figcaption", {}, h("div", {}, h("h3", {}, title), caption && inline(caption, "p"))), h("div", { class: "shots", style: `--shots:${Math.min(shots.length, 3)}` }, shots.map((shot) => shotNode(title, shot))))

export const overviewPage = ({ go, showPlace }) => {
  const excerpts = []
  const place = (at, text = placeName(at)) => h("button", { class: "place", title: `Open ${at.file}`, onclick: () => showPlace(at) }, text)
  const evidence = (at) => {
    const code = excerptNode(at)
    if (code === undefined) return h("div", { class: "excerpt" }, place(at))
    excerpts.push(code)
    return h("div", { class: "excerpt" }, h("div", { class: "excerpt-head" }, h("code", {}, placeName(at)), code.cut && h("span", { class: "quiet" }, "first lines"), h("button", { class: "small", onclick: () => showPlace(at) }, "Open in the diff")), code.box)
  }
  const claims = review.claims ?? []
  const { door, blastRadius, notice, deploy } = review.danger ?? {}
  const how = review.diagrams?.length > 0 && section("How it works now", review.diagrams.map(diagramNode))
  const behavior = review.behavior?.length > 0 &&
    section("What behaves differently", h("ul", { class: "behavior" }, review.behavior.map(({ before, after }) => h("li", {}, h("p", {}, h("span", { class: "label" }, "Before"), inline(before)), h("p", {}, h("span", { class: "label" }, "Now"), inline(after))))))
  const verdicts = (rows, names, text, className = "claims") =>
    h("ul", { class: className }, rows.map((row) => h("li", {}, h("span", { class: `ask ${row.verdict}` }, names[row.verdict]), h("div", {}, inline(row[text], "h3"), prose(row.evidence), row.at && place(row.at)))))
  const checked = claims.length > 0 && section("What the author says, checked", verdicts(claims, VERDICTS, "claim"))
  const asked = review.asked?.length > 0 && section("What was asked for", verdicts(Object.keys(ANSWERS).flatMap((verdict) => review.asked.filter((row) => row.verdict === verdict)), ANSWERS, "what", "claims asked"))
  const merging = (door || blastRadius || notice || deploy) &&
    section("Merging it", facts([["Undoing it", door && inline(door)], ["If it is wrong", blastRadius && inline(blastRadius)], ["Noticing it", notice && inline(notice)], ["To deploy", deploy && inline(deploy)]]))

  const node = h("div", { class: "overview" },
    hero(go),
    review.media?.length > 0 && section("What it looks like", review.media.map(mediaNode)),
    attention.length > 0 &&
      section("Needs your attention", h("ol", { class: "attention" }, attention.map((item) => h("li", {}, h("div", { class: "point" }, h("span", { class: `ask ${item.ask}` }, ASKS[item.ask]), inline(item.title, "h3"), prose(item.body)), evidence(item.at))))),
    (how || behavior) && h("div", { class: how && behavior ? "pair" : "" }, how, behavior),
    asked,
    section("The change, in reading order", h("ol", { class: "groups" }, groups.map((group) => groupRow(group, go)))),
    (checked || merging) && h("div", { class: checked && merging ? "pair" : "" }, checked, merging),
    descriptionSection(),
    h("footer", { class: "quiet" }, `A snapshot of ${request.headSha.slice(0, 7)}, taken ${new Date(request.collectedAt).toLocaleString()}. An agent wrote the text. The diffs are exact.`),
  )
  return { node, setTheme: () => excerpts.forEach((code) => code.setTheme()), close: () => excerpts.forEach((code) => code.close()) }
}

const groupRow = (group, go) =>
  h("li", {}, h("button", { class: "group-row", onclick: () => go(group.page) },
    h("span", { class: `number ${group.level}` }, isRead(group) ? "✓" : String(group.index + 1)),
    h("span", { class: "group-text" }, h("b", {}, group.title), inline(group.description)),
    h("span", { class: "group-why" }, h("b", { class: group.level }, LEVELS[group.level].name), inline(group.reason)),
    h("span", { class: "group-size" }, h("span", {}, group.area), h("span", {}, `${plural(group.files, "file")} `, counts(group.size))),
  ))

const copyText = (text) => {
  // A sandboxed page may not use the clipboard API, but it may copy a selection when the reader asks for it.
  const source = h("textarea", { style: "position:fixed;opacity:0" })
  source.value = text
  document.body.append(source)
  source.select()
  const copied = document.execCommand("copy")
  source.remove()
  return copied
}

const descriptionSection = () => {
  const box = h("div", { class: "description" })
  const copy = h("button", { onclick: () => (copy.textContent = copyText(review.description) ? "Copied" : "Could not copy") })
  const show = (name) => {
    box.replaceChildren(prose(name === "suggested" ? review.description : request.body || "_The request has no description._"))
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.name === name))
    copy.hidden = name !== "suggested"
    copy.textContent = "Copy as Markdown"
  }
  const tabs = [["suggested", "Suggested"], ["original", "Original"]].map(([name, text]) => h("button", { "data-name": name, onclick: () => show(name) }, text))
  show("suggested")
  return h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Description"), h("div", { class: "segments" }, tabs), copy), box)
}
