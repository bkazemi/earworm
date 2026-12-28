# earworm

Share the part that stuck with you. One collection, a standalone page, an inline YouTube player and a linked SVG badge. Mystery mode shuffles individual moments. Again replays the current one. Another picks the next one and disappears when only one playable moment remains.

If YouTube reports a missing video or blocks embedded playback, **Another** skips all moments from that video until reload. **Again** retries it. A successful retry puts it back in the shuffle.

## From a checkout

Use Node 22.18+ and npm. The provisional package name is `earworm-embed`. The unrelated npm package `earworm` belongs to someone else. Run the local CLI below.

```sh
npm ci
npm run build
cp example.yaml earworm.yaml   # first time only
```

Check the installed version with `earworm --version` or `node dist/cli.js --version` from a checkout. The widget host exposes `data-earworm-version`, and the badge SVG includes the version in `<metadata>`.

Edit `earworm.yaml` in a private working directory. Keep it, credentials, and `.earworm/` off public hosts and out of source control. The CLI reads the current directory. To install elsewhere, run `npm pack` here and install the resulting tarball with npm in your private project. There you can use `./node_modules/.bin/earworm` in place of `node dist/cli.js`.

```yaml
name: My Earworms
mode: mystery
songs:
  - youtube: "https://youtu.be/M7lc1UVf-VE?t=42"
  - youtube: dQw4w9WgXcQ
    title: Never Gonna Give You Up
    artist: Rick Astley
    snippets:
      - start: "0:42"
        end: "0:56"
        note: Love this bassline
      - start: 134
```

- Use a video ID or YouTube URL. For one moment put `start`, `end` and `note` directly on the song. A URL timestamp supplies a missing single start. Explicit zero works. Give every grouped moment its own start.
- Use whole seconds or quoted times like `"3:04"`. Leave out the end to play through. Supply optional song-level `duration` for local bounds checks. The CLI does no remote metadata lookup.
- Name, title, artist and note are optional. Notes are public. Only Mystery is supported. Use `songs: []` for an intentionally empty collection.
- Validation runs before either kind of update. Unknown fields, duplicate keys, aliases and unsupported tags are rejected.

## Static

Run the build in a dedicated directory. It replaces generated files in `public/` and stops if an existing home page does not look like a previous earworm build.

**Anyone can read every moment and note in the JSON, even in Mystery mode.**

```sh
node dist/cli.js build
python3 -m http.server 8000 --directory public
```

Visit http://localhost:8000/ or copy only the generated files in `public/` to a dedicated directory on your static host. Repeat after edits. Keep the folder URL stable and allow revalidation of HTML and JSON. For a collection hosted at `/music/`, paste this where the button belongs.

```html
<script src="/music/earworm.js" data-src="/music/music.json" defer></script>
```

For a separate origin use absolute URLs for both attributes and allow the host origin to fetch the public JSON via CORS.

```md
[![Play earworm](https://example.org/music/badge.svg)](https://example.org/music/)
```

## Cloudflare Worker and KV

Authenticate locally with `npx wrangler login` or set Wrangler's account ID and API token environment variables. Choose an unused Worker name. The first deploy creates Worker and KV resources named `earworm-<slug>`. The default slug is `music`.

```sh
EARWORM_SLUG=ben node dist/cli.js deploy
node dist/cli.js publish
```

Keep the generated `.earworm/wrangler.json` locally for subsequent commands. Run only `publish` for data edits. Use `deploy` again for code updates. If set, `EARWORM_SLUG` must match the saved slug for both commands. Browsers can cache the Worker’s script and badge for an hour. KV writes can take time to propagate. Use the origin printed by Wrangler with the collection path, e.g. `https://earworm-ben.example.workers.dev/ben/`.

```html
<script src="https://earworm-ben.example.workers.dev/ben/embed.js" defer></script>
```

```md
[![Play earworm](https://earworm-ben.example.workers.dev/ben/badge.svg)](https://earworm-ben.example.workers.dev/ben/)
```

The public Worker accepts GET only. The browser keeps a random seed and draw number in memory. The Worker reconstructs the shuffle and returns one moment per request. Reloading starts a new session. Editing the collection mid-session can change the order. Repeated requests can reveal every moment. There is no public list or fallback static export.

## Playback and verification

Use HTTPS in production. Provide at least 228 px of inline width including padding, preferably more. Narrow embeds open the collection page. Keep the iframe visible and allow YouTube scripts, frames, origin referrers and playback in your host policies. Earworm contacts YouTube after a click. A browser may require a second click in the player. Test authorized, embeddable uploads and review YouTube's terms and applicable rights before launch.

Run `npx playwright install chromium` once, then `npm test`. The suite builds and type-checks the package, runs local Workers KV, serves static files, and tests pages and cross-origin embeds in Chromium with a simulated YouTube API.

Before launch, check both links and badges on desktop and a phone. Verify actual playback, controls, approximate seek points and ends on successive snippets of one video, including an open end. Collapse while playing and while paused, then reopen. Check blocked playback and try Another. Update the collection and revisit the same links.

The wordmark uses Nunito Bold. The package includes the font license in `dist/OFL.txt`.
