import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  copyFileSync,
  existsSync,
  unlinkSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { normalize } from "./input.ts"
import { page } from "./shared.ts"

declare const VERSION: string
const asset = (name: string) => new URL(name, import.meta.url)
const config = ".earworm/wrangler.json"

function wrangler(...args: string[]) {
  const command = ["--yes", "wrangler@4.177.0", ...args, "--config", config]

  if (process.platform === "win32") {
    const npx = join(dirname(process.execPath), "node_modules/npm/bin/npx-cli.js")

    execFileSync(process.execPath, [npx, ...command], { stdio: "inherit" })
  } else execFileSync("npx", command, { stdio: "inherit" })
}

function readSettings() {
  if (!existsSync(config)) throw Error("Run earworm deploy first")

  const settings = JSON.parse(readFileSync(config, "utf8"))
  const slug = process.env.EARWORM_SLUG

  if (slug !== undefined && slug !== settings.vars.SLUG)
    throw Error(
      `EARWORM_SLUG does not match the configured slug "${settings.vars.SLUG}" in ${config}`,
    )

  return settings
}

function main() {
  const command = process.argv[2]

  if (command === "--version") return console.log(VERSION)

  if (command === "deploy") {
    mkdirSync(".earworm", { recursive: true })

    if (!existsSync(config)) {
      const slug = process.env.EARWORM_SLUG ?? ""

      if (slug && !/^[a-z]([a-z0-9-]{0,38}[a-z0-9])?$/.test(slug))
        throw Error("Invalid EARWORM_SLUG")

      writeFileSync(
        config,
        JSON.stringify(
          {
            name: slug ? "earworm-" + slug : "earworm",
            main: "worker.js",
            compatibility_date: "2026-07-01",
            workers_dev: true,
            vars: { SLUG: slug },
          },
          null,
          2,
        ),
      )
    }

    const settings = readSettings()

    copyFileSync(asset("worker.js"), ".earworm/worker.js")

    if (!settings.kv_namespaces?.length)
      wrangler(
        "kv",
        "namespace",
        "create",
        settings.name,
        "--binding",
        "COLLECTION",
        "--update-config",
      )

    wrangler("deploy")
    console.log("Collection path /" + (settings.vars.SLUG && settings.vars.SLUG + "/"))

    return
  }

  if (command !== "build" && command !== "publish")
    throw Error("Usage: earworm build | deploy | publish | --version")

  const data = normalize(readFileSync("earworm.yaml", "utf8"))
  const json = JSON.stringify(data)

  if (command === "publish") {
    readSettings()

    if (data.moments.some((m) => m.audioUrl && !URL.canParse(m.audioUrl)))
      console.warn(
        "This collection has relative audio paths, and the Worker does not serve audio files. Use absolute URLs unless your host routes those paths to separate storage.",
      )

    const path = ".earworm/" + crypto.randomUUID() + ".json"

    writeFileSync(path, json, { mode: 0o600, flag: "wx" })

    try {
      wrangler(
        "kv",
        "key",
        "put",
        "collection",
        "--binding",
        "COLLECTION",
        "--remote",
        "--path",
        path,
      )
    } finally {
      unlinkSync(path)
    }

    return
  }

  const assets = ["earworm.js", "badge.svg", "OFL.txt"]
  const outputs = ["index.html", "music.json", ...assets]

  const rebuild =
    existsSync("public/index.html") &&
    existsSync("public/music.json") &&
    readFileSync("public/index.html", "utf8").includes('data-page src="earworm.js"')

  for (const name of [...outputs, "music.json.tmp", "index.html.tmp"]) {
    const path = "public/" + name
    const existing = lstatSync(path, { throwIfNoEntry: false })

    if (existing && !(rebuild && outputs.includes(name) && existing.isFile()))
      throw Error(
        `Refusing to overwrite ${path}. If an interrupted build left it behind, remove it and try again. Otherwise, build in a dedicated directory.`,
      )
  }

  console.warn("Static publishing exposes ALL moments and notes in public/music.json.")

  mkdirSync("public", { recursive: true })

  for (const name of assets) copyFileSync(asset(name), "public/" + name)

  writeFileSync("public/music.json.tmp", json)
  renameSync("public/music.json.tmp", "public/music.json")
  writeFileSync("public/index.html.tmp", page(data.name))
  renameSync("public/index.html.tmp", "public/index.html")
}

try {
  main()
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
