#!/usr/bin/env node
/**
 * fractal — SierpinskiChain static-site hosting CLI.
 *
 * Usage:
 *   fractal login                      create (or show) the local wallet
 *   fractal deploy [dir] [--name N]    build → manifest → blobs → sitePublish
 *   fractal site ls                    list your sites (+ expiry)
 *   fractal site get <name|address>
 *   fractal site renew <name> [--periods N]
 *   fractal site retire <name>
 *   fractal domain add <domain> --site <name> [--periods N]
 *   fractal domain rm <domain>
 *   fractal wallet address|balance|send <to> <amount>
 *
 * Global flags: --rpc URL, --token T, --gateway URL, --gateway-token T,
 *               --home DIR, --json, --suffix HOST_SUFFIX
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveConfig, type CliFlags } from "./config.js";
import { FractalClient } from "./client.js";
import { deploy } from "./deploy.js";
import {
  createWallet,
  loadMnemonic,
  walletAddress,
  walletFromMnemonic,
} from "./wallet.js";
import { domainTxtRecord, type SiteRecord } from "@sierpinskichain/sdk";

interface Parsed {
  positional: string[];
  flags: Record<string, string | boolean>;
}

const BOOLEAN_FLAGS = new Set(["json", "no-build", "build", "help", "version", "clean-urls", "force"]);

function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
      if (eq >= 0) {
        flags[name] = arg.slice(eq + 1);
      } else if (BOOLEAN_FLAGS.has(name)) {
        flags[name] = true;
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[name] = next;
          i++;
        } else {
          flags[name] = true;
        }
      }
    } else if (arg.startsWith("-") && arg.length === 2) {
      // short aliases: -h, -j
      if (arg === "-h") flags.help = true;
      else if (arg === "-j") flags.json = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function str(f: Parsed, name: string): string | undefined {
  const v = f.flags[name];
  return typeof v === "string" ? v : undefined;
}

function num(f: Parsed, name: string, fallback: number): number {
  const v = str(f, name);
  if (v === undefined) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function flagList(f: Parsed): CliFlags {
  return {
    rpc: str(f, "rpc"),
    token: str(f, "token"),
    gateway: str(f, "gateway"),
    gatewayToken: str(f, "gateway-token"),
    home: str(f, "home"),
    hostSuffix: str(f, "suffix"),
  };
}

function printSite(s: SiteRecord, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(s, null, 2));
    return;
  }
  const status = s.status === 0 ? "active" : s.status === 1 ? "parked" : "retired";
  const expires = Number(s.expires_at) > 0 ? new Date(Number(s.expires_at) * 1000).toISOString().slice(0, 10) : "-";
  console.log(`${s.name}\t${status}\texpires ${expires}\t${s.address}\tmanifest ${s.manifest_hash.slice(0, 12)}…`);
}

const HELP = `fractal — deploy static sites to SierpinskiChain

Commands:
  login                                create the local wallet (prints the address)
  deploy [dir] [--name N]              build → manifest → blobs → sitePublish
        [--entry /index.html] [--fallback /index.html|null] [--periods N]
        [--no-build] [--out DIR] [--routes FILE] [--force] [--replicas N]
        (--force: re-upload every blob instead of skipping present ones — heals a
        blob whose storage-v2 shards went missing. --replicas N: pin each blob
        to N holders instead of the K=3 default, e.g. --replicas 13 so every
        node serves the site locally)
  site ls                              list your sites
  site get <name|address>              show a site record
  site renew <name> [--periods N]      extend the hosting period (1..12)
  site retire <name>                   retire a site
  domain add <domain> --site <name> [--periods N] [--challenge HEX]
        (prints the DNS TXT record to publish: _fractal.<domain> TXT fractal-verify=<hex>)
  domain verify <domain>               check the TXT challenge and activate the domain
  domain rm <domain>
  wallet address | balance | send <to> <amount>

Flags:
  --rpc URL            node JSON-RPC URL (env FRACTAL_RPC / RPC_URL)
  --token T            node bearer token (env FRACTAL_RPC_TOKEN / RPC_TOKEN)
  --gateway URL        blob gateway URL (env FRACTAL_GATEWAY / GATEWAY_URL)
  --gateway-token T    gateway write token (env FRACTAL_GATEWAY_TOKEN)
  --home DIR           config directory (default ~/.fractal)
  --suffix HOST        site host suffix (default spcapp.net)
  --json               machine-readable output
`;

/**
 * The CLI version, read from the package's `package.json` (the entry lives in
 * `src/` in dev and `dist/` when published — one level below the manifest).
 */
function readCliVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const candidate of [join(here, "..", "package.json"), join(here, "..", "..", "package.json")]) {
      if (!existsSync(candidate)) continue;
      const v = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string; version?: string };
      if (v.name === "@sierpinskichain/fractal" && v.version) return v.version;
    }
  } catch {
    // fall through
  }
  return "0.0.0";
}

const CLI_VERSION = readCliVersion();

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  const [cmd, sub, ...rest] = parsed.positional;
  const json = parsed.flags.json === true;

  if (!cmd || cmd === "help" || parsed.flags.help === true) {
    console.log(HELP);
    return 0;
  }
  if (cmd === "version") {
    console.log(`fractal ${CLI_VERSION}`);
    return 0;
  }

  const config = resolveConfig(flagList(parsed));

  // `login` doesn't need an existing wallet.
  if (cmd === "login") {
    const existing = loadMnemonic(config.walletFile);
    if (existing) {
      const wallet = walletFromMnemonic(existing);
      const addr = walletAddress(wallet);
      if (json) console.log(JSON.stringify({ address: addr, walletFile: config.walletFile }));
      else console.log(`wallet: ${addr}\nfile:   ${config.walletFile}`);
      return 0;
    }
    const { wallet, mnemonic } = createWallet(config.walletFile);
    const addr = walletAddress(wallet);
    if (json) console.log(JSON.stringify({ address: addr, walletFile: config.walletFile, mnemonic }));
    else {
      console.log(`created wallet: ${addr}`);
      console.log(`mnemonic (back it up, never share):\n  ${mnemonic}`);
      console.log(`saved to ${config.walletFile}`);
    }
    return 0;
  }

  // Every other command needs a wallet.
  const mnemonic = loadMnemonic(config.walletFile);
  if (!mnemonic) {
    console.error("no wallet found — run `fractal login` first (or set FRACTAL_MNEMONIC)");
    return 2;
  }
  const wallet = walletFromMnemonic(mnemonic);
  const client = new FractalClient(config, wallet);
  const log = json ? () => {} : (line: string) => console.error(line);

  switch (cmd) {
    case "deploy": {
      const dir = sub && !sub.startsWith("-") ? sub : ".";
      const name = str(parsed, "name");
      if (!name) {
        console.error("deploy: --name is required (e.g. --name myapp)");
        return 2;
      }
      const fallbackFlag = parsed.flags["fallback"];
      const fallback = typeof fallbackFlag === "string" ? (fallbackFlag === "null" ? null : fallbackFlag) : undefined;
      const result = await deploy(client, {
        dir,
        name,
        entry: str(parsed, "entry"),
        fallback,
        periods: num(parsed, "periods", 1),
        gatewayUrl: config.gatewayUrl,
        gatewayToken: config.gatewayToken,
        build: parsed.flags["no-build"] !== true,
        force: parsed.flags["force"] === true,
        ...(str(parsed, "replicas") ? { replicas: Number(str(parsed, "replicas")) } : {}),
        outDir: str(parsed, "out"),
        routesFile: str(parsed, "routes"),
        routes: parsed.flags["clean-urls"] === true ? { cleanUrls: true } : undefined,
        ...(config.hostSuffix ? { hostSuffix: config.hostSuffix } : {}),
        log,
      });
      if (json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(`deployed ${result.name} → ${result.url}`);
        console.log(`manifest ${result.manifestHash} (${result.fileCount} files)`);
        console.log(`status: ${result.publish.status}${result.publish.pending ? " (pending)" : ""}`);
      }
      return 0;
    }

    case "site": {
      switch (sub) {
        case "ls":
        case "list": {
          const { sites, total } = await client.listSites();
          if (json) {
            console.log(JSON.stringify({ total, sites }, null, 2));
          } else if (sites.length === 0) {
            console.log("no sites yet — deploy one with `fractal deploy <dir> --name <name>`");
          } else {
            for (const s of sites) printSite(s, false);
          }
          return 0;
        }
        case "get": {
          const ref = rest[0];
          if (!ref) {
            console.error("site get: a site name or address is required");
            return 2;
          }
          const record = await client.getSite(ref.endsWith(".sp") ? { address: ref } : { name: ref });
          printSite(record, json);
          return 0;
        }
        case "renew": {
          const ref = rest[0];
          if (!ref) {
            console.error("site renew: a site name is required");
            return 2;
          }
          const record = await client.getSite({ name: ref });
          const res = await client.renewSite(record.site_id, num(parsed, "periods", 1));
          if (json) console.log(JSON.stringify(res));
          else console.log(`renew ${ref}: ${res.status}${res.pending ? " (pending)" : ""}`);
          return 0;
        }
        case "retire": {
          const ref = rest[0];
          if (!ref) {
            console.error("site retire: a site name is required");
            return 2;
          }
          const record = await client.getSite({ name: ref });
          const res = await client.retireSite(record.site_id);
          if (json) console.log(JSON.stringify(res));
          else console.log(`retire ${ref}: ${res.status}${res.pending ? " (pending)" : ""}`);
          return 0;
        }
        default:
          console.error(`unknown site subcommand: ${sub ?? "(none)"}`);
          return 2;
      }
    }

    case "domain": {
      switch (sub) {
        case "add": {
          const domain = rest[0];
          const siteName = str(parsed, "site");
          if (!domain || !siteName) {
            console.error("domain add: <domain> and --site <name> are required");
            return 2;
          }
          const record = await client.getSite({ name: siteName });
          // A challenge proves domain control via a DNS TXT record the owner publishes.
          const challenge = (str(parsed, "challenge") ?? randomBytes(16).toString("hex")).toLowerCase();
          const res = await client.addDomain(record.site_id, domain, num(parsed, "periods", 1), challenge);
          const txt = domainTxtRecord(domain, challenge);
          if (json) console.log(JSON.stringify({ ...res, domain, txt }));
          else {
            console.log(`add ${domain} → ${siteName}: ${res.status}${res.pending ? " (pending)" : ""}`);
            console.log("");
            console.log("Publish this DNS TXT record to prove domain control, then run:");
            console.log(`  fractal domain verify ${domain}`);
            console.log("");
            console.log(`  ${txt.name}  ${txt.type}  ${txt.value}`);
          }
          return 0;
        }
        case "verify": {
          const domain = rest[0];
          if (!domain) {
            console.error("domain verify: a domain is required");
            return 2;
          }
          const res = await client.verifyDomain(domain);
          if (json) console.log(JSON.stringify(res));
          else console.log(`verify ${domain}: ${res.status}${res.pending ? " (pending — active after the next block)" : ""}`);
          return 0;
        }
        case "rm":
        case "remove": {
          const domain = rest[0];
          if (!domain) {
            console.error("domain rm: a domain is required");
            return 2;
          }
          const res = await client.removeDomain(domain);
          if (json) console.log(JSON.stringify(res));
          else console.log(`remove ${domain}: ${res.status}${res.pending ? " (pending)" : ""}`);
          return 0;
        }
        default:
          console.error(`unknown domain subcommand: ${sub ?? "(none)"}`);
          return 2;
      }
    }

    case "wallet": {
      switch (sub) {
        case "address":
        case undefined: {
          if (json) console.log(JSON.stringify({ address: client.address }));
          else console.log(client.address);
          return 0;
        }
        case "balance": {
          const bal = await client.balance();
          if (json) console.log(JSON.stringify({ address: client.address, balance: bal.toString() }));
          else console.log(`${bal.toString()} micro-SPC`);
          return 0;
        }
        case "send": {
          const to = rest[0];
          const amountStr = rest[1];
          if (!to || !amountStr) {
            console.error("wallet send: <to> <amount> are required");
            return 2;
          }
          const amount = BigInt(amountStr);
          const res = await client.send(to, amount);
          if (json) console.log(JSON.stringify(res));
          else console.log(`sent ${amount} to ${to}: ${JSON.stringify(res)}`);
          return 0;
        }
        default:
          console.error(`unknown wallet subcommand: ${sub ?? "(none)"}`);
          return 2;
      }
    }

    default:
      console.error(`unknown command: ${cmd}\n`);
      console.error(HELP);
      return 2;
  }
}

/**
 * True when this module is the entry point. `npx` and `npm i -g` invoke the
 * bin through a symlink (`.bin/fractal` → `dist/cli.js`), so `process.argv[1]`
 * is the link path, not the real file — resolve symlinks before comparing.
 */
function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    try {
      return import.meta.url === pathToFileURL(entry).href;
    } catch {
      return false;
    }
  }
}

if (isMain() || process.env.FRACTAL_FORCE_MAIN === "1") {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
}

export { main, parseArgs };
