import { parseDocument } from "yaml"
import type { Collection, Moment } from "./shared.ts"

function fields(value: unknown, allowed: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a mapping")

  for (const key of Object.keys(value))
    if (!allowed.split(" ").includes(key)) throw Error("Unexpected field " + key)

  return value as Record<string, unknown>
}

function text(value: unknown) {
  if (value === undefined) return

  if (typeof value !== "string")
    throw Error("Expected text. Put numbers in quotes and remove blank fields.")

  return value.trim() || undefined
}

const units: [number, string][] = [
  [3600, "h hr hrs hour hours"],
  [60, "m min mins minute minutes"],
  [1, "s sec secs second seconds"],
]

// Reads 47s, 3m55s, or 3 minutes 55 seconds, largest unit first.
function withUnits(value: string) {
  const [before, ...parts] = value.toLowerCase().split(/(\d+)/)
  let total = 0
  let previous = Infinity

  if (before || !parts.length) return

  for (let i = 0; i < parts.length; i += 2) {
    const unit = parts[i + 1].trim()
    const size = units.find(([, names]) => names.split(" ").includes(unit))?.[0]

    if (!size || size >= previous) return

    total += Number(parts[i]) * size
    previous = size
  }

  return total
}

function seconds(value: unknown) {
  if (typeof value === "string")
    value = /^\d+(?::[0-5]\d){0,2}$/.test(value)
      ? value.split(":").reduce((s, part) => s * 60 + Number(part), 0)
      : withUnits(value)

  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("Missing or invalid timestamp")

  return value
}

const youtubeHosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]

function video(value: unknown) {
  const raw = text(value) || ""
  const id = /^[\w-]{11}$/

  if (id.test(raw)) return { youtubeVideoId: raw }

  const url = URL.parse(raw)

  if (!url) throw Error("Use a YouTube video ID or a full https:// link")

  const path = url.pathname.replace(/\/$/, "")
  const [, kind, last, extra] = path.split("/")
  let key: string | null = null

  if (["youtu.be", "www.youtu.be"].includes(url.hostname)) key = path.slice(1)
  else if (url.hostname === "www.youtube-nocookie.com" && kind === "embed" && extra === undefined)
    key = last
  else if (youtubeHosts.includes(url.hostname)) {
    if (path === "/watch") key = url.searchParams.get("v")
    else if (["shorts", "embed", "live"].includes(kind) && extra === undefined) key = last
  }

  if (
    !key ||
    !id.test(key) ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw Error("Invalid YouTube URL or ID")

  return {
    youtubeVideoId: key,
    time:
      url.searchParams.get("t") ??
      url.searchParams.get("start") ??
      new URLSearchParams(url.hash.slice(1)).get("t") ??
      undefined,
  }
}

function audio(value: unknown, keys: Map<string, string>) {
  const raw = text(value)

  if (!raw) throw Error("Use an audio URL or a relative web path")

  if (raw.includes("#"))
    throw Error("Remove the # fragment from the audio URL. Use start and end instead.")

  const origin = "https://earworm.invalid"
  const url = URL.parse(raw, origin)

  // Resolving catches disguised origin changes such as /\evil.example/a.mp3.
  const valid = /^https?:\/\//i.test(raw)
    ? url && !url.username && !url.password
    : url?.origin === origin && !URL.canParse(raw)

  if (!valid) throw Error("Use an http(s):// audio URL without credentials, or a relative web path")

  const audioKey = keys.get(raw) ?? "a:" + keys.size

  keys.set(raw, audioKey)

  return { audioUrl: raw, audioKey, time: undefined }
}

export function normalize(source: string): Collection {
  const doc = parseDocument(source, { stringKeys: true })
  const problem = doc.errors[0] ?? doc.warnings[0]

  if (problem) throw Error("Invalid YAML. " + problem.message)

  const data = fields(doc.toJS({ maxAliasCount: 0 }), "name mode songs")

  if (data.mode !== undefined && data.mode !== "mystery")
    throw Error("Only mystery mode is supported")

  if (!Array.isArray(data.songs)) throw Error("Expected a songs list")

  const moments: Moment[] = []
  const audioKeys = new Map<string, string>()

  for (const [i, item] of data.songs.entries()) {
    try {
      const song = fields(item, "youtube audio artist title start end note snippets duration")

      if ("youtube" in song === "audio" in song)
        throw Error("Use either youtube or audio for each song")

      const { time, ...media } =
        "audio" in song ? audio(song.audio, audioKeys) : video(song.youtube)

      const duration = song.duration === undefined ? undefined : seconds(song.duration)
      const grouped = "snippets" in song
      const snippets = grouped ? song.snippets : [song]

      if (
        !Array.isArray(snippets) ||
        !snippets.length ||
        (grouped && ["start", "end", "note"].some((k) => k in song))
      )
        throw Error("Use a nonempty snippets list or one inline moment")

      for (const row of snippets) {
        const part = grouped ? fields(row, "start end note") : song

        const startSeconds = seconds(
          "start" in part ? part.start : snippets.length === 1 ? time : undefined,
        )

        const endSeconds = part.end === undefined ? undefined : seconds(part.end)

        if (endSeconds !== undefined && endSeconds <= startSeconds)
          throw Error("End must follow start")

        if (duration !== undefined && (startSeconds >= duration || (endSeconds ?? 0) > duration))
          throw Error("Moment exceeds duration")

        moments.push({
          ...media,
          startSeconds,
          endSeconds,
          title: text(song.title),
          artist: text(song.artist),
          note: text(part.note),
        })
      }
    } catch (error) {
      throw Error("Song " + (i + 1) + " — " + (error as Error).message)
    }
  }

  return { name: text(data.name), moments }
}
