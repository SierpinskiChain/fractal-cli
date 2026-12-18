# Changelog

All notable changes to `@sierpinskichain/fractal` (the Fractal CLI) are
documented in this file.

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
