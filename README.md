# Reze

Reze is a stream-only addon for Nuvio/Stremio-compatible clients.

## Version

- Version: `4.4.1`
- Worker entry: `worker.js`
- Manifest: `/manifest.json`
- Stream routes: `/stream/movie/{id}.json` and `/stream/series/{id}.json`

## Deploy with Cloudflare Workers Builds

1. Push this repository to GitHub.
2. In Cloudflare Dashboard, open **Workers & Pages**.
3. Select the existing `reze` Worker (or create a Worker named `reze`).
4. Open **Settings → Builds** and connect the GitHub repository.
5. Set the production branch to `main`.
6. Use the repository root as the build directory. No build command is required; Wrangler deploys using `wrangler.jsonc`.
7. Save and trigger a deployment.

The Worker should expose:

- `https://reze.n4pxyz.workers.dev/manifest.json`
- `https://reze.n4pxyz.workers.dev/stream/...`

## Local validation

Requires Node.js and Wrangler:

```sh
node --check worker.js
npx wrangler deploy
```

## Notes

- No API keys or secrets are required by this version.
- Search results depend on upstream metadata providers and AnimeTosho availability.
- The in-memory cache is best-effort and may reset when a Worker isolate is recycled.
