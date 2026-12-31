import pkg from "./package.json" with { type: "json" }
import { build } from "esbuild"
import { writeFileSync, readFileSync, mkdirSync, chmodSync } from "node:fs"

mkdirSync("dist", { recursive: true })
const nunito = "node_modules/@fontsource/nunito/"
const figtree = "node_modules/@fontsource/figtree/"

writeFileSync(
  "dist/OFL.txt",
  readFileSync(nunito + "LICENSE", "utf8") + "\n\n" + readFileSync(figtree + "LICENSE", "utf8"),
)

const head = "data:image/png;base64," + readFileSync("src/head.png", "base64")

const fontFace = (family, weight, path) =>
  `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,` +
  readFileSync(path, "base64") +
  ")}"

const logoFace = fontFace("EarwormNunito", 700, nunito + "files/nunito-latin-700-normal.woff2")

const textFaces = [400, 700]
  .map((weight) =>
    fontFace("EarwormFigtree", weight, `${figtree}files/figtree-latin-${weight}-normal.woff2`),
  )
  .join("")

const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="134" height="36" viewBox="0 0 134 36">
<metadata>earworm ${pkg.version}</metadata>
<title>Play earworm</title><style>${logoFace}</style><rect width="134" height="36" rx="18" fill="white" stroke="#252722"/>
<image x="7" y="4" width="28" height="28" href="${head}"/>
<text x="36" y="24" font-family="EarwormNunito,sans-serif" font-weight="700" font-size="17" fill="#252722">earworm</text>
<path d="M115 12l10 6-10 6z" fill="#bd4925"/></svg>`

writeFileSync("dist/badge.svg", badge)

const bundle = (file, out, opts) =>
  build({
    entryPoints: ["src/" + file + ".ts"],
    outfile: "dist/" + out + ".js",
    bundle: true,
    ...opts,
    define: { HEAD: JSON.stringify(head), ...opts.define },
  })

await bundle("widget", "earworm", {
  minify: true,
  define: {
    VERSION: JSON.stringify(pkg.version),
    FACE: JSON.stringify(logoFace + textFaces),
  },
})

await bundle("worker", "worker", {
  format: "esm",
  define: {
    WIDGET: JSON.stringify(readFileSync("dist/earworm.js", "utf8")),
    BADGE: JSON.stringify(badge),
  },
})

await bundle("cli", "cli", {
  platform: "node",
  define: { VERSION: JSON.stringify(pkg.version) },
  format: "esm",
  packages: "external",
  banner: { js: "#!/usr/bin/env node" },
})

chmodSync("dist/cli.js", 0o755)
