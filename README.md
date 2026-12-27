
# Reze 4.6.2

Stream-only addon for **Nuvio / Stremio**, running on Cloudflare Workers.

Reze searches torrent releases from **Nyaa.si** and **NekoBT**, then combines and formats matching results into stream entries.

## Sources

- **Nyaa.si** — searches the RSS endpoint.
- **NekoBT** — uses the JSON API at `https://nekobt.to/api/v1/`.

## Features

- Supports movie and series stream requests.
- Accepts IMDb (`tt...`), TMDB, Kitsu, and AniList IDs.
- Uses alternate titles to improve matching.
- Resolves NekoBT media IDs using external IDs, with exact-title fallback.
- Matches season and episode for series.
- Merges results and removes duplicate info hashes.
- Sorts results by seeders.
- Returns up to 15 streams.
- Displays resolution, quality, codec, subtitles, size, and seeders when detectable.
- Uses in-memory caching.

## Install

Add your deployed Worker manifest URL to Nuvio or Stremio:

`https://YOUR-WORKER-NAME.YOUR-SUBDOMAIN.workers.dev/manifest.json`

Replace the example URL with your actual Worker URL.

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /manifest.json` | Addon manifest |
| `GET /stream/movie/{id}.json` | Movie streams |
| `GET /stream/series/{id}.json` | Series streams |

## Deploy with Wrangler

1. Keep `worker.js` and `wrangler.jsonc` in the repository root.
2. Connect the repository to your Cloudflare Worker.
3. Make sure the Worker name in `wrangler.jsonc` is `reze`.
4. Deploy the `main` branch.

Deploy command:

```bash
npx wrangler deploy
```

## Configuration

The current Worker code does not require a NekoBT API key for its documented lookup and search requests.

Never put private API keys or tokens directly in `worker.js` or commit secrets to GitHub.

## Repository files

- `worker.js` — Cloudflare Worker implementation.
- `wrangler.jsonc` — Wrangler configuration.
- `README.md` — project documentation.

## Notes and limitations

- Results depend on the availability of Nyaa.si, NekoBT, AniList, Kitsu, and Cinemeta.
- Series matching is conservative. Releases without recognizable season/episode markers may be excluded.
- Resolution, codec, audio, subtitle, and release-group labels are inferred from release titles and may not always be accurate.
- A detected subtitle label does not guarantee that a subtitle file is included or that it is Indonesian.
- Playback depends on the client and its torrent support.
- Test movie and series requests after deployment.

## Version

Current Worker version: **4.6.2**
