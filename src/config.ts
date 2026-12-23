/**
 * Fractal CLI configuration: paths, endpoints and env resolution.
 */
import { homedir } from "node:os";
import { join } from "node:path";

export interface CliConfig {
  /** Config directory (`~/.fractal` by default, or `FRACTAL_HOME`). */
  home: string;
  /** Wallet/mnemonic file path. */
  walletFile: string;
  /** Node JSON-RPC URL. */
  rpcUrl: string;
  /** Optional bearer token for the node. */
  rpcToken?: string;
  /** Blob gateway base URL. */
  gatewayUrl: string;
  /** Optional write token for the gateway (`PUT /blob/:hash`). */
  gatewayToken?: string;
  /** Optional host-suffix override (flag/env). When unset the deploy uses the
   *  chain's suffix: `spcapp.dev` on testnet (chain id 2), `spcapp.net` else. */
  hostSuffix?: string;
}

// Testnet defaults — overridable with `--rpc` / `--gateway` (or FRACTAL_RPC /
// FRACTAL_GATEWAY). `fractal.sierpinskichain.com` is a Worker custom domain
// on top of the Cloudflare Pages project `fractal` (apps/fractal-proxy): its
// Functions hold the node bearer / gateway write token server-side.
export const DEFAULT_RPC_URL = "https://fractal.sierpinskichain.com/api/rpc";
export const DEFAULT_GATEWAY_URL = "https://fractal.sierpinskichain.com/api/gw";
export const DEFAULT_HOST_SUFFIX = "spcapp.net";
export const TESTNET_HOST_SUFFIX = "spcapp.dev";

/** The site host suffix for a chain id — mirrors the node (`SiteEngine.hostSuffixForChain`) and the SDK. */
export function hostSuffixForChain(chainId: number | bigint): string {
  return Number(chainId) === 2 ? TESTNET_HOST_SUFFIX : DEFAULT_HOST_SUFFIX;
}

export interface CliFlags {
  rpc?: string;
  token?: string;
  gateway?: string;
  gatewayToken?: string;
  home?: string;
  mnemonic?: string;
  hostSuffix?: string;
}

/** Resolve the CLI config from flags, then env, then defaults. */
export function resolveConfig(flags: CliFlags = {}, env: Record<string, string | undefined> = process.env): CliConfig {
  const home = flags.home ?? env.FRACTAL_HOME ?? join(homedir(), ".fractal");
  const rpcUrl = flags.rpc ?? env.FRACTAL_RPC ?? env.RPC_URL ?? DEFAULT_RPC_URL;
  const rpcToken = flags.token ?? env.FRACTAL_RPC_TOKEN ?? env.RPC_TOKEN;
  const gatewayUrl = flags.gateway ?? env.FRACTAL_GATEWAY ?? env.GATEWAY_URL ?? DEFAULT_GATEWAY_URL;
  const gatewayToken = flags.gatewayToken ?? env.FRACTAL_GATEWAY_TOKEN ?? env.GATEWAY_WRITE_TOKEN;
  return {
    home,
    walletFile: join(home, "wallet"),
    rpcUrl,
    ...(rpcToken ? { rpcToken } : {}),
    gatewayUrl,
    ...(gatewayToken ? { gatewayToken } : {}),
    hostSuffix: flags.hostSuffix ?? env.FRACTAL_HOST_SUFFIX,
  };
}
