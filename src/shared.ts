export type Source =
  | { youtubeVideoId: string; audioUrl?: undefined; audioKey?: undefined }
  | { audioUrl: string; audioKey: string; youtubeVideoId?: undefined }

export type Moment = Source & {
  startSeconds: number
  endSeconds?: number
  title?: string
  artist?: string
  note?: string
}

// Audio uses a short key so full URLs stay out of the Worker's request logs.
export const skipKey = (m: Source) => m.youtubeVideoId ?? m.audioKey

export interface Collection {
  name?: string
  moments: Moment[]
}

export type PickedMoment = Moment & { nextStep?: number; onlyMoment?: boolean }

export function draw(
  moments: Moment[],
  seed: number,
  step: number,
  skip = new Set<string>(),
): PickedMoment | undefined {
  const n = moments.length
  const playable = (m: Moment) => !skip.has(skipKey(m))
  const count = skip.size ? moments.filter(playable).length : n

  if (!count) return

  function shuffle(round: number) {
    let state = seed + Math.imul(round, 0x9e3779b9)
    const items = moments.slice()

    for (let i = n - 1; i > 0; i--) {
      // Mulberry32
      let x = (state += 0x6d2b79f5)

      x = Math.imul(x ^ (x >>> 15), x | 1)
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61)

      const j = ((x ^ (x >>> 14)) >>> 0) % (i + 1)

      ;[items[i], items[j]] = [items[j], items[i]]
    }

    return items
  }

  // Check the rest of this round and at most one full round.
  for (let pos = step; ;) {
    // With two playable moments, a fixed order is the only way to alternate.
    const round = count > 2 ? Math.floor(pos / n) : 0
    const items = shuffle(round)

    // shortcut: a mid-round skip can drop a moment, track played moments if this matters.
    if (round) {
      const first = items.findIndex(playable)

      if (
        items[first] ===
        shuffle(round - 1)
          .reverse()
          .find(playable)
      ) {
        const second = items.findIndex((m, i) => i > first && playable(m))

        ;[items[first], items[second]] = [items[second], items[first]]
      }
    }

    const start = pos % n

    for (let i = start; i < n; i++, pos++) {
      const moment = items[i]

      if (!playable(moment)) continue

      const pick = count === 1 ? { ...moment, onlyMoment: true } : moment

      return pos === step ? pick : { ...pick, nextStep: pos + 1 }
    }
  }
}

declare const HEAD: string

export function page(name: string | undefined, worker = false) {
  const title = (name || "earworm")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")

  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<link rel="icon" type="image/png" href="${HEAD}">
<title>${title}</title>
<style>body{margin:0;background:#faf6eb;color:#22231f;display:grid;min-height:100svh;place-items:center}
main{width:min(90%,640px);padding:32px 0}
@media(prefers-color-scheme:dark){body{background:#20211e;color:#faf6eb}}</style>
<main><script defer data-page ${worker ? 'src="embed.js"' : 'src="earworm.js" data-src="music.json"'}></script>
<noscript>Enable JavaScript to play this collection.</noscript></main></html>`
}
