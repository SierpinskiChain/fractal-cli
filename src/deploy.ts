/**
 * `fractal deploy` pipeline: (build) → manifest → PUT blobs → PUT manifest →
 * `sitePublish`.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import {
  buildManifest,
  manifestFromDir,
  normalizeRoutes,
  routesFromFile,
  uploadSite,
  siteHost,
  type BuiltSite,
  type Routes,
  type UploadStats,
} from "@sierpinskichain/sdk";
import type { FractalClient } from "./client.js";
import { hostSuffixForChain } from "./config.js";

export interface DeployOptions {
  /** Directory to deploy (default `.`). */
  dir: string;
  /** Site name (DNS label). */
  name: string;
  /** Entry path (default `/index.html`). */
  entry?: string;
  /** SPA fallback path, or `null` to disable. */
  fallback?: string | null;
  /** Periods to prepay (1..12, default 1). */
  periods?: number;
  /** Blob gateway base URL. */
  gatewayUrl: string;
  /** Optional write token for the gateway. */
  gatewayToken?: string;
  /** Run the build script before reading files (default true). */
  build?: boolean;
  /** Re-upload every blob instead of skipping ones the gateway reports as
   *  present (default false). Heals a storage-v2 blob whose shard bytes went
   *  missing while its metadata still exists (`HEAD /blob/:hash` → 200). */
  force?: boolean;
  /** Ask the storage network for a wider holder set than the K=3 default
   *  (`?replicas=N` on each blob PUT). e.g. 13 pins the site to every
   *  provider so any node serves it locally. Omit for the K=3 default. */
  replicas?: number;
  /** Directory produced by the build (`dist`, `out`, `build`); override with `outDir`. */
  outDir?: string;
  /** Route config (or a path to a `fractal.json` routes file). */
  routes?: Routes;
  /** Explicit routes file path (overrides auto-discovery of `fractal.json`). */
  routesFile?: string;
  /** Explicit site host suffix (default: from the chain — `spcapp.dev` on
   *  testnet, `spcapp.net` on mainnet). */
  hostSuffix?: string;
  /** Log progress lines. */
  log?: (line: string) => void;
}

export interface DeployResult {
  name: string;
  url: string;
  manifestHash: string;
  fileCount: number;
  upload: UploadStats;
  publish: { status: string; pending: boolean };
}

/** Find the built output directory for a project root, or the root itself. */
export function findOutputDir(root: string): string | null {
  for (const candidate of ["dist", "out", "build", "public"]) {
    const dir = join(root, candidate);
    if (existsSync(join(dir, "index.html"))) return dir;
  }
  return existsSync(join(root, "index.html")) ? root : null;
}

/** Run `npm run build` / `bun run build` if the project defines a build script. */
export function runBuild(root: string, log: (s: string) => void): void {
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) return;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    scripts?: Record<string, string>;
  };
  if (!pkg.scripts?.build) return;
  const runner = existsSync(join(root, "bun.lock")) || existsSync(join(root, "bun.lockb")) ? "bun" : "npm";
  log(`building with \`${runner} run build\``);
  const res = spawnSync(runner, ["run", "build"], { cwd: root, stdio: "inherit" });
  if (res.status !== 0) throw new Error(`build failed (exit ${res.status ?? "?"})`);
}

/**
 * Walk `dir`, upload the blobs + manifest to the gateway, then publish the
 * site on chain. Returns the result; the site is live once the tx is applied.
 */
export async function deploy(
  client: FractalClient,
  opts: DeployOptions,
): Promise<DeployResult> {
  const log = opts.log ?? (() => {});
  const root = resolve(opts.dir || ".");
  // Site host suffix: explicit override → the chain's suffix (spcapp.dev on
  // testnet / chain id 2, spcapp.net otherwise).
  const suffix = opts.hostSuffix ?? hostSuffixForChain(await client.chainId().catch(() => 1n));
  const doBuild = opts.build !== false;
  if (doBuild) runBuild(root, log);

  const siteDir = opts.outDir ? resolve(opts.outDir) : (findOutputDir(root) ?? root);
  log(`reading site from ${siteDir}`);

  const routes = await resolveRoutes(opts, siteDir, root);

  const site: BuiltSite = await manifestFromDir(siteDir, {
    entry: opts.entry,
    fallback: opts.fallback === undefined ? undefined : opts.fallback,
    ...(routes ? { routes } : {}),
  });

  log(`manifest ${site.manifestHash} (${Object.keys(site.manifest.files).length} files, ${site.blobs.size} unique blobs)`);

  const upload = await uploadSite(site, opts.gatewayUrl, {
    writeToken: opts.gatewayToken,
    skipExisting: !opts.force,
    ...(opts.replicas ? { replicas: opts.replicas } : {}),
    onProgress: (done, total, hash) => log(`upload ${done}/${total} ${hash.slice(0, 12)}…`),
  });
  log(`uploaded ${upload.uploaded}, skipped ${upload.skipped} (already present)`);

  const publish = await client.publishSite({
    name: opts.name,
    manifestHash: site.manifestHash,
    entry: site.manifest.entry,
    periods: opts.periods ?? 1,
  });
  log(`sitePublish: ${publish.status}${publish.pending ? " (pending — applies in the next block)" : ""}`);

  return {
    name: opts.name,
    url: siteHost(opts.name, suffix),
    manifestHash: site.manifestHash,
    fileCount: Object.keys(site.manifest.files).length,
    upload,
    publish,
  };
}

/**
 * Resolve route config: explicit `routes` object → explicit `routesFile` →
 * auto-discovered `fractal.json` in the site or project root.
 */
async function resolveRoutes(
  opts: DeployOptions,
  siteDir: string,
  root: string,
): Promise<Routes | undefined> {
  if (opts.routes) return normalizeRoutes(opts.routes);
  const explicit = opts.routesFile;
  if (explicit) return routesFromFile(resolve(explicit));
  for (const candidate of [join(siteDir, "fractal.json"), join(root, "fractal.json")]) {
    if (existsSync(candidate)) return routesFromFile(candidate);
  }
  return undefined;
}

export { buildManifest, resolveRoutes };
