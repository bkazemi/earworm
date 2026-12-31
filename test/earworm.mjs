import pkg from "../package.json" with { type: "json" }
import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { promisify } from "node:util"
import { execFile, spawnSync } from "node:child_process"
import { createServer } from "node:http"
import { once } from "node:events"
import { chromium, firefox } from "playwright"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { normalize } from "../src/input.ts"
import { draw } from "../src/shared.ts"

const example = readFileSync("example.yaml", "utf8")
const collection = JSON.parse(JSON.stringify(normalize(example)))
const id = "M7lc1UVf-VE"

test("normalize, validate and allowlist", () => {
  const parse = (song) => normalize("songs:\n  - youtube: " + song).moments[0]

  assert.deepEqual(collection.moments[0], { youtubeVideoId: id, startSeconds: 42 })
  assert.equal(parse("https://www.youtube.com/watch?v=" + id + "&t=1m3s").startSeconds, 63)
  assert.equal(parse("https://youtu.be/" + id + "?t=1\n    start: 0").startSeconds, 0)

  for (const link of ["youtu.be/", "www.youtube.com/shorts/", "www.youtube-nocookie.com/embed/"])
    assert.deepEqual(parse("https://" + link + id + "/?t=42"), parse(id + "\n    start: 42"))

  assert.equal(parse(id + '\n    start: "3:04"').startSeconds, 184)

  for (const [time, expected] of [
    ["47", 47],
    ["47s", 47],
    ["47 sec", 47],
    ["3m55s", 235],
    ["3 min 55 secs", 235],
    ["3 Minutes 55 Seconds", 235],
    ["2m", 120],
    ["90 seconds", 90],
    ["1h2m3s", 3723],
    ["1 hour 5 sec", 3605],
  ])
    assert.equal(parse(id + "\n    start: " + time).startSeconds, expected, time)

  for (const link of ["m.youtube.com/shorts/", "music.youtube.com/watch?v=", "youtube.com/live/"])
    assert.equal(parse("http://" + link + id + "\n    start: 0").youtubeVideoId, id)

  for (const field of ["title: 1979", "artist: 311", "note:"])
    assert.throws(
      () => parse(id + "\n    start: 0\n    " + field),
      /Put numbers in quotes and remove blank fields/,
    )

  for (const song of [
    "bad\n    start: 0",
    "https://evil.com/watch?v=" + id + "&t=0",
    "https://youtube.com.evil.com/watch?v=" + id + "&t=0",
    "ftp://youtube.com/watch?v=" + id + "&t=0",
    "https://youtube.com/shorts/" + id + "/more?t=0",
    "https://youtube.com/clip/" + id + "?t=0",
    "https://www.youtube-nocookie.com/watch?v=" + id + "&t=0",
    "https://www.youtube-nocookie.com/embed/" + id + "/more?t=0",
    id,
    ...[
      "-1",
      "1.3",
      "null",
      "3:60",
      "1.5m",
      "-5s",
      "3m 55",
      "55s 3m",
      "3m 4m",
      "3 bananas",
      "min",
      "0\n    end: 0",
      "5\n    duration: 5",
      "0\n    secret: nope",
      "0\n    start: 2",
      "!custom 1",
    ].map((t) => id + "\n    start: " + t),
  ])
    assert.throws(() => parse(song), song)

  assert.throws(() => parse("youtu.be/" + id), /Use a YouTube video ID or a full https/)
  assert.throws(() => normalize("songs: [{start: 0}]"), /Song 1 .*either youtube or audio/)
  assert.throws(() => normalize("songs: &x [*x]"))
  assert.throws(() => parse(id + "\n    title: Foo: Bar"), /Invalid YAML\..*line 3, column \d+/)
})

test("audio sources", () => {
  const parse = (song) => normalize("songs:\n  - audio: " + song).moments
  const start = "\n    start: 0"

  assert.deepEqual(JSON.parse(JSON.stringify(parse("./a.mp3?v=1\n    start: 0\n    end: 0:14"))), [
    { audioUrl: "./a.mp3?v=1", audioKey: "a:0", startSeconds: 0, endSeconds: 14 },
  ])

  for (const url of ["a b.mp3", "../a.mp3", "/a.mp3", "HTTP://example.org/a.mp3?token=x"])
    assert.equal(parse(url + start)[0].audioUrl, url)

  const { moments } = normalize(`songs:
  - audio: b.mp3
    title: B
    duration: 60
    snippets: [{start: 1, end: 2, note: Bass}, {start: "0:42"}]
  - youtube: ${id}
    start: 0
  - audio: a.mp3
    start: 0
  - audio: b.mp3
    start: 5`)

  assert.deepEqual(
    moments.map((m) => m.audioKey),
    ["a:0", "a:0", undefined, "a:1", "a:0"],
  )

  assert.deepEqual([moments[0].title, moments[0].note, moments[1].startSeconds], ["B", "Bass", 42])

  // Both snippets of a failed file leave the shuffle, as they do for a video.
  for (let step = 0; step < 10; step++)
    assert.notEqual(draw(moments, 23, step, new Set(["a:0"])).audioUrl, "b.mp3")

  for (const [song, message] of [
    ["a.mp3#t=42" + start, /start and end instead/],
    ["https://example.org/a.mp3#x" + start, /start and end instead/],
    ["a.mp3", /timestamp/],
    ["a.mp3?t=42", /timestamp/],
    ["a.mp3\n    start: 5\n    duration: 5", /exceeds duration/],
    [`a.mp3\n    youtube: ${id}` + start, /either youtube or audio/],
    ['" "' + start, /Use an audio URL/],
    ["" + start, /Put numbers in quotes/],
    ...[
      "//evil.example/a.mp3",
      String.raw`/\evil.example/a.mp3`,
      String.raw`\\evil.example/a.mp3`,
      '"/\\t/evil.example/a.mp3"',
      "https:a.mp3",
      "https://user:pass@example.org/a.mp3",
      "https://user@example.org/a.mp3",
      "file:///a.mp3",
      "data:audio/mp3,x",
      "javascript:alert(1)",
      String.raw`C:\music\a.mp3`,
    ].map((url) => [url + start, /without credentials/]),
  ])
    assert.throws(
      () => parse(song),
      (e) => message.test(e.message) && e.message.startsWith("Song 1"),
      song,
    )
})

test("complete rounds, including one and two moments", () => {
  for (let n = 1; n < 10; n++) {
    const items = Array.from({ length: n }, (_, i) => i)

    for (let seed = 0; seed < 50; seed++) {
      let last

      for (let round = 0; round < 6; round++) {
        const picks = items.map((i) => draw(items, seed, n * round + i))

        assert.equal(new Set(picks).size, n)

        if (n > 1) assert.notEqual(picks[0], last)

        last = picks.at(-1)
      }
    }
  }
})

test("skipped videos never cause adjacent repeats across rounds", () => {
  for (const n of [3, 10]) {
    const items = Array.from({ length: n }, (_, i) => ({
      youtubeVideoId: String(i),
      startSeconds: 0,
    }))

    const skip = new Set(["0"])

    for (let seed = 0; seed < 100; seed++) {
      let step = 0
      let last

      for (let round = 0; round < 6; round++) {
        const seen = new Set()

        for (let i = 0; i < n - 1; i++) {
          const pick = draw(items, seed, step, skip)

          assert.notEqual(pick.youtubeVideoId, last)
          assert.ok(!skip.has(pick.youtubeVideoId))
          last = pick.youtubeVideoId
          seen.add(last)
          step = pick.nextStep ?? step + 1
        }

        assert.equal(seen.size, n - 1)
      }
    }
  }
})

test("skip both snippets of a failed video across shuffle rounds", () => {
  const skip = new Set(["dQw4w9WgXcQ"])
  let step = 0

  for (let round = 0; round < 4; round++) {
    const pick = draw(collection.moments, 23, step, skip)

    assert.equal(pick.youtubeVideoId, id)
    step = pick.nextStep ?? step + 1
    assert.equal(Math.floor((step - 1) / 3), round)
  }

  skip.add(id)
  assert.equal(draw(collection.moments, 23, step, skip), undefined)
})

async function serve(t, fn) {
  const server = createServer(fn).listen(0, "127.0.0.1")

  await once(server, "listening")
  t.after(() => server.close())

  return "http://127.0.0.1:" + server.address().port + "/"
}

async function openPage(t, browser) {
  const page = await browser.newPage()

  t.after(() => page.close())

  page.setDefaultTimeout(4000)
  const errors = []

  page.on("pageerror", (e) => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))

  await page.route("https://www.youtube.com/iframe_api", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `if (!window.YT?.loading) {
  window.calls=[]
  window.YT={Player:class {
    constructor(node,{events}) {
      window.player=this
      this.events=events
      node.replaceWith(document.createElement("iframe"))
      events.onReady({target:this})
    }
    change(data){this.state=data;this.events.onStateChange({data,target:this})}
    getPlayerState(){return this.state}
    getVideoData(){return {title:"Fallback"}}
    pauseVideo(){this.change(2)}
    playVideo(){this.change(1)}
    getCurrentTime(){return this.time}
    seekTo(time){this.time=time}
    loadVideoById(args){calls.push(args);this.time=0;this.playVideo()}
  }}}`,
    }),
  )

  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  const calls = () => page.evaluate(() => window.calls)

  return { page, click, calls }
}

test("first deploy creates KV and uploads a Worker, then publish writes to KV", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "earworm-"))

  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, "earworm.yaml"), example)
  const namespace = "a".repeat(32)
  const account = "b".repeat(32)
  const prefix = `/accounts/${account}`
  const script = prefix + "/workers/scripts/earworm"
  let upload
  const writes = []

  const api = await serve(t, async (req, res) => {
    const path = req.url.split("?")[0]
    let body = ""

    req.setEncoding("utf8")

    for await (const chunk of req) body += chunk

    res.setHeader("Content-Type", "application/json")

    if (path === prefix + "/workers/services/earworm") {
      const errors = [{ code: 10090, message: "Worker not found" }]

      return res.writeHead(404).end(JSON.stringify({ success: false, errors }))
    }

    let result = {}

    if (path === prefix + "/storage/kv/namespaces" && req.method === "POST")
      result = { id: namespace }

    if (path === script + "/deployments") result = { deployments: [] }

    if (path === script + "/secrets") result = []

    if (path === prefix + "/workers/subdomain") result = { subdomain: "test" }

    if (path === prefix + "/workers/workers/earworm")
      result = { subdomain: { enabled: true, previews_enabled: true } }

    if (req.method === "PUT" && path === script) {
      upload = new Response(body, { headers: { "Content-Type": req.headers["content-type"] } })
      result = { id: "earworm", deployment_id: "test", startup_time_ms: 1 }
    } else if (req.method === "PUT") writes.push({ path: req.url, body })

    res.end(JSON.stringify({ success: true, result, errors: [], messages: [] }))
  })

  const run = (command, slug) =>
    promisify(execFile)(process.execPath, [resolve("dist/cli.js"), command], {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        npm_config_cache: process.env.npm_config_cache,
        EARWORM_SLUG: slug,
        CLOUDFLARE_API_BASE_URL: api.slice(0, -1),
        CLOUDFLARE_ACCOUNT_ID: account,
        CLOUDFLARE_API_TOKEN: "test",
        WRANGLER_SEND_METRICS: "false",
      },
    })

  await assert.rejects(run("deploy", "ben-"), /Invalid EARWORM_SLUG/)
  assert.match((await run("deploy")).stdout, /Collection path \/\n/)
  const settings = JSON.parse(readFileSync(join(cwd, ".earworm/wrangler.json"), "utf8"))

  assert.deepEqual(settings.kv_namespaces, [{ binding: "COLLECTION", id: namespace }])
  assert.ok(upload)
  const form = await upload.formData()
  const metadata = JSON.parse(form.get("metadata"))

  assert.ok(metadata.bindings.some((b) => b.name === "COLLECTION" && b.namespace_id === namespace))
  assert.match(await form.get(metadata.main_module).text(), /Collection unavailable/)

  for (const command of ["deploy", "publish"])
    await assert.rejects(run(command, "other"), /EARWORM_SLUG does not match/)

  assert.doesNotMatch((await run("publish")).stderr, /relative audio paths/)

  assert.deepEqual(writes, [
    {
      path: `${prefix}/storage/kv/namespaces/${namespace}/values/collection`,
      body: JSON.stringify(collection),
    },
  ])

  const audio = "songs: [{audio: a.mp3, start: 0}, {audio: ./b.mp3, start: 1}]"

  writeFileSync(join(cwd, "earworm.yaml"), audio)
  assert.equal((await run("publish")).stderr.match(/relative audio paths/g).length, 1)
  assert.equal(writes[1].body, JSON.stringify(normalize(audio)))
})

test("Worker serves the collection at the root or under a slug", async () => {
  const { default: worker } = await import("../dist/worker.js")
  const COLLECTION = { get: async () => collection }

  for (const [SLUG, base] of [
    ["", ""],
    ["ben", "/ben"],
  ]) {
    const status = async (path) =>
      (await worker.fetch(new Request("https://example.org" + path), { SLUG, COLLECTION })).status

    for (const path of ["/", "/embed.js", "/badge.svg", "/random"])
      assert.equal(await status(base + path), 200)

    assert.equal(await status("/other/"), 404)
  }
})

test("static build, local Worker KV, pages and cross-origin widgets", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "earworm-"))

  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const input = join(cwd, "earworm.yaml")

  const run = (cmd) =>
    spawnSync(process.execPath, [resolve("dist/cli.js"), cmd], { cwd, encoding: "utf8" })

  writeFileSync(input, example)
  assert.equal(run("--version").stdout.trim(), pkg.version)

  await t.test("build preserves existing files before writing any output", () => {
    const dir = join(cwd, "public")

    mkdirSync(dir)

    for (const name of [
      "index.html",
      "music.json",
      "earworm.js",
      "badge.svg",
      "OFL.txt",
      "music.json.tmp",
      "index.html.tmp",
    ]) {
      const path = join(dir, name)

      writeFileSync(path, "Existing content")
      const { stderr } = run("build")

      assert.ok(stderr.includes("Refusing to overwrite public/" + name))
      assert.match(stderr, /interrupted build/)
      assert.equal(readFileSync(path, "utf8"), "Existing content")
      rmSync(path)
    }

    const blocked = join(dir, "music.json.tmp")

    mkdirSync(blocked)
    assert.notEqual(run("build").status, 0)
    rmSync(blocked, { recursive: true })
  })

  const built = run("build")

  assert.equal(built.status, 0, built.stderr)
  const file = (name) => readFileSync(join(cwd, "public", name), "utf8")

  const json = file("music.json")

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "test",
          modules: true,
          scriptPath: "dist/worker.js",
          kvNamespaces: ["COLLECTION"],
          bindings: { SLUG: "ben" },
        },
      ],
    }),
  )

  t.after(() => mf.dispose())
  const worker = new URL("ben/", await mf.ready).href
  const kv = await mf.getKVNamespace("COLLECTION", "test")

  await kv.put("collection", json)

  await t.test("static output and Worker routes", async () => {
    assert.ok(file("badge.svg").includes(`<metadata>earworm ${pkg.version}</metadata>`))

    assert.deepEqual(JSON.parse(json), collection)
    writeFileSync(input, "songs: [{youtube: bad}]")

    for (const command of ["build", "publish"]) assert.match(run(command).stderr, /Song 1/)

    assert.equal(file("music.json"), json)

    assert.equal((await fetch(worker + "music.json")).status, 404)
    assert.equal((await fetch(worker + "random", { method: "PUT" })).status, 405)

    for (const path of ["", "badge.svg"]) {
      const head = await fetch(worker + path, { method: "HEAD" })

      assert.equal(head.status, 200)
      assert.equal(head.body, null)
    }

    for (const path of ["embed.js", "badge.svg"])
      assert.equal(
        (await fetch(worker + path)).headers.get("cache-control"),
        "public, max-age=3600",
      )

    assert.equal((await fetch(worker)).headers.get("cache-control"), "no-store")

    for (let step = 0; step < 7; step++) {
      const result = await fetch(worker + "random?seed=23&step=" + step)

      assert.equal(result.headers.get("cache-control"), "no-store")
      assert.deepEqual(await result.json(), draw(collection.moments, 23, step))
    }
  })

  const site = await serve(t, (req, res) => {
    const path = req.url.slice(1) || "index.html"

    const type = {
      "index.html": "text/html",
      "music.json": "application/json",
      "badge.svg": "image/svg+xml",
      "earworm.js": "text/javascript",
    }[path]

    if (!type) return res.writeHead(404).end()

    res.writeHead(200, { "Content-Type": type, "Access-Control-Allow-Origin": "*" }).end(file(path))
  })

  const host = await serve(t, (req, res) => {
    const remote = req.url === "/worker"

    const script = remote
      ? 'src="' + worker + 'embed.js"'
      : 'src="' + site + 'earworm.js" data-src="' + site + 'music.json"'

    res.end("<!doctype html><body><script " + script + " defer></script>")
  })

  const browser = await chromium.launch()

  t.after(() => browser.close())

  await t.test("badge links and narrow embeds", async (t) => {
    const { page, calls } = await openPage(t, browser)

    for (const base of [site, worker]) {
      await page.goto(host)
      await page.setContent(`<a href="${base}"><img alt="Play earworm" src="${base}badge.svg"></a>`)
      assert.equal(await page.locator("img").evaluate((img) => img.naturalWidth), 134)
      await page.getByRole("link", { name: "Play earworm" }).click()
      await page.waitForURL(base)

      await page.goto(host + (base === site ? "static" : "worker"))
      await page.addStyleTag({ content: "body{width:190px}" })

      const restored = await page.locator(".play").evaluate((button) => {
        button.click()

        return button.checkVisibility() && button.getRootNode().querySelector(".panel").hidden
      })

      assert.ok(restored)
      await page.waitForURL(base)
      assert.equal(await calls(), undefined)
      await page.goBack()
      await page.getByRole("button", { name: "Play an earworm" }).waitFor()
    }
  })

  await t.test("playback on standalone pages and cross-origin widgets", async (t) => {
    const { page, click, calls } = await openPage(t, browser)

    for (const base of [site, worker]) {
      for (const inline of [false, true]) {
        await page.setViewportSize({ width: inline ? 960 : 375, height: 820 })
        await page.goto(inline ? host + (base === site ? "static" : "worker") : base)

        if (inline) {
          const layout = base === site ? "flex" : "grid"

          await page.addStyleTag({ content: `body{display:${layout};place-items:center}` })
        }

        assert.equal(await calls(), undefined)
        await click("Play an earworm")
        await page.locator("h2").waitFor()
        assert.equal(await page.locator("a:visible").getAttribute("href"), base)
        assert.ok((await page.locator("iframe").boundingBox()).height >= 200)
        await click("Again")
        const [first, replay] = await calls()

        assert.deepEqual(first, replay)
        // The simulated player ignores startSeconds. A first play or a replay corrects it, a manual seek doesn't.
        assert.equal(await page.evaluate(() => player.time), first.startSeconds)

        assert.equal(
          await page.evaluate(() => (player.seekTo(0), player.playVideo(), player.time)),
          0,
        )

        assert.equal(
          await page.evaluate(() => (player.change(0), player.playVideo(), player.time)),
          first.startSeconds,
        )

        if (inline) {
          assert.equal((await page.locator("iframe").boundingBox()).width, 612)

          for (const state of [-1, 1, 3, 2, 0]) {
            await page.evaluate((s) => player.change(s), state)
            await click("Collapse")
            assert.notEqual(await page.evaluate(() => player.state), 1)
            await click("Reopen earworm")
            assert.equal(await page.evaluate(() => player.state === 1), [-1, 1, 3].includes(state))
          }

          await page.locator(".moving").first().waitFor({ state: "detached" })
          assert.ok(await page.locator("#close svg").isVisible())
          assert.equal((await calls()).length, 2)
        }

        await page.evaluate(() => player.events.onAutoplayBlocked())
        await page.getByText("Press play in the video to start.").waitFor()

        for (let i = 0; i < 3; i++) await click("Another")

        await page.waitForFunction(() => calls.length === 5)
        const picks = (await calls()).slice(1)

        assert.notDeepEqual(picks[2], picks[3])

        assert.deepEqual(
          picks
            .slice(0, 3)
            .sort((a, b) => a.startSeconds - b.startSeconds || a.videoId.localeCompare(b.videoId)),
          [
            { videoId: "dQw4w9WgXcQ", startSeconds: 42, endSeconds: 56 },
            { videoId: id, startSeconds: 42 },
            { videoId: "dQw4w9WgXcQ", startSeconds: 134 },
          ],
        )

        const fail = () => page.evaluate(() => player.events.onError({ data: 101, target: player }))
        const failed = picks.at(-1)

        await fail()
        await page.getByText(/can’t play/).waitFor()
        await click("Another")
        await page.waitForFunction(() => calls.length === 6)
        const remaining = (await calls()).at(-1).videoId

        assert.notEqual(remaining, failed.videoId)
        assert.equal(await page.locator("#next").isHidden(), remaining === id)
        await fail()

        if (remaining === id) {
          await page.getByText(/can’t play here. Try Again/).waitFor()
        } else {
          await click("Another")
          await page.getByText(/No other moments/).waitFor()
        }

        assert.equal((await calls()).length, 6)
        await click("Again")
        await page.waitForFunction(() => calls.length === 7)
      }
    }
  })

  await t.test("appearance, keyboard controls and background playback", async (t) => {
    const { page, click, calls } = await openPage(t, browser)

    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
    await page.goto(host + "static")
    await page.locator(".play").dblclick({ position: { x: 35, y: 30 } })
    await page.locator("h2").waitFor()
    assert.equal(page.url(), host + "static")
    await page.getByRole("link", { name: "earworm" }).click()
    await page.waitForURL(site)
    await page.mouse.move(0, 0)
    await page.goto(host + "worker")
    await page.locator(`[data-earworm-version="${pkg.version}"]`).waitFor()

    assert.equal(
      await page.locator(".play").evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(255, 255, 255)",
    )

    const logo = page.locator(".play .ear")
    const earMask = (el) => getComputedStyle(el).maskImage
    const mask = await logo.evaluate(earMask)

    assert.match(mask, /image\/png/)
    assert.equal(await page.locator("header .ear").evaluate(earMask), mask)
    await page.emulateMedia({ forcedColors: "active" })

    assert.ok(
      await logo.evaluate(
        (el) =>
          getComputedStyle(el).backgroundColor !==
          getComputedStyle(el.parentElement).backgroundColor,
      ),
    )

    await page.emulateMedia({ forcedColors: "none" })
    const label = page.locator(".play span")

    assert.equal(await label.isVisible(), false)
    await page.keyboard.press("Tab")
    assert.equal(await label.isVisible(), true)
    await page.keyboard.press("Tab")
    assert.equal(await label.isVisible(), false)
    await logo.hover()
    assert.equal(await label.isVisible(), true)

    const collapsed = Promise.withResolvers()

    await page.route(
      worker + "random?*",
      async (route) => {
        await collapsed.promise
        await route.continue()
      },
      { times: 1 },
    )

    await click("Play an earworm")
    await click("Collapse")
    collapsed.resolve()
    await page.locator("#next:enabled").waitFor({ state: "attached" })
    assert.deepEqual(await calls(), [])
    await click("Reopen earworm")
    assert.equal((await calls()).length, 1)

    await page.locator("#next").focus()

    for (const count of [2, 3]) {
      await page.keyboard.press("Enter")
      await page.waitForFunction((n) => calls.length === n, count)
    }

    assert.equal(await page.evaluate(() => player.state), 1)

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true })
      document.dispatchEvent(new Event("visibilitychange"))
    })

    assert.equal(await page.evaluate(() => player.state), 1)
    // Rebuffering in a hidden tab doesn't pause it either.
    await page.evaluate(() => (player.change(3), player.playVideo()))
    assert.equal(await page.evaluate(() => player.state), 1)
  })

  await t.test(
    "recovery from connection failures, empty collections and player timeouts",
    async (t) => {
      const { page, click, calls } = await openPage(t, browser)

      await page.route(site + "music.json", (route) => route.abort(), { times: 1 })
      await page.goto(site)
      await click("Play an earworm")
      await page.getByText(/Check your connection/).waitFor()
      await click("Retry")
      await page.locator("h2").waitFor()

      const single = { moments: [collection.moments[0]] }

      await page.route(site + "music.json", (route) => route.fulfill({ json: single }), {
        times: 1,
      })

      await page.goto(site)
      await click("Play an earworm")
      await page.getByText("Fallback").waitFor()
      assert.equal(await page.locator("#next").isHidden(), true)
      await click("Again")
      assert.equal((await calls()).length, 2)

      await kv.put("collection", '{"moments":[]}')
      await page.goto(worker)
      await click("Play an earworm")
      await page.getByText(/No moments/).waitFor()
      await kv.put("collection", JSON.stringify(single))
      await click("Retry")
      await page.getByText("Fallback").waitFor()
      assert.equal(await page.locator("#next").isHidden(), true)
      await page.evaluate(() => player.change(0))
      assert.equal(await page.locator("#status").textContent(), "")
      await click("Again")
      assert.equal((await calls()).length, 2)

      await kv.put("collection", JSON.stringify({ moments: collection.moments.slice(1) }))
      await page.goto(worker)
      await click("Play an earworm")
      await page.locator("h2").waitFor()
      await click("Another")
      await page.waitForFunction(() => calls.length === 2)
      assert.equal((await calls()).length, 2)
      const edited = example.replace("My Earworms", '"</title><script>bad()</script>"')

      writeFileSync(input, edited)
      assert.equal(run("build").status, 0)
      await page.goto(site)
      assert.equal(await page.locator("h1").textContent(), "</title><script>bad()</script>")
      await page.clock.install()
      await page.goto(site)

      await page.route(
        "https://www.youtube.com/iframe_api",
        (route) =>
          route.fulfill({ contentType: "text/javascript", body: "window.YT = { loading: 1 }" }),
        { times: 1 },
      )

      await click("Play an earworm")
      await page.waitForFunction(() => window.YT?.loading)
      await page.clock.fastForward(12001)
      await page.getByText(/Check your connection/).waitFor()
      await click("Again")
      await page.locator("h2").waitFor()
    },
  )
})

// Ten seconds of silence, as 8-bit PCM and as 32 kbps MP3 frames.
const wav = Buffer.alloc(44 + 80000, 128)

wav.write("RIFF\0\0\0\0WAVEfmt ", "latin1")
wav.writeUInt32LE(wav.length - 8, 4)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(8000, 28)
wav.writeUInt16LE(1, 32)
wav.writeUInt16LE(8, 34)
wav.write("data", 36)
wav.writeUInt32LE(80000, 40)
const mp3 = Buffer.alloc(104 * 383)

for (let i = 0; i < mp3.length; i += 104) mp3.writeUInt32BE(0xfffb10c4, i)

const engines = { chromium, firefox }

for (const engine of Object.keys(engines))
  test("audio playback in " + engine, { concurrency: 4, timeout: 120000 }, async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "earworm-"))

    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    writeFileSync(join(cwd, "earworm.yaml"), "songs: [{audio: ./recordings/a.wav, start: 0}]")
    const built = spawnSync(process.execPath, [resolve("dist/cli.js"), "build"], { cwd })

    assert.equal(built.status, 0)
    const { default: worker } = await import("../dist/worker.js")
    const collections = {}
    const missing = new Set()
    const gates = {}
    const requests = []

    // Serves /static/<name>/ and /worker/<name>/, each with a recordings folder beside the collection.
    const site = await serve(t, async (req, res) => {
      const url = new URL(req.url, "http://localhost")
      const [, kind, name, ...rest] = url.pathname.split("/")
      const path = rest.join("/")

      requests.push(req.url)

      if (path.startsWith("recordings/")) {
        await gates[name]

        if (missing.has(name)) return res.writeHead(404).end()

        const body = path.endsWith(".mp3") ? mp3 : wav
        const type = path.endsWith(".mp3") ? "audio/mpeg" : "audio/wav"
        const range = !path.includes("norange") && /bytes=(\d+)-(\d*)/.exec(req.headers.range)
        const headers = { "Content-Type": type, "Cache-Control": "no-store" }

        if (!range)
          return res.writeHead(200, { ...headers, "Content-Length": body.length }).end(body)

        const from = Number(range[1])
        const to = Math.min(Number(range[2] || Infinity), body.length - 1)

        return res
          .writeHead(206, {
            ...headers,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${from}-${to}/${body.length}`,
            "Content-Length": to - from + 1,
          })
          .end(body.subarray(from, to + 1))
      }

      if (kind === "worker") {
        const COLLECTION = { get: async () => collections[name] }
        const reply = await worker.fetch(new Request(url), { SLUG: "worker/" + name, COLLECTION })

        return res
          .writeHead(reply.status, Object.fromEntries(reply.headers))
          .end(await reply.text())
      }

      res.setHeader("Access-Control-Allow-Origin", "*")

      if (path === "music.json") return res.end(JSON.stringify(collections[name]))

      if (path && path !== "earworm.js") return res.writeHead(404).end()

      res.setHeader("Content-Type", path ? "text/javascript" : "text/html")
      res.end(readFileSync(join(cwd, "public", path || "index.html")))
    })

    // Embeds the collection at the same path on the other server.
    const host = await serve(t, (req, res) => {
      const { pathname, searchParams } = new URL(req.url, site)
      const base = site.slice(0, -1) + pathname

      const script = pathname.startsWith("/worker")
        ? `src="${base}embed.js"`
        : `src="${base}earworm.js" data-src="${base}music.json"`

      res.setHeader("Content-Type", "text/html")

      res.end(
        `<!doctype html><body style="margin:0;width:${searchParams.get("w") ?? 640}px"><script ${script} defer></script>`,
      )
    })

    const browser = await engines[engine].launch()

    t.after(() => browser.close())

    async function open(t, url, yaml) {
      collections[url.split("/")[4]] = normalize(yaml)
      const opened = await openPage(t, browser)
      const { page } = opened
      const audio = page.locator("audio")

      page.setDefaultTimeout(8000)
      await page.goto(url)

      await audio.evaluate((el) => {
        window.log = []

        for (const type of ["playing", "pause", "ended"])
          el.addEventListener(type, () => log.push([type, el.currentTime]))
      })

      const state = () =>
        audio.evaluate((el) => ({
          paused: el.paused,
          time: el.currentTime,
          src: el.currentSrc,
          hidden: el.hidden,
        }))

      // Waits for the nth event of a type and returns its position.
      const event = async (type, n = 1) => {
        const find = ([type, n]) => log.filter((e) => e[0] === type)[n - 1]

        await page.waitForFunction(find, [type, n])

        return (await page.evaluate(find, [type, n]))[1]
      }

      const see = (text) => page.getByText(text).waitFor()

      const loaded = () =>
        page.waitForFunction(
          () =>
            document.querySelector("[data-earworm-version]").shadowRoot.querySelector("audio")
              .readyState,
        )

      return { ...opened, audio, state, event, see, loaded }
    }

    const near = (actual, expected) =>
      assert.ok(actual > expected - 0.1 && actual < expected + 0.6, `${actual} is near ${expected}`)

    const video = `\n  - youtube: ${id}\n    start: 42`
    const tests = []
    const scenario = (name, fn) => tests.push(t.test(name, fn))

    for (const kind of ["static", "worker"])
      for (const [origin, ext] of [
        [site, "wav"],
        [host, "mp3"],
      ])
        scenario(`${kind} ${origin === site ? "page" : "embed"} snippet and replay`, async (t) => {
          const name = "snippet" + ext

          const { page, click, calls, state, event, see } = await open(
            t,
            `${origin}${kind}/${name}/`,
            `songs: [{audio: "./recordings/a.${ext}?v=1", title: Rehearsal, artist: The Trio, start: 3, end: 4, note: Bass}]`,
          )

          await click("Play an earworm")
          near(await event("playing"), 3)
          await see("Rehearsal · The Trio")
          await see("Bass")
          near(await event("pause"), 4)
          assert.equal((await state()).src, `${site}${kind}/${name}/recordings/a.${ext}?v=1#t=3,4`)
          await click("Again")
          near(await event("playing", 2), 3)
          near(await event("pause", 2), 4)
          assert.equal(await page.locator("#next").isHidden(), true)
          assert.equal(await calls(), undefined)
          assert.equal(await page.locator("script[src*=youtube]").count(), 0)
        })

    scenario("mixed rounds, switching and inactive players", async (t) => {
      const { page, click, calls, audio, state, see } = await open(
        t,
        host + "static/mixed/",
        `songs:
  - audio: recordings/a.wav
    title: Song
    snippets: [{start: 1}, {start: 5}]${video}`,
      )

      const seen = []

      for (let i = 0; i < 9; i++) {
        await click(i ? "Another" : "Play an earworm")
        await page.locator("h2").filter({ hasText: /./ }).waitFor()
        const { hidden, paused, src } = await state()

        assert.equal(await page.locator("#screen").isHidden(), !hidden)
        assert.equal(paused, hidden)

        if (hidden) {
          await see("Fallback")

          if (src) {
            await audio.evaluate((el) => void el.play().catch(() => {}))
            await page.waitForFunction(() => log.at(-1)[0] === "pause")
            assert.equal((await state()).paused, true)
          }

          assert.equal(await page.locator("h2").textContent(), "Fallback")
        } else {
          await see("Song")

          if (await calls()) {
            assert.equal(await page.evaluate(() => player.state), 2)

            // Late events from the hidden video.
            await page.evaluate(() => {
              player.change(1)
              player.events.onError({ data: 150, target: player })
              player.events.onAutoplayBlocked()
            })

            assert.equal(await page.evaluate(() => player.state), 2)
            assert.equal(await page.locator("#status").textContent(), "")
            assert.equal(await page.locator("h2").textContent(), "Song")
          }
        }

        seen.push(hidden ? "video" : new URL(src).hash)
      }

      for (let i = 0; i < 9; i += 3)
        assert.deepEqual(seen.slice(i, i + 3).sort(), ["#t=1", "#t=5", "video"])

      assert.equal((await calls()).length, 3)
    })

    scenario("placeholder keeps its size while the video API loads", async (t) => {
      const { page, click, state } = await open(
        t,
        host + "worker/placeholder/",
        `songs:\n  - audio: recordings/a.wav\n    start: 0${video}`,
      )

      const api = Promise.withResolvers()

      await page.route("https://www.youtube.com/iframe_api", async (route) => {
        await api.promise
        await route.fallback()
      })

      await click("Play an earworm")

      await page.waitForFunction(
        () => document.querySelector("script[src*=youtube]") || log.length > 0,
      )

      if (!(await state()).hidden) await click("Another")

      await page.waitForFunction(() => document.querySelector("script[src*=youtube]"))
      const size = await page.locator("#screen:empty").boundingBox()

      assert.equal(size.width, 612)
      api.resolve()
      await page.locator("iframe").waitFor()
      assert.deepEqual(await page.locator("#screen").boundingBox(), size)
      assert.equal((await state()).paused, true)
    })

    scenario("collapse, resume, manual pause and natural end", async (t) => {
      const url = host + "static/collapse/?w=228"

      const { page, click, audio, state, event } = await open(
        t,
        url,
        "songs: [{audio: recordings/a.wav, start: 7}]",
      )

      await click("Play an earworm")
      near(await event("playing"), 7)
      const { src } = await state()

      await click("Collapse")
      const { paused, time } = await state()

      assert.equal(paused, true)
      // Media keys can still reach a collapsed player.
      await audio.evaluate((el) => void el.play().catch(() => {}))
      await event("pause", 2)
      assert.equal((await state()).paused, true)
      await click("Reopen earworm")
      await page.waitForFunction(() => log.at(-1)[0] === "playing")
      const resumed = await state()

      assert.equal(resumed.paused, false)
      assert.equal(resumed.src, src)
      assert.ok(resumed.time >= time)
      assert.equal(page.url(), url)

      await audio.evaluate((el) => el.pause())
      await click("Collapse")
      await click("Reopen earworm")
      assert.equal((await state()).paused, true)
      await audio.evaluate((el) => el.play())
      near(await event("ended"), 10)
      await click("Collapse")
      await click("Reopen earworm")
      assert.equal((await state()).paused, true)
      near((await state()).time, 10)

      // One pixel narrower opens the collection page.
      await page.goto(host + "static/collapse/?w=227")
      await click("Play an earworm")
      await page.waitForURL(site + "static/collapse/")
    })

    scenario("collapse while the file loads", async (t) => {
      const gate = Promise.withResolvers()

      gates.loading = gate.promise

      const { page, click, state, event, loaded } = await open(
        t,
        host + "worker/loading/",
        "songs: [{audio: recordings/a.wav, title: Song, start: 3}]",
      )

      await click("Play an earworm")
      await page.locator("#again:enabled").waitFor()
      await click("Collapse")
      gate.resolve()

      await loaded()

      assert.equal((await state()).paused, true)
      assert.equal(await page.evaluate(() => log.some(([type]) => type === "playing")), false)
      await click("Reopen earworm")
      near(await event("playing"), 3)
      assert.equal(await page.locator("#status").textContent(), "")
    })

    for (const kind of ["static", "worker"])
      scenario(kind + " missing file leaves the shuffle until a retry works", async (t) => {
        const name = "missing" + kind

        missing.add(name)

        const { page, click, calls, event, see } = await open(
          t,
          `${host}${kind}/${name}/`,
          `songs:
  - audio: recordings/a.wav?token=secret
    title: Song
    snippets: [{start: 1}, {start: 2}]${video}`,
        )

        await click("Play an earworm")
        await see(/Song|Fallback|can’t play/)

        // Rounds hold two missing snippets, so one comes up within two draws.
        if (await calls()) await click("Another")

        await see("This audio can’t play here. Try Again or another moment.")
        assert.equal(await page.locator("h2").textContent(), "")
        const videos = (await calls())?.length ?? 0

        await click("Another")
        await see("Fallback")
        assert.equal((await calls()).length, videos + 1)
        assert.equal(await page.locator("#next").isHidden(), true)

        const draws = requests.filter((url) => url.includes(name + "/random"))

        assert.equal(draws.length > 0, kind === "worker")

        if (kind === "worker") {
          assert.match(draws.at(-1), /skip=a%3A0$/)
          assert.ok(!draws.some((url) => url.includes("secret")))
        }

        await page.goto(`${host}${kind}/${name}/`)
        collections[name] = normalize("songs: [{audio: recordings/a.wav, title: Song, start: 1}]")
        await page.reload()

        await page
          .locator("audio")
          .evaluate((el) => (window.log = []) && (el.onplay = () => log.push(["play", 0])))

        await click("Play an earworm")
        await see("This audio can’t play here. Try Again.")
        missing.delete(name)
        await click("Again")
        await see("Song")
        await event("play", 2)
      })

    scenario("refused connection, then no playable moments, then recovery", async (t) => {
      const closed = createServer().listen(0, "127.0.0.1")

      await once(closed, "listening")
      const { port } = closed.address()

      closed.close()

      const { page, click, see } = await open(
        t,
        host + "static/refused/",
        `songs:
  - audio: http://127.0.0.1:${port}/a.wav
    start: 1
  - audio: http://127.0.0.1:${port}/b.wav
    start: 1`,
      )

      await click("Play an earworm")
      await see(/can’t play here/)
      await click("Another")
      await see(/can’t play here/)

      if (await page.locator("#next").isVisible()) {
        await click("Another")
        await see(/No other moments can play/)
      }

      const server = createServer((req, res) =>
        res.writeHead(200, { "Content-Type": "audio/wav" }).end(wav),
      ).listen(port, "127.0.0.1")

      t.after(() => server.close())
      await once(server, "listening")
      await click("Again")
      // This server ignores ranges, so the file now loads but can't seek.
      await see(/Couldn’t jump/)
    })

    for (const ext of ["wav", "mp3"])
      scenario(`${ext} host without ranges never plays the wrong section`, async (t) => {
        const { page, click, audio, event, see } = await open(
          t,
          `${site}static/norange${ext}/`,
          `songs:
  - audio: recordings/norange.${ext}
    title: Song
    snippets: [{start: 5}, {start: 6}, {start: 0}]`,
        )

        await click("Play an earworm")

        for (let failures = 0, i = 0; i < 3; i++) {
          await see(/Couldn’t jump|Song/)
          const title = await page.locator("h2").textContent()

          if (title) near(await event("playing"), 0)
          else {
            failures++
            assert.equal(await audio.evaluate((el) => el.paused && !el.hasAttribute("src")), true)
            await click("Again")
            await see(/Couldn’t jump/)
          }

          // The snippet at zero stays eligible after the others fail.
          if (i === 2) assert.equal(failures, 2)
          else await click("Another")
        }
      })

    scenario("start past the end of the file", async (t) => {
      const { click, see } = await open(
        t,
        site + "static/past/",
        "songs: [{audio: recordings/a.wav, start: 30}]",
      )

      await click("Play an earworm")
      await see(/may be shorter.*Try Again\.$/)
    })

    scenario("seeking before the snippet during loading", async (t) => {
      const { click, audio, event, see } = await open(
        t,
        site + "static/early-seek/",
        "songs: [{audio: recordings/a.wav, title: Song, start: 7}]",
      )

      await audio.evaluate((el) => {
        el.addEventListener("loadedmetadata", () => (el.currentTime = 5), {
          once: true,
          capture: true,
        })
      })

      await click("Play an earworm")
      near(await event("playing"), 5)
      await see("Song")
    })

    scenario("blocked autoplay, empty ranges, cancellation and interrupted loading", async (t) => {
      const { page, click, audio, state, event, see, loaded } = await open(
        t,
        site + "static/errors/",
        "songs: [{audio: recordings/a.wav, title: Song, start: 3}]",
      )

      const reject = (name) =>
        audio.evaluate((el, name) => {
          el.play = () => {
            delete el.play

            return Promise.reject(new DOMException("", name))
          }
        }, name)

      await reject("NotAllowedError")
      await click("Play an earworm")
      await see("Press play in the player to start.")
      await audio.evaluate((el) => el.play())
      near(await event("playing"), 3)
      await see("Song")

      await reject("AbortError")
      await click("Again")

      await loaded()

      assert.equal(await page.locator("#status").textContent(), "Finding a moment…")

      // Some files report no ranges until they can play.
      await audio.evaluate((el) => {
        const { seekable } = el

        Object.defineProperty(el, "seekable", {
          configurable: true,
          get: () => (el.readyState < 3 ? { length: 0 } : (delete el.seekable, el.seekable)),
        })

        return seekable.length
      })

      await click("Again")
      await see("Song")
      assert.equal((await state()).paused, false)

      await audio.evaluate((el) => {
        window.changes = 0

        new MutationObserver(() => changes++).observe(el.getRootNode().querySelector("#status"), {
          childList: true,
        })

        Object.defineProperty(el, "error", { configurable: true, value: { code: 2 } })
        el.dispatchEvent(new Event("error"))
        el.dispatchEvent(new Event("error"))
      })

      await see("The connection was interrupted. Try Again.")
      assert.equal(await page.evaluate(() => changes), 1)
      await audio.evaluate((el) => delete el.error)

      await reject("NotSupportedError")
      await click("Again")
      await see("This audio can’t play here. Try Again.")
      await click("Again")
      await see("Song")
    })

    await Promise.all(tests)
  })
