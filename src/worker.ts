import { draw, page, type Collection } from "./shared.ts"

declare const WIDGET: string, BADGE: string

interface Env {
  SLUG: string
  COLLECTION: { get(key: string, type: "json"): Promise<Collection | null> }
}

const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }
const assetHeaders = { ...headers, "Cache-Control": "public, max-age=3600" }

function reply(body: string, type = "text/plain", status = 200, responseHeaders = headers) {
  return new Response(body, {
    status,
    headers: { ...responseHeaders, "Content-Type": type + "; charset=utf-8" },
  })
}

export default {
  async fetch(request: Request, env: Env) {
    if (!["GET", "HEAD"].includes(request.method)) return reply("Read only", undefined, 405)

    const url = new URL(request.url)
    const base = env.SLUG && "/" + env.SLUG

    if (url.pathname === base) return Response.redirect(url.origin + base + "/", 302)

    switch (url.pathname) {
      case base + "/embed.js":
        return reply(WIDGET, "text/javascript", 200, assetHeaders)
      case base + "/badge.svg":
        return reply(BADGE, "image/svg+xml", 200, assetHeaders)
      case base + "/":
      case base + "/random":
        break
      default:
        return reply("Not found", undefined, 404)
    }

    try {
      const data = await env.COLLECTION.get("collection", "json")

      if (url.pathname === base + "/") return reply(page(data?.name, true), "text/html")

      if (!data?.moments.length) return reply("No moments yet", undefined, 404)

      const seed = Number(
        url.searchParams.get("seed") ?? crypto.getRandomValues(new Uint32Array(1))[0],
      )

      const step = Number(url.searchParams.get("step"))

      if (seed !== seed >>> 0 || step !== step >>> 0) return reply("Invalid draw", undefined, 400)

      const skip = new Set(url.searchParams.getAll("skip"))
      const pick = draw(data.moments, seed, step, skip)

      if (!pick) return reply("No playable moments", undefined, 404)

      return Response.json(pick, { headers })
    } catch (error) {
      console.error(error)

      return reply("Collection unavailable", undefined, 503)
    }
  },
}
