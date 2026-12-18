# Fractal CLI (`@sierpinskichain/fractal`)

Deploy static sites to SierpinskiChain and serve them from the Fractal edge
(`https://<name>.spcapp.net`). User guide: `docs/site-hosting.md` · spec:
`docs/fractal.md`.

## Run

```sh
npx @sierpinskichain/fractal login
npx @sierpinskichain/fractal deploy dist --name myapp
npx @sierpinskichain/fractal site ls
```

Or install globally: `npm i -g @sierpinskichain/fractal` → `fractal …`.

Node 18+ is required. Locally in this repo: `cd apps/fractal && bun run src/cli.ts …`.

## Commands

| Command | Notes |
|---|---|
| `fractal login` | create `~/.fractal/wallet` (prints the mnemonic once) or show the existing address |
| `fractal deploy [dir] --name N` | build (if a `build` script exists) → manifest → upload blobs + manifest to the gateway → `sitePublish`. Flags: `--entry`, `--fallback`, `--periods 1..12`, `--no-build`, `--out DIR`, `--routes FILE`, `--clean-urls` |
| `fractal site ls` | list your sites (status, expiry, derived `.sp` address) |
| `fractal site get <name\|address>` | show a site record |
| `fractal site renew <name> [--periods N]` | extend the hosting period |
| `fractal site retire <name>` | park/retire a site |
| `fractal domain add <domain> --site <name> [--periods N] [--challenge HEX]` | attach a custom domain |
| `fractal domain rm <domain>` | detach a custom domain |
| `fractal wallet address\|balance\|send <to> <amount>` | wallet helpers |

Global flags: `--rpc URL`, `--token T`, `--gateway URL`, `--gateway-token T`,
`--home DIR`, `--suffix HOST`, `--json` (see `docs/site-hosting.md` §7 for the
matching env vars).

## Routes

Put a `fractal.json` in the site (or project) root, or pass `--routes FILE`:

```json
{
  "redirects": { "/old": "/new", "/blog/*": { "to": "/docs/*", "status": 302 } },
  "rewrites": { "/pricing": "/about.html" },
  "headers": { "/assets/*": { "x-owner": "myapp" } },
  "cleanUrls": true,
  "notFound": "/404.html"
}
```

The CLI folds it into the manifest (`routes`), which is content-addressed via
`manifest_hash` — so routing is signed on chain with the site.

## Develop

```sh
bun test            # unit tests (parseArgs, wallet, client signing, deploy)
bun run typecheck   # tsc --noEmit
bun run build       # compile src → dist (Node-compatible, bin = dist/cli.js)
node dist/cli.js help
```

The package is published with the compiled `dist/` and a `#!/usr/bin/env node`
bin, so `npx` / a global install work with plain Node. Locally, `dist/` is
gitignored; the bin points at `dist/cli.js` and `src/` is what you run with bun.
