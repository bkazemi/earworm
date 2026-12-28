import { draw, type Moment, type Collection } from "./shared.ts"

declare const HEAD: string, FACE: string
interface Player {
  loadVideoById(args: { videoId: string; startSeconds: number; endSeconds?: number }): void
  pauseVideo(): void
  playVideo(): void
  getPlayerState(): number
  getVideoData(): { title?: string }
  destroy(): void
}
declare global {
  interface Window {
    YT?: { loading?: number; Player?: new (node: HTMLElement, config: object) => Player }
  }
}
const script = document.currentScript as HTMLScriptElement
const standalone = script.hasAttribute("data-page")
const base = new URL(".", script.src)
const source = script.dataset.src && new URL(script.dataset.src, document.baseURI)
const host = document.createElement("div")
host.style.display = "block"
if (script.parentElement === document.head) document.body.append(host)
else script.after(host)
const root = host.attachShadow({ mode: "open" })
if (!document.getElementById("earworm-font")) {
  const font = document.createElement("style")
  font.id = "earworm-font"
  font.textContent = FACE
  document.head.append(font)
}
root.innerHTML = `<style>
:host{all:initial;display:block;color-scheme:light dark}
section{--ink:#252722;--paper:#faf6eb;--pop:#ffad79;--dim:#625e54;
  color:var(--ink);font:16px/1.5 system-ui,sans-serif;max-width:640px;overflow-wrap:anywhere}
@media(prefers-color-scheme:dark){section{--ink:#faf6eb;--paper:#20211e;--dim:#cec7bb}
a img{filter:invert(1);mix-blend-mode:screen}}
[hidden]{display:none!important}
button,a,h1,h2{font-family:EarwormNunito,system-ui,sans-serif;font-weight:700}
a{display:inline-flex;align-items:center;text-decoration:none;color:inherit;gap:4px;font-size:19px}
a:hover{text-decoration:underline}img{width:32px;mix-blend-mode:multiply}
button{font-size:16px;border:1.5px solid var(--ink);border-radius:40px;background:var(--paper);
  padding:10px 18px;color:inherit;cursor:pointer;min-height:44px}
button:hover{box-shadow:0 3px var(--ink);transform:translateY(-2px)}
button:disabled{opacity:.6;cursor:wait}
.play,#next{background:var(--pop);color:#242520}
.play{display:inline-flex;align-items:center;gap:6px;padding:6px 16px 6px 9px;font-size:18px;color-scheme:light}
svg{width:16px;margin-left:6px}
.page{text-align:center}
.page a{font-size:28px}.page a img{width:48px}
h1{font-size:clamp(36px,7vw,66px);line-height:1.08;letter-spacing:-.04em;margin:28px 0 34px}
.page .play{padding:16px 32px;font-size:21px;box-shadow:0 4px var(--ink)}
.panel{background:var(--paper);border-radius:18px;padding:14px}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.page header,.page footer{justify-content:center}
#screen{margin:16px auto 0}
iframe{display:block;width:100%;height:auto;min-width:200px;aspect-ratio:16/9;min-height:200px;border:0;border-radius:8px}
h2{font-size:22px;margin:16px 0 0}
p{margin:6px 0;color:var(--dim)}
footer{margin-top:18px;justify-content:flex-start}
</style>
<section>
<div id="intro"><div id="heading"></div>
<button class="play" aria-label="Play an earworm">${standalone ? "Play an earworm" : '<img alt="" src="' + HEAD + '">earworm'}
<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1L15 8 3 15Z" fill="currentColor"/></svg></button></div>
<div class="panel" hidden>
<header><a><img src="${HEAD}" alt="">earworm</a><button id="close">Collapse</button></header>
<div id="screen"></div>
<div aria-live="polite"><h2></h2><p id="note"></p><p id="status"></p></div>
<footer><button id="again">Again</button><button id="next">Another</button></footer>
</div></section>`
const get = (s: string) => root.querySelector<HTMLElement>(s)!
const intro = get("#intro"),
  panel = get(".panel"),
  screen = get("#screen")
const play = get(".play"),
  close = get("#close"),
  title = get("h2"),
  note = get("#note"),
  status = get("#status")
const again = root.querySelector<HTMLButtonElement>("#again")!
const next = root.querySelector<HTMLButtonElement>("#next")!
root.querySelector("a")!.href = base.href
if (standalone) {
  get("section").className = "page"
  get("#heading").append(get("a").cloneNode(true))
  const name = document.createElement("h1")
  name.textContent = document.title === "earworm" ? "What’s on repeat?" : document.title
  get("#heading").append(name)
  close.hidden = true
}
const seed = crypto.getRandomValues(new Uint32Array(1))[0]
let step = 0
let data: Collection | undefined
let current: Moment | undefined
let player: Player | undefined
let resume = false
let pending = false

async function select() {
  const url = new URL("random", base)
  url.search = new URLSearchParams({ seed: String(seed), step: String(step) }).toString()
  if (source && data?.moments.length) return draw(data.moments, seed, step)
  const response = await fetch(source || url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  })
  if (!source && response.status === 404) return
  if (!response.ok) throw Error()
  if (!source) return (await response.json()) as Moment
  data = (await response.json()) as Collection
  return draw(data.moments, seed, step)
}

function createPlayer(): Promise<Player> {
  return new Promise((resolve, reject) => {
    let tag = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    )
    if (!window.YT?.Player && !tag) {
      tag = document.createElement("script")
      tag.src = "https://www.youtube.com/iframe_api"
      document.head.append(tag)
    }
    let instance: Player | undefined
    const timeout = setTimeout(() => {
      clearInterval(poll)
      if (!window.YT?.Player) {
        tag?.remove()
        if (window.YT) window.YT.loading = 0
      }
      instance?.destroy()
      screen.replaceChildren()
      reject(Error())
    }, 12000)
    const poll = setInterval(() => {
      if (!window.YT?.Player) return
      clearInterval(poll)
      const node = document.createElement("div")
      screen.replaceChildren(node)
      instance = new window.YT.Player(node, {
        width: "100%",
        height: "100%",
        playerVars: { origin: location.origin, playsinline: 1, controls: 1 },
        events: {
          onReady: ({ target }: { target: Player }) => {
            clearTimeout(timeout)
            resolve(target)
          },
          onStateChange: ({ data, target }: { data: number; target: Player }) => {
            if (data === 1 && (document.hidden || panel.hidden || screen.clientWidth < 200)) {
              target.pauseVideo()
              return
            }
            if (data === 1 && current) {
              title.textContent = [
                current.title || target.getVideoData?.().title || "Now playing",
                current.artist,
              ]
                .filter(Boolean)
                .join(" · ")
              note.textContent = current.note || ""
              status.textContent = ""
            }
            if (data === 0) status.textContent = "Play it again or try another."
          },
          onAutoplayBlocked: () => {
            status.textContent = "Press play in the video to start."
          },
          onError: ({ data }: { data: number }) => {
            status.textContent =
              data === 153
                ? "YouTube couldn’t identify this site. Open the collection using the earworm link."
                : "This video can’t play here. Try another moment."
          },
        },
      })
    }, 50)
  })
}

async function load(replay = false) {
  const active = root.activeElement
  next.disabled = again.disabled = true
  player?.pauseVideo()
  resume = false
  title.textContent = note.textContent = ""
  status.textContent = "Finding a moment…"
  try {
    if (!replay) {
      const moment = await select()
      if (!moment) {
        status.textContent = "No moments yet. Try again later."
        return
      }
      current = moment
      step++
    }
    player ??= await createPlayer()
    if (panel.hidden) {
      pending = true
      return
    }
    const { youtubeVideoId, startSeconds, endSeconds } = current!
    status.textContent = "If playback doesn’t start, press play in the video."
    player.loadVideoById({
      videoId: youtubeVideoId,
      startSeconds,
      ...(endSeconds == null ? {} : { endSeconds }),
    })
  } catch {
    status.textContent = "Couldn't load the collection or player. Check your connection and retry."
  } finally {
    next.disabled = again.disabled = false
    again.hidden = !current
    next.textContent = current ? "Another" : "Retry"
    if (document.activeElement === document.body && active instanceof HTMLElement) active.focus()
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) player?.pauseVideo()
})

function showPanel(open: boolean) {
  panel.hidden = !open
  intro.hidden = open
  host.style.width = open ? "min(100%, 640px)" : ""
}

close.onclick = () => {
  resume = !next.disabled && [1, 3].includes(player?.getPlayerState() ?? -1)
  player?.pauseVideo()
  showPanel(false)
  play.setAttribute("aria-label", "Reopen earworm")
  play.focus()
}
let opened = false
play.onclick = () => {
  showPanel(true)
  if (!standalone && screen.clientWidth < 200) {
    showPanel(false)
    location.assign(base)
    return
  }
  if (!opened) {
    opened = true
    void load()
  } else if (pending) {
    pending = false
    void load(true)
  } else if (resume) player?.playVideo()
  if (!standalone) close.focus()
  else {
    status.tabIndex = -1
    status.focus()
  }
}
again.onclick = () => load(true)
next.onclick = () => load()
