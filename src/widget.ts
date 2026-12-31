import { draw, skipKey, type PickedMoment, type Collection } from "./shared.ts"

declare const HEAD: string, FACE: string, VERSION: string

interface Player {
  loadVideoById(args: { videoId: string; startSeconds: number; endSeconds?: number }): void
  pauseVideo(): void
  playVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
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
host.dataset.earwormVersion = VERSION

if (script.parentElement === document.head) document.body.append(host)
else script.after(host)

const root = host.attachShadow({ mode: "open" })

if (!document.getElementById("earworm-font")) {
  const font = document.createElement("style")

  font.id = "earworm-font"
  font.textContent = FACE
  document.head.append(font)
}

const triangle =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1L15 8 3 15Z" fill="currentColor"/></svg>'

root.innerHTML = `<style>
:host{all:initial;display:block;color-scheme:light dark}
section{--ink:#252722;--paper:#faf6eb;--dim:#625e54;
  color:var(--ink);font:16px/1.5 EarwormFigtree,system-ui,sans-serif;max-width:640px;overflow-wrap:anywhere}
@media(prefers-color-scheme:dark){section{--ink:#faf6eb;--paper:#20211e;--dim:#cec7bb}}
[hidden]{display:none!important}
button,a,h1,h2{font-family:inherit;font-weight:700}
/* Nunito is only for the earworm wordmark. */
.play,a{font-family:EarwormNunito,system-ui,sans-serif}
a{display:inline-flex;align-items:center;text-decoration:none;color:inherit;gap:4px;font-size:19px}
a:hover{text-decoration:underline}
.ear{width:32px;aspect-ratio:1;background:currentColor;
  mask:linear-gradient(white,white),url(${HEAD}) center/contain luminance;
  mask-composite:exclude}
@media(forced-colors:active){.ear{background:CanvasText}}
button{font-size:16px;border:1.5px solid var(--ink);border-radius:40px;background:var(--paper);
  padding:10px 18px;color:inherit;cursor:pointer;min-height:44px}
button:hover{box-shadow:0 3px var(--ink)}
button:disabled{opacity:.6;cursor:wait}
.play,#close{-webkit-tap-highlight-color:transparent}
.play,#next{background:white;color:#252722;border-color:#252722}
.play{display:inline-flex;align-items:center;gap:6px;padding:6px 16px 6px 9px;font-size:18px;color-scheme:light}
svg{width:16px}
#close{display:grid;place-items:center;width:44px;padding:0}
#close svg{transform:rotate(-90deg)}
section:not(.page) #intro{width:180px;max-width:100%}
.play span{max-width:0;overflow:hidden;white-space:nowrap;opacity:0}
.play:focus-visible span{max-width:5em;opacity:1}
@media(hover:hover){.play:hover span{max-width:5em;opacity:1}}
section:not(.page) .panel{position:relative;isolation:isolate;background:none}
section:not(.page) .panel::before{
  content:"";position:absolute;inset:0;z-index:-1;border:1.5px solid var(--ink);
  border-radius:18px;background:var(--paper);pointer-events:none}
@media(prefers-reduced-motion:no-preference){
  .play span{transition:max-width 150ms,opacity 150ms}
  section:not(.page){position:relative;display:grid;grid-template-columns:minmax(0,1fr);align-items:start}
  section:not(.page)>div{grid-area:1/1}
  section>.moving{position:absolute;top:0;left:0;pointer-events:none;z-index:1}
  section:has(>.moving) :is(button,a) :is(svg,.ear){visibility:hidden}
  section:not(.page) .panel{
    /* 1px of slack keeps fractional sizes from shaving the border. */
    box-sizing:border-box;interpolate-size:allow-keywords;clip-path:inset(-1px round 19px);
    transition:height 200ms ease-out,clip-path 200ms ease-out,display 200ms allow-discrete}
  .panel::before{transition:all 200ms ease-out}
  section:not(.page) .panel>*{transition:opacity 70ms 150ms}
  section:not(.page) .panel[hidden]{
    height:46px;pointer-events:none;clip-path:inset(0 var(--cut) 0 0 round 23px)}
  section:not(.page) .panel[hidden]::before{
    right:var(--cut);border-radius:23px;background:white;border-color:#252722}
  section:not(.page) .panel[hidden]>*{opacity:0;transition:opacity 45ms}
  @starting-style{
    section:not(.page) .panel:not([hidden]){height:46px;clip-path:inset(0 var(--cut) 0 0 round 23px)}
    section:not(.page) .panel:not([hidden])::before{
      right:var(--cut);border-radius:23px;background:white;border-color:#252722}
    section:not(.page) .panel:not([hidden])>*{opacity:0}
  }
}
.page{text-align:center}
/* The ear image has blank space on its left. Trimming it centers the visible logo. */
.page a{font-size:28px}.page a .ear{width:48px;margin-left:-6px}
h1{font-size:clamp(36px,7vw,66px);line-height:1.08;letter-spacing:-.04em;margin:0 0 34px}
/* The badge, enlarged. */
.page .play{font-size:clamp(30px,10vw,44px);gap:.06em;padding:.24em .55em .24em .41em;border-radius:2em;box-shadow:0 4px var(--ink)}
.page .play .ear{width:1.65em}
.page .play span{max-width:none;opacity:1}
.page .play svg{width:.7em;margin-left:.45em;color:#bd4925}
.panel{background:var(--paper);border-radius:18px;padding:14px}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.page header,.page footer{justify-content:center}
#screen{margin:16px auto 0}
#screen:empty{width:100%;aspect-ratio:16/9;min-height:200px;border-radius:8px;background:black}
iframe{display:block;width:100%;height:auto;min-width:200px;aspect-ratio:16/9;min-height:200px;border:0;border-radius:8px}
audio{display:block;width:100%;margin:16px 0 0}
h2{font-size:22px;margin:16px 0 0}
p{margin:6px 0;color:var(--dim)}
p:empty{display:none}
/* Room for a title, one line or two on phones, so loading moves nothing. */
[aria-live]{display:flow-root;min-height:49px}
@media(max-width:480px){[aria-live]{min-height:82px}}
footer{margin-top:18px;min-height:44px;justify-content:flex-start}
</style>
<section>
<div id="intro"><div id="heading"></div>
<button class="play" aria-label="Play an earworm"><i class="ear"></i><span>earworm</span>
${triangle}</button></div>
<div class="panel" hidden>
<header><a><i class="ear"></i>earworm</a><button id="close" aria-label="Collapse" title="Collapse">${triangle}</button></header>
<div id="screen"></div>
<audio controls preload="auto" hidden></audio>
<div aria-live="polite"><h2></h2><p id="note"></p><p id="status"></p></div>
<footer><button id="again" hidden>Again</button><button id="next" hidden>Another</button></footer>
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

const audio = root.querySelector("audio")!
const again = root.querySelector<HTMLButtonElement>("#again")!
const next = root.querySelector<HTMLButtonElement>("#next")!
const link = root.querySelector("a")!

link.href = base.href
// The header link opens under the pointer after the first click on the pill.
link.onclick = (event) => event.detail < 2

if (standalone) {
  get("section").className = "page"

  if (document.title !== "earworm") {
    const name = document.createElement("h1")

    name.textContent = document.title
    get("#heading").append(name)
  }

  close.hidden = true
}

const seed = crypto.getRandomValues(new Uint32Array(1))[0]
const skip = new Set<string>()
let step = 0
let data: Collection | undefined
let current: PickedMoment | undefined
let player: Player | undefined
let resume = false
let pending = false
let starting = false
let selecting = false
let failed = false
let attempt = 0

function showTitle(moment: PickedMoment, fallback: string) {
  title.textContent = [moment.title || fallback, moment.artist].filter(Boolean).join(" · ")
}

async function select() {
  const url = new URL("random", base)

  url.search = new URLSearchParams({ seed: String(seed), step: String(step) }).toString()

  for (const id of skip) url.searchParams.append("skip", id)

  if (source && data?.moments.length) return draw(data.moments, seed, step, skip)

  const response = await fetch(source || url, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  })

  if (!source && response.status === 404) return

  if (!response.ok) throw Error()

  if (!source) return (await response.json()) as PickedMoment

  data = (await response.json()) as Collection

  return draw(data.moments, seed, step, skip)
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
            const inactive = selecting || current?.audioUrl

            if (data === 1 && (inactive || panel.hidden || screen.clientWidth < 200)) {
              target.pauseVideo()

              return
            }

            if (inactive) return

            if (data === 1 && current) {
              // YouTube's replay button, and sometimes a first play, starts at the beginning of the video.
              if (starting && target.getCurrentTime() < Math.min(5, current.startSeconds))
                target.seekTo(current.startSeconds, true)

              starting = false
              skip.delete(skipKey(current))
              showTitle(current, target.getVideoData?.().title || "Now playing")
              note.textContent = current.note || ""
              status.textContent = ""
            }

            if (data === 0) starting = true
          },
          onAutoplayBlocked: () => {
            if (selecting || current?.audioUrl) return

            status.textContent = "Press play in the video to start."
          },
          onError: ({ data, target }: { data: number; target: Player }) => {
            if (selecting || !current?.youtubeVideoId) return

            if ([100, 101, 150].includes(data)) skip.add(current.youtubeVideoId)

            showTitle(current, target.getVideoData?.().title || "Video unavailable")
            note.textContent = ""

            status.textContent =
              data === 153
                ? "YouTube couldn’t identify this site. Open the collection using the earworm link."
                : current.onlyMoment
                  ? "This video can’t play here. Try Again."
                  : "This video can’t play here. Try another moment."
          },
        },
      })
    }, 50)
  })
}

function playAudio() {
  const id = attempt

  audio.play().catch(({ name }: Error) => {
    // Pausing or changing the source rejects with AbortError.
    if (id !== attempt || failed || name === "AbortError") return

    if (name === "NotAllowedError") status.textContent = "Press play in the player to start."
    else audioFailed()
  })
}

const audioActive = () => !selecting && !!current?.audioUrl

function audioFailed() {
  if (!audioActive() || failed) return

  failed = true

  if (audio.error?.code === MediaError.MEDIA_ERR_NETWORK) {
    status.textContent = "The connection was interrupted. Try Again."

    return
  }

  skip.add(skipKey(current!))

  status.textContent = current!.onlyMoment
    ? "This audio can’t play here. Try Again."
    : "This audio can’t play here. Try Again or another moment."
}

// Hosts without byte ranges can't seek, and a browser may still report the start as seekable.
function checkStart() {
  if (!audioActive() || !starting) return

  const { seekable, readyState, currentTime } = audio
  const ready = readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
  const start = current!.startSeconds
  let reachable = !start

  for (let i = 0; i < seekable.length; i++)
    reachable ||= seekable.start(i) <= start && start < seekable.end(i)

  if (!ready && !seekable.length) return

  starting = !ready

  // A failed jump starts near zero. The listener may have already scrubbed elsewhere.
  if (reachable && (!ready || !start || currentTime > 0.5)) return

  failed = true
  resume = starting = false
  // Unload so neither the native controls nor reopening can play the wrong section.
  audio.removeAttribute("src")
  audio.load()

  status.textContent =
    "Couldn’t jump to this moment. The audio may be shorter than expected, or its host may not support seeking. " +
    (current!.onlyMoment ? "Try Again." : "Try another moment.")
}

audio.onloadedmetadata = audio.oncanplay = checkStart
audio.onerror = audioFailed

audio.onplaying = () => {
  if (!audioActive() || panel.hidden) {
    audio.pause()

    return
  }

  checkStart()

  if (failed) return

  skip.delete(skipKey(current!))
  showTitle(current!, "Now playing")
  note.textContent = current!.note || ""
  status.textContent = ""
}

function pausePlayers() {
  audio.pause()
  player?.pauseVideo()
}

async function load(replay = false) {
  const active = root.activeElement

  next.disabled = again.disabled = true
  pausePlayers()
  resume = false
  selecting = !replay
  title.textContent = note.textContent = ""
  status.textContent = "Finding a moment…"

  try {
    if (!replay) {
      const moment = await select()

      if (!moment) {
        if (skip.size && current) {
          if (current.youtubeVideoId)
            showTitle(current, player?.getVideoData?.().title || "Video unavailable")

          status.textContent = "No other moments can play. Try Again or reload the page."
        } else status.textContent = "No moments yet. Try again later."

        return
      }

      current = moment
      step = moment.nextStep ?? step + 1
      again.hidden = false
      next.hidden = !!moment.onlyMoment
      next.textContent = "Another"
    }

    selecting = false
    const { youtubeVideoId, audioUrl, startSeconds, endSeconds } = current!

    screen.hidden = !!audioUrl
    audio.hidden = !audioUrl

    if (!audioUrl) player ??= await createPlayer()

    if (panel.hidden) {
      pending = true

      return
    }

    starting = true

    if (audioUrl) {
      const url = new URL(audioUrl, source || base)

      if (!["http:", "https:"].includes(url.protocol)) throw Error()

      url.hash = "t=" + startSeconds + (endSeconds == null ? "" : "," + endSeconds)
      failed = false
      attempt++
      audio.src = url.href
      playAudio()

      return
    }

    player!.loadVideoById({
      videoId: youtubeVideoId!,
      startSeconds,
      ...(endSeconds == null ? {} : { endSeconds }),
    })
  } catch {
    status.textContent = "Couldn't load the collection or player. Check your connection and retry."
  } finally {
    selecting = false
    next.disabled = again.disabled = false
    again.hidden = !current
    next.hidden = !!current?.onlyMoment
    next.textContent = current ? "Another" : "Retry"

    if (document.activeElement === document.body && active instanceof HTMLElement)
      (active === next && next.hidden ? again : active).focus()
  }
}

function measurePill() {
  panel.style.setProperty("--cut", `calc(100% - ${play.offsetWidth}px)`)
}

function showPanel(open: boolean) {
  const section = get("section")
  const from = open ? play : close
  const to = open ? close : play
  const animate = !standalone && !matchMedia("(prefers-reduced-motion: reduce)").matches

  const icons = animate
    ? [
        [from.querySelector("svg")!, to.querySelector("svg")!],
        [get(open ? ".play .ear" : "header .ear"), get(open ? "header .ear" : ".play .ear")],
      ]
    : []

  const starts = icons.map(([icon]) => icon.getBoundingClientRect())

  if (open) measurePill()

  panel.hidden = !open
  intro.hidden = open
  host.style.width = open ? "min(100%, 640px)" : ""

  if (!open) {
    play.focus()

    for (const animation of play.getAnimations({ subtree: true })) animation.finish()

    measurePill()
  }

  if (!animate) return

  const origin = section.getBoundingClientRect()

  const frame = (rect: DOMRect, icon: Element) => ({
    transform: `translate(${rect.x - origin.x}px,${rect.y - origin.y}px) rotate(${icon.matches("#close svg") ? -90 : 0}deg)`,
    color: getComputedStyle(icon).color,
  })

  section.querySelectorAll(".moving").forEach((el) => el.remove())

  icons.forEach(([icon, target], i) => {
    const moving = section.appendChild(icon.cloneNode(true) as Element)

    moving.classList.add("moving")

    moving.animate([frame(starts[i], icon), frame(target.getBoundingClientRect(), target)], {
      duration: 200,
      easing: "ease-out",
    }).onfinish = () => moving.remove()
  })
}

close.onclick = () => {
  resume =
    !next.disabled &&
    (current?.audioUrl ? !audio.paused : [-1, 1, 3].includes(player?.getPlayerState() ?? 0))

  pausePlayers()
  showPanel(false)
  play.setAttribute("aria-label", "Reopen earworm")
}

let opened = false

play.onclick = () => {
  showPanel(true)

  if (!standalone && panel.clientWidth < 228) {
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
  } else if (resume) {
    if (current?.audioUrl) playAudio()
    else player?.playVideo()
  }

  if (!standalone) close.focus()
  else {
    status.tabIndex = -1
    status.focus()
  }
}

again.onclick = () => load(true)
next.onclick = () => load()
