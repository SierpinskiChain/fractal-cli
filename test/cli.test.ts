import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "../src/cli.js";
import { createWallet, loadMnemonic, principalOf, walletAddress, signCallerAuth } from "../src/wallet.js";
import { FractalClient } from "../src/client.js";
import { deploy, findOutputDir } from "../src/deploy.js";
import { resolveConfig } from "../src/config.js";

describe("built bin (symlink / npx)", () => {
  test("runs main() when invoked through a symlinked bin", () => {
    // npm/npx run the bin via `.bin/fractal` → dist/cli.js (a symlink), so
    // process.argv[1] is the link path, not the real file.
    const dir = mkdtempSync(join(tmpdir(), "fractal-bin-"));
    const built = join(import.meta.dir, "..", "dist", "cli.js");
    if (!existsSync(built)) return; // requires `bun run build` first
    const link = join(dir, "fractal");
    symlinkSync(built, link);
    const out = spawnSync(process.execPath, [link, "version"], { encoding: "utf8" });
    expect(out.status).toBe(0);
    expect(out.stdout.trim()).toMatch(/^fractal \d+\.\d+\.\d+/);
  });
});

describe("parseArgs", () => {
  test("positional + string flags", () => {
    const p = parseArgs(["deploy", "dist", "--name", "myapp", "--periods", "3"]);
    expect(p.positional).toEqual(["deploy", "dist"]);
    expect(p.flags.name).toBe("myapp");
    expect(p.flags.periods).toBe("3");
  });

  test("--flag=value and boolean flags", () => {
    const p = parseArgs(["deploy", "--name=myapp", "--no-build", "--json"]);
    expect(p.flags.name).toBe("myapp");
    expect(p.flags["no-build"]).toBe(true);
    expect(p.flags.json).toBe(true);
  });
});

describe("wallet", () => {
  test("createWallet persists a 0600 mnemonic file and reloads it", () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const file = join(dir, "wallet");
    const { wallet, mnemonic } = createWallet(file);
    expect(walletAddress(wallet)).toMatch(/^[1-9A-HJ-NP-Za-km-z]{44}\.sp$/);
    expect(loadMnemonic(file)).toBe(mnemonic);
    expect(readFileSync(file, "utf8").trim()).toBe(mnemonic);
  });

  test("signCallerAuth produces a v3 hybrid envelope for a v3 wallet", () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dir, "wallet"));
    const fields = signCallerAuth(wallet, "sitePublish", { chainId: 1n, timestampMs: 1_700_000_000_000, nonce: 5 });
    expect(fields.caller_alg).toBe(4); // hybrid Ed25519 ‖ ML-DSA-65
    expect(fields.caller_sig_version).toBe(3);
    expect(fields.caller_nonce).toBe(5);
    expect(fields.caller_pubkey.length).toBeGreaterThan(64);
  });

  test("principalOf matches the derived u64 principal", () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dir, "wallet"));
    const p = principalOf(walletAddress(wallet));
    expect(p >= 0n && p < 1n << 64n).toBe(true);
  });
});

/** Minimal JSON-RPC stub: records calls and answers chainId/sitePublish/siteGet. */
function makeRpcStub() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method: string; params: Record<string, unknown>; id: number };
    calls.push({ method: body.method, params: body.params });
    let result: unknown = {};
    if (body.method === "chainId") result = { chain_id: 1 };
    else if (body.method === "sitePublish") result = { status: "ok", pending: true };
    else if (body.method === "siteGet") result = { site_id: "42", address: "A.sp", name: "myapp", manifest_hash: "ab", entry: "/index.html", created_at: "1", updated_at: "2", expires_at: "3", status: 0 };
    else if (body.method === "siteList") result = { total: 0, sites: [] };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("FractalClient", () => {
  test("publishSite attaches signed caller fields and caller_principal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dir, "wallet"));
    const config = resolveConfig({ rpc: "http://node.test", gateway: "http://gw.test" }, {});
    const client = new FractalClient(config, wallet);
    const { calls, fetchImpl } = makeRpcStub();
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      const res = await client.publishSite({ name: "myapp", manifestHash: "ab".repeat(32), periods: 2 });
      expect(res).toEqual({ status: "ok", pending: true });
      // chainId is queried once and cached across writes.
      await client.publishSite({ name: "other", manifestHash: "cd".repeat(32) });
    } finally {
      globalThis.fetch = realFetch;
    }
    const publishes = calls.filter((c) => c.method === "sitePublish");
    const publish = publishes[0]!;
    expect(publish.params.name).toBe("myapp");
    expect(publish.params.periods).toBe(2);
    expect(publish.params.entry).toBe("/index.html");
    expect(publish.params.address).toBe(walletAddress(wallet));
    expect(publish.params.caller_principal).toBe(walletAddress(wallet));
    expect(publish.params.caller_alg).toBe(4);
    expect(publish.params.caller_sig_version).toBe(3);
    expect(calls.filter((c) => c.method === "chainId").length).toBe(1);
  });

  test("publishSite throws when the node rejects the write (accepted:false)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dir, "wallet"));
    const config = resolveConfig({ rpc: "http://node.test", gateway: "http://gw.test" }, {});
    const client = new FractalClient(config, wallet);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method: string; id: number };
      const result = body.method === "chainId" ? { chain_id: 1 } : { accepted: false, error: "insufficient balance for site fee" };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      await expect(client.publishSite({ name: "myapp", manifestHash: "ab".repeat(32) })).rejects.toThrow(
        /sitePublish: insufficient balance for site fee/,
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("deploy", () => {
  test("uploads blobs + manifest to the gateway then sitePublish", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-site-"));
    const site = join(dir, "dist");
    mkdirSync(join(site, "assets"), { recursive: true });
    writeFileSync(join(site, "index.html"), "<html></html>");
    writeFileSync(join(site, "assets", "app.js"), "console.log(1)");

    const dirHome = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dirHome, "wallet"));
    const config = resolveConfig({ rpc: "http://node.test", gateway: "http://gw.test" }, {});
    const client = new FractalClient(config, wallet);
    const { calls, fetchImpl } = makeRpcStub();
    const gwBlobs = new Map<string, Uint8Array>();
    const gatewayFetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const m = url.match(/\/(blob|manifest)\/([0-9a-f]+)$/);
      if (!m) return new Response("no", { status: 404 });
      const hash = m[2]!;
      if (method === "HEAD") return new Response(null, { status: gwBlobs.has(hash) ? 200 : 404 });
      if (method === "PUT") {
        gwBlobs.set(hash, new Uint8Array(init?.body as ArrayBuffer));
        return Response.json({ hash, len: 1 }, { status: 201 });
      }
      return new Response("no", { status: 404 });
    }) as unknown as typeof fetch;

    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://gw.test")) return gatewayFetch(url, init);
      return fetchImpl(url, init);
    }) as typeof fetch;
    try {
      const result = await deploy(client, {
        dir,
        name: "myapp",
        gatewayUrl: "http://gw.test",
        build: false,
        periods: 1,
      });
      expect(result.fileCount).toBe(2);
      expect(result.upload.uploaded).toBe(3); // index + app.js + manifest
      expect(result.publish.status).toBe("ok");
      expect(result.url).toBe("https://myapp.spcapp.net");
      // manifest blob is in the gateway and its hash matches the publish call
      expect(gwBlobs.has(result.manifestHash)).toBe(true);
      const publish = calls.find((c) => c.method === "sitePublish")!;
      expect(publish.params.manifest_hash).toBe(result.manifestHash);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("force re-uploads blobs the gateway already reports (heals a missing-shard blob)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-site-"));
    const site = join(dir, "dist");
    mkdirSync(site, { recursive: true });
    writeFileSync(join(site, "index.html"), "<html></html>");

    const dirHome = mkdtempSync(join(tmpdir(), "fractal-home-"));
    const { wallet } = createWallet(join(dirHome, "wallet"));
    const config = resolveConfig({ rpc: "http://node.test", gateway: "http://gw.test" }, {});
    const client = new FractalClient(config, wallet);
    const { fetchImpl } = makeRpcStub();
    const puts: string[] = [];
    // Every blob already "exists" (HEAD → 200), like a storage-v2 object whose
    // metadata survived but whose shard bytes went missing.
    const gatewayFetch = (async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const m = url.match(/\/(blob|manifest)\/([0-9a-f]+)$/);
      if (!m) return new Response("no", { status: 404 });
      if (method === "HEAD") return new Response(null, { status: 200 });
      if (method === "PUT") {
        puts.push(m[2]!);
        return Response.json({ hash: m[2]!, len: 1 }, { status: 201 });
      }
      return new Response("no", { status: 404 });
    }) as unknown as typeof fetch;

    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://gw.test")) return gatewayFetch(url, init);
      return fetchImpl(url, init);
    }) as typeof fetch;
    try {
      // Without --force: every blob is skipped (HEAD says present).
      const skipped = await deploy(client, { dir, name: "myapp", gatewayUrl: "http://gw.test", build: false, periods: 1 });
      expect(skipped.upload.uploaded).toBe(0);
      expect(skipped.upload.skipped).toBe(2); // index + manifest
      expect(puts).toEqual([]);
      // With --force: every blob is PUT again.
      const forced = await deploy(client, { dir, name: "myapp", gatewayUrl: "http://gw.test", build: false, periods: 1, force: true });
      expect(forced.upload.uploaded).toBe(2);
      expect(forced.upload.skipped).toBe(0);
      expect(puts.length).toBe(2);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("findOutputDir prefers dist/out/build/public with index.html", () => {
    const dir = mkdtempSync(join(tmpdir(), "fractal-find-"));
    expect(findOutputDir(dir)).toBeNull();
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "index.html"), "<html></html>");
    expect(findOutputDir(dir)).toBe(join(dir, "dist"));
  });
});
