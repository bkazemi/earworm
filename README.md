# <img src="./logo.svg" width="276" alt="earworm logo">

earworm lets you share your favorite parts of songs. Pick where each moment starts and ends, then embed a player on your website or share a standalone collection page. When someone presses play, they hear one of the moments you picked.

## Quick start

You need Node.js 22.19.0+ and npm. In a new directory, save this as `earworm.yaml`.

```yaml
name: My Earworms
songs:
  - youtube: "https://youtu.be/M7lc1UVf-VE?t=42"
```

Build the collection and preview it.

```sh
npx @bkazemi/earworm build
npx http-server public -a 127.0.0.1 -p 8000 -c-1
```

Open [localhost:8000](http://localhost:8000/). When it looks right, [publish it](#publish) to a static host or a Cloudflare Worker.

## Write a collection

A collection can mix YouTube videos and [audio files you host](#use-your-own-audio). Edit `earworm.yaml` in the directory where you run the CLI. For a single moment, put the timestamps directly on the song. Use `snippets` to pick several moments from the same video.

```yaml
name: My Earworms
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

- `youtube` accepts a video ID or URL. A timestamp in the URL can supply the start time for a single moment.
- Give each snippet a `start` in whole seconds like `184`, a quoted time like `"3:04"`, or with units like `3m4s` or `3 min 4 sec`. Omit `end` to play through the rest of the video.
- `name`, `title`, `artist`, and `note` are optional. Quote numeric names like `"1979"`.
- Set `duration` on a song to validate timestamps against its length.

### Use your own audio

Give a song `audio` instead of `youtube`. The other fields work the same way, but every moment needs a `start`, even if it is `0`.

```yaml
songs:
  - audio: ./recordings/rehearsal.mp3
    title: Rehearsal
    artist: The Trio
    snippets:
      - start: "0:42"
        end: "0:56"
        note: Listen for the bass
      - start: "2:10"
  - audio: https://media.example.org/demo.m4a
    start: 0
```

**Anyone who receives the URL may be able to download the full recording.** Start and end times control playback only. Publish only audio you can share, and keep private tokens out of URLs.

Use a file that browsers can play, and host it yourself. earworm publishes the URL and timestamps but never copies, uploads, or converts the file.

- `audio` accepts an `http://` or `https://` URL, or a web path relative to the published collection. Use HTTPS in production, because browsers may upgrade or block HTTP audio on HTTPS pages.
- For the static example above, put the recording at `public/recordings/rehearsal.mp3` and upload it with the generated files.
- The Worker doesn't serve audio files. Use absolute URLs with it, unless your host routes those paths to separate storage.
- The host must support byte-range requests, or moments that start partway through a file won't play.

To check byte ranges in the local preview, request the first two bytes. The response should be `206 Partial Content` with a `Content-Range` starting with `bytes 0-1/`.

```sh
curl -sS -H 'Range: bytes=0-1' http://127.0.0.1:8000/recordings/rehearsal.mp3 -o /dev/null -D -
```

If you published your collection with an earlier version of earworm, rebuild and upload the static files or redeploy the Worker before adding audio. Browsers may keep the Worker's old player for up to an hour.

## Publish

**Treat all moments and notes as public.** Static builds include the entire collection in `music.json`. The Worker returns one moment per request, so repeated requests can reveal the collection. Keep `earworm.yaml`, `.earworm/`, and credentials out of source control and off your public site.

### Static hosting

After each edit, run `npx @bkazemi/earworm build` and upload the generated files from `public/` to a dedicated directory on your host.

For a collection at `https://example.org/music/`, place this script where you want the player to appear.

```html
<script src="/music/earworm.js" data-src="/music/music.json" defer></script>
```

If you embed the player on another domain, use absolute URLs for both attributes and allow that domain to fetch `music.json` via CORS.

### Cloudflare Worker

Deploy and publish use `npx` to download a pinned version of Wrangler on first use. This creates a Worker and KV namespace named `earworm` and serves the collection at the root of the Worker's address.

```sh
npx wrangler login
npx @bkazemi/earworm deploy
npx @bkazemi/earworm publish
```

Keep `.earworm/wrangler.json` for future updates. After editing the collection, run `npx @bkazemi/earworm publish`. To update earworm itself, run `npx @bkazemi/earworm@latest deploy`.

Use the Worker URL printed by Wrangler.

```html
<script src="https://earworm.example.workers.dev/embed.js" defer></script>
```

To use your own domain on Cloudflare, add it to `.earworm/wrangler.json` and deploy again.

```json
"routes": [{ "pattern": "earworm.example.org", "custom_domain": true }]
```

To serve the collection under a path, set a slug on the first deploy. `EARWORM_SLUG=ben` names the Worker `earworm-ben` and serves the collection at `/ben/`.

### Link with a badge

Replace both instances of `https://example.org/music/` with your collection URL, including the trailing slash.

```md
[![Play earworm](https://example.org/music/badge.svg)](https://example.org/music/)
```

## Playback

Use HTTPS in production. Below 228 px wide, the button opens the collection page instead of the inline player.

**Again** replays the current moment. **Another** skips unavailable videos and audio files and disappears when only one moment is playable. A successful retry restores them to the shuffle.

The audio player's own controls let listeners continue past the end of a snippet. Audio playback is tested in Chromium and Firefox. Safari is untested and may play past the end.

## Development

From a clone of the repository, build the CLI and run it on the [example collection](example.yaml).

```sh
npm ci
npm run build
cp example.yaml earworm.yaml
node dist/cli.js build
```

Run the tests.

```sh
npx playwright install chromium firefox
npm test
```

The test suite builds and type-checks the project, runs a local Worker with KV, and exercises the player in Chromium with a simulated YouTube API. Audio playback also runs in Firefox, which needs a sound device.

To release, bump the version on `main` and push the tag. GitHub Actions tests the tagged commit and publishes it to npm.

```sh
npm version patch
git push --follow-tags
```

## License

[MIT](LICENSE). The earworm logo and badge use Nunito Bold, and the player's text uses Figtree. Both fonts are licensed under the SIL Open Font License (`dist/OFL.txt`).
