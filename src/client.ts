/**
 * Fractal CLI RPC client: thin wrapper over the SDK's `SierpinskiClient` and
 * `SiteClient` that attaches the signed caller-auth fields to write RPCs.
 */
import {
  SierpinskiClient,
  SiteClient,
  type HdWallet,
  type SitePublishResult,
  type SiteRecord,
} from "@sierpinskichain/sdk";
import type { CliConfig } from "./config.js";
import { signCallerAuth, walletAddress } from "./wallet.js";

export interface SiteRef {
  name: string;
  manifestHash: string;
  entry?: string;
  periods?: number;
}

/** Fractal CLI client bound to a config + wallet. */
export class FractalClient {
  readonly sdk: SierpinskiClient;
  readonly sites: SiteClient;
  readonly #wallet: HdWallet;
  #chainId: bigint | null = null;

  constructor(config: CliConfig, wallet: HdWallet) {
    this.#wallet = wallet;
    this.sdk = new SierpinskiClient({
      nodeUrl: config.rpcUrl,
      ...(config.rpcToken ? { authToken: config.rpcToken } : {}),
    });
    this.sites = new SiteClient(this.sdk, { address: walletAddress(wallet) });
  }

  get address(): string {
    return walletAddress(this.#wallet);
  }

  /** Numeric chain id (cached). */
  async chainId(): Promise<bigint> {
    if (this.#chainId !== null) return this.#chainId;
    const raw = await this.sdk.rpc<{ chain_id?: number | string }>("chainId", { caller_principal: 0 });
    const n = Number(raw?.chain_id ?? 0);
    this.#chainId = BigInt(Number.isFinite(n) ? n : 0);
    return this.#chainId;
  }

  /**
   * Signed write: signs caller auth for `method` and merges it into the params.
   * The node's `verifySignedCallerAuth` checks the envelope against the caller
   * principal bound by the `address` actor field.
   */
  async #signedWrite<T>(method: string, params: Record<string, unknown>, address?: string): Promise<T> {
    const addr = address ?? this.address;
    const chainId = await this.chainId();
    const fields = signCallerAuth(this.#wallet, method, { chainId });
    const raw = await this.sdk.rpc<T>(method, {
      ...params,
      address: addr,
      // The node resolves a string `caller_principal` as an `.sp` address
      // (`hashAddressToU64`); a decimal string would be hashed as if it were
      // an address and fail the caller check. The SDK's SiteClient sends the
      // same address string.
      caller_principal: addr,
      ...fields,
    });
    // A rejected write comes back as a normal result: {accepted:false, error}.
    // Surface it instead of reporting a successful deploy with no status.
    if (raw && typeof raw === "object" && (raw as { accepted?: unknown }).accepted === false) {
      const err = (raw as { error?: unknown }).error;
      throw new Error(`${method}: ${typeof err === "string" && err.length > 0 ? err : "rejected"}`);
    }
    return raw;
  }

  async publishSite(ref: SiteRef): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("sitePublish", {
      name: ref.name,
      manifest_hash: ref.manifestHash,
      entry: ref.entry ?? "/index.html",
      periods: ref.periods ?? 1,
    });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  async renewSite(siteId: string, periods: number): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("siteRenew", {
      site_id: siteId,
      periods,
    });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  async addDomain(
    siteId: string,
    domain: string,
    periods: number,
    challenge?: string,
  ): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("siteDomainAdd", {
      site_id: siteId,
      domain,
      periods,
      ...(challenge ? { challenge } : {}),
    });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  async verifyDomain(domain: string): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("siteDomainVerify", { domain });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  async removeDomain(domain: string): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("siteDomainDel", { domain });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  async retireSite(siteId: string): Promise<SitePublishResult> {
    const raw = await this.#signedWrite<Record<string, unknown>>("siteRetire", { site_id: siteId });
    return { status: String(raw.status ?? ""), pending: raw.pending === true };
  }

  getSite(ref: { name: string } | { siteId: string } | { address: string }): Promise<SiteRecord> {
    return this.sites.get(ref);
  }

  listSites(): Promise<{ total: number; sites: SiteRecord[] }> {
    return this.sites.list({ address: this.address });
  }

  balance(): Promise<bigint> {
    return this.sdk.getBalance(this.address);
  }

  async send(to: string, amount: bigint) {
    const chainId = await this.chainId();
    const tx = this.#wallet.sign(0, to, amount, { version: 2, chainId });
    return this.sdk.sendTransaction(tx);
  }
}
