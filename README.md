# Reze 4.5.0

Cloudflare Worker stream addon for Nuvio/Stremio.

## Sources
- AnimeTosho (existing source)
- Nyaa.si (RSS)
- nekoBT (Torznab)

## Files
- `worker.js` — Worker implementation
- `wrangler.jsonc` — Wrangler configuration

## Optional nekoBT API key
The worker reads the key from the Cloudflare Worker secret named `NEKOBT_API_KEY`. Do not paste the key into `worker.js` or commit it to GitHub. If no key is configured, the worker still tries the public endpoint; nekoBT may return no results if authentication is required.

In Cloudflare Dashboard: Workers & Pages → `reze` → Settings → Variables and Secrets → Add → Secret. Set the name to `NEKOBT_API_KEY`, paste your own API key as the value, and save.

## Deploy
Connect the GitHub repository to the existing Worker `reze`, with production branch `main` and deploy command `npx wrangler deploy`. The `name` in `wrangler.jsonc` must remain `reze`.

## Notes
- Nyaa uses its RSS endpoint with anime category `1_2`.
- nekoBT uses its documented Torznab endpoint `https://nekobt.to/api/torznab` and anime category `5070`.
- Search results are deduplicated by info hash and sorted by seeders.
- Episode matching is conservative for later seasons to reduce wrong-episode results.
- JavaScript syntax was checked locally; live source availability and Nuvio playback still need deployment testing.