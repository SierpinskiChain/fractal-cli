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
  /** Default host suffix for sites. */
  hostSuffix: string;
}

export const DEFAULT_RPC_URL = "http://127.0.0.1:40406";
export const DEFAULT_GATEWAY_URL = "http://127.0.0.1:8788";
export const DEFAULT_HOST_SUFFIX = "spcapp.net";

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
    hostSuffix: flags.hostSuffix ?? env.FRACTAL_HOST_SUFFIX ?? DEFAULT_HOST_SUFFIX,
  };
}
