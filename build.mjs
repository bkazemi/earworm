import pkg from "./package.json" with { type: "json" }
import { build } from "esbuild"
import { writeFileSync, readFileSync, copyFileSync, mkdirSync, chmodSync } from "node:fs"

mkdirSync("dist", { recursive: true })
const font = "node_modules/@fontsource/nunito/"

copyFileSync(font + "LICENSE", "dist/OFL.txt")
const head = "data:image/png;base64," + readFileSync("src/head.png", "base64")

const face =
  "@font-face{font-family:EarwormNunito;font-weight:700;src:url(data:font/woff2;base64," +
  readFileSync(font + "files/nunito-latin-700-normal.woff2", "base64") +
  ")}"

const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="134" height="36" viewBox="0 0 134 36">
<metadata>earworm ${pkg.version}</metadata>
<title>Play earworm</title><style>${face}</style><rect width="134" height="36" rx="18" fill="white" stroke="#252722"/>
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
    FACE: JSON.stringify(face),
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
