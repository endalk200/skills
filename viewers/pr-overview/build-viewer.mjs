// Builds the viewer that the pr-overview skill ships. Run "pnpm install" and "pnpm build" after a change in this folder.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { brotliCompressSync, constants } from "node:zlib"
import { build } from "esbuild"

const here = import.meta.dirname
const out = join(here, "..", "..", "skills", "pr-overview", "viewer")
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
let total = 0
const ship = async (name, content) => {
  const input = Buffer.from(content)
  const compressed = brotliCompressSync(input, {
    params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: input.length },
  })
  total += compressed.length
  await writeFile(join(out, `${name}.br`), compressed)
}

// The page registers the themes and the grammars that it carries, so the catalogs stay out of the bundle. The second
// highlighter backend is half a megabyte of WebAssembly that the page never selects.
const unused = {
  name: "unused",
  setup(builder) {
    const filter = /^(shiki\/(langs|wasm)|@pierre\/theming\/themes|@pierre\/highlights\/themes\/loader)$|highlights\.wasm/
    builder.onResolve({ filter }, ({ path }) => ({ path, namespace: "unused" }))
    builder.onLoad({ filter: /.*/, namespace: "unused" }, () => ({
      contents: "export const bundledLanguages = {}, themes = {}, pierreThemes = {}; export default {}",
    }))
  },
}
const packages = new Set(["mermaid", "shiki", "@shikijs/langs"])
const bundle = async (entry) => {
  const { outputFiles, metafile } = await build({
    metafile: true,
    ...{ entryPoints: [entry], bundle: true, minify: true, write: false, format: "iife", target: "es2023" },
    ...{ legalComments: "none", define: { "process.env.NODE_ENV": '"production"' }, plugins: [unused], logLevel: "warning" },
  })
  for (const [path, { bytesInOutput }] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
    const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1]
    if (name && bytesInOutput > 0) packages.add(name)
  }
  return outputFiles[0].text
}
const modules = join(here, "node_modules")
await ship("app.js", await bundle(join(here, "src", "app.js")))
await ship("worker.js", await bundle(join(modules, "@pierre/diffs/dist/worker/worker.js")))
await ship("mermaid.js", await readFile(join(modules, "mermaid/dist/mermaid.min.js")))
for (const name of ["index.html", "app.css"]) await ship(name, await readFile(join(here, "src", name)))

// Shiki comes with the diff library, so it is found next to it.
const store = join(modules, ".pnpm")
const shiki = (await readdir(store)).find((name) => name.startsWith("shiki@"))
const { bundledLanguages } = await import(pathToFileURL(join(store, shiki, "node_modules/shiki/dist/langs.mjs")))
const { EXTENSION_TO_FILE_FORMAT } = await import("@pierre/diffs")
const languages = {}
const grammars = {}
for (const [name, load] of Object.entries(bundledLanguages)) {
  const parts = (await load()).default
  languages[name] = parts.map((grammar) => grammar.name)
  for (const grammar of parts) grammars[grammar.name] = grammar
}
await ship("languages.json", JSON.stringify({ extensions: EXTENSION_TO_FILE_FORMAT, languages, grammars }))

// The licenses of what the viewer contains ask for their text to travel with it.
const folders = (await readdir(store, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => name)
const notices = []
for (const name of [...packages].sort()) {
  const entry = folders.find((folder) => folder.startsWith(`${name.replace("/", "+")}@`))
  if (!entry) throw new Error(`No installed package for ${name}`)
  const folder = join(store, entry, "node_modules", name)
  const { version, license } = JSON.parse(await readFile(join(folder, "package.json")))
  const texts = (await readdir(folder)).filter((file) => /^(license|licence|notice|copying)/i.test(file))
  const contents = await Promise.all(texts.map((file) => readFile(join(folder, file), "utf8")))
  notices.push([`${name} ${version} (${license})`, ...contents.map((text) => text.trim())].join("\n\n"))
}
await writeFile(join(out, "NOTICES.txt"), `${notices.join(`\n\n${"-".repeat(80)}\n\n`)}\n`)
console.log(`Built ${out}: ${(total / 1e6).toFixed(1)} MB for ${Object.keys(languages).length} languages`)
