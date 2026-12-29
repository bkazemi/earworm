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
import { chromium } from "playwright"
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
  assert.throws(() => normalize("songs: [{start: 0}]"), /Use a YouTube video ID/)
  assert.throws(() => normalize("songs: &x [*x]"))
  assert.throws(() => parse(id + "\n    title: Foo: Bar"), /Invalid YAML\..*line 3, column \d+/)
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

  await run("publish")

  assert.deepEqual(writes, [
    {
      path: `${prefix}/storage/kv/namespaces/${namespace}/values/collection`,
      body: JSON.stringify(collection),
    },
  ])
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

  async function openPage(t) {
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

  await t.test("badge links and narrow embeds", async (t) => {
    const { page, calls } = await openPage(t)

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
    const { page, click, calls } = await openPage(t)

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
          await page.getByText(/No other videos/).waitFor()
        }

        assert.equal((await calls()).length, 6)
        await click("Again")
        await page.waitForFunction(() => calls.length === 7)
      }
    }
  })

  await t.test("appearance, keyboard controls and background playback", async (t) => {
    const { page, click, calls } = await openPage(t)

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
      const { page, click, calls } = await openPage(t)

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
