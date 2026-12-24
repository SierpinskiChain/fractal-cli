# Changelog

All notable changes to `@sierpinskichain/fractal` (the Fractal CLI) are
documented in this file.

## 0.4.0 — 2026-12-24

### Added
- `deploy --replicas N`: pin each uploaded blob to N storage holders instead of
  the K=3 default (`?replicas=N` on `PUT /blob/:hash`). `--replicas 13` puts a
  copy on every provider so any node serves the site locally; omit for the
  default. Also raises `@sierpinskichain/sdk` to `^1.21.0`.

## 0.3.6 — 2026-12-24

### Fixed
- 0.3.5's npm tarball did not include `--force` (the release subtree-split the
  committed tree, and the source edits were uncommitted at that moment).
  This release ships it for real (commit the source before `tools/release-fractal-cli.sh`).

## 0.3.5 — 2026-12-24

### Added
- `deploy --force`: re-upload every blob instead of skipping ones the gateway
  reports as present (`HEAD /blob/:hash` → 200). A storage-v2 blob whose shard
  bytes went missing (its metadata still exists, `storageStat` reports
  `complete`, but no holder has the shard) was skipped by the idempotent
  upload, so `fractal deploy` could not heal it — the site stayed `502`.
  `--force` re-PUTs the bytes, `storagePut` re-places the shards on the
  holders, and the page serves again.

## 0.3.4 — 2026-12-23

### Added
- Site host suffix follows the chain: `spcapp.dev` on the test network
  (chain id 2), `spcapp.net` otherwise (mainnet). `deploy` prints the
  chain's URL (`https://<name>.spcapp.dev` on testnet); `--suffix` /
  `FRACTAL_HOST_SUFFIX` overrides.

## 0.3.3 — 2026-12-19

### Changed
- `login` now creates a **BIP39 24-word (256-bit)** wallet — the Sierpinski
  wallet standard — by using the SDK's new default for `HdWallet.generate()`
  (`@sierpinskichain/sdk` `^1.13.0`). Existing 12-word wallets keep working;
  importing a 12/15/18/21/24-word BIP39 (or legacy 16/17-word) phrase is
  unchanged.

## 0.3.2 — 2026-12-19

### Fixed
- `deploy` no longer reports success when the node rejects the write (e.g.
  "insufficient balance for site fee"). The node answers a rejected write as
  `{accepted:false, error}`, which the CLI printed as `deployed` with an empty
  status; it now throws `sitePublish: <error>` and exits 1.

## 0.3.1 — 2026-12-19

### Changed
- Default endpoints now use the public host `https://fractal.sierpinskichain.com`
  (`--rpc .../api/rpc`, `--gateway .../api/gw`) — a Worker custom domain on the
  `fractal` Pages project. (0.3.0 used the underlying `*.pages.dev` host.)

## 0.3.0 — 2026-12-19

### Changed
- Default endpoints now point at the **testnet** public proxies
  (Cloudflare Pages Functions in `apps/fractal-proxy`; they hold the node bearer
  and gateway write token server-side, so `--token` / `--gateway-token` are
  optional). 0.3.0 used `fractal-4rv.pages.dev`; 0.3.1 uses the
  `fractal.sierpinskichain.com` custom domain.

### Fixed
- Signed writes (`sitePublish`, `siteRenew`, …) sent `caller_principal` as a
  decimal string; the node reads a string `caller_principal` as an `.sp`
  address, so every write failed with "Caller principal/signature mismatch".
  Send the `.sp` address instead (same as the SDK's `SiteClient`).

## 0.2.0 — 2026-12-19

### Added
- `fractal domain add <domain> --site <name>` now generates a challenge (or
  takes `--challenge`) and prints the DNS TXT record to publish:
  `_fractal.<domain>  TXT  fractal-verify=<hex>`.
- `fractal domain verify <domain>` — checks the TXT with the node's resolver
  and activates the domain (`siteDomainVerify`).
- `--json` for `domain add` includes the `txt` record.

## 0.1.2 — 2026-12-19

### Fixed
- `fractal version` now reads the version from the package's `package.json`
  instead of a hardcoded string (0.1.1 printed `fractal 0.1.0`).

## 0.1.1 — 2026-12-19

### Fixed
- **The CLI did nothing when run via `npx` or a global install.** `isMain()`
  compared `import.meta.url` to `process.argv[1]`, but `npm`/`npx` invoke the
  bin through a symlink (`.bin/fractal` → `dist/cli.js`), so the paths differed
  and `main()` never ran — the process exited 0 with no output. `isMain()` now
  resolves symlinks (`realpathSync`) before comparing.

## 0.1.0 — 2026-12-19

### Added
- Initial release. Deploy static sites to SierpinskiChain and serve them from
  the Fractal edge at `https://<name>.spcapp.net`.
- `fractal login` — create/reuse the local wallet (`~/.fractal/wallet`, or
  `FRACTAL_MNEMONIC` for CI); prints the derived v3 `.sp` address.
- `fractal deploy [dir] --name N` — build (if a `build` script exists) →
  manifest (`buildManifest`) → upload blobs + manifest to the blob gateway →
  `sitePublish` (fee paid in SPC). Flags: `--entry`, `--fallback`,
  `--periods 1..12`, `--no-build`, `--out DIR`, `--routes FILE`, `--clean-urls`.
- `fractal site ls | get | renew | retire`; `fractal domain add | rm`;
  `fractal wallet address | balance | send <to> <amount>`.
- `fractal.json` route config (redirects / rewrites / headers / cleanUrls /
  notFound), folded into the manifest and signed via `manifest_hash`.
- Writes are signed with the wallet's v3 hybrid (Ed25519 ‖ ML-DSA-65) key
  (`signCallerAuthPq`).
- Node-compatible bin (`dist/cli.js`, `#!/usr/bin/env node`), so
  `npx @sierpinskichain/fractal …` and a global install both work on Node 18+.
