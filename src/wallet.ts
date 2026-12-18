/**
 * Local wallet for the Fractal CLI.
 *
 * The mnemonic is stored in a `0600` file (`~/.fractal/wallet`), or supplied
 * via `FRACTAL_MNEMONIC` for CI. Writes are signed with the account's v3
 * hybrid (Ed25519 ‖ ML-DSA-65) key, producing the `caller_*` fields the node
 * verifies in `verifySignedCallerAuth`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  HdWallet,
  addressToPrincipal,
  signCallerAuth as sdkSignCallerAuth,
  signCallerAuthPq,
  type HdKey,
} from "@sierpinskichain/sdk";

export interface SignedCallerFields {
  caller_pubkey: string;
  caller_signature: string;
  caller_alg: number;
  caller_sig_version: number;
  caller_ts_ms: number;
  caller_nonce: number;
}

/** Load the mnemonic from the wallet file or `FRACTAL_MNEMONIC`. */
export function loadMnemonic(walletFile: string): string | null {
  if (process.env.FRACTAL_MNEMONIC) return process.env.FRACTAL_MNEMONIC.trim();
  if (!existsSync(walletFile)) return null;
  const content = readFileSync(walletFile, "utf8").trim();
  return content.length > 0 ? content : null;
}

export function walletFromMnemonic(mnemonic: string): HdWallet {
  const wallet = HdWallet.fromMnemonic(mnemonic.split(/\s+/));
  if (!wallet) throw new Error("invalid mnemonic phrase");
  return wallet;
}

/** Create and persist a new wallet. Returns the wallet and its mnemonic. */
export function createWallet(walletFile: string): { wallet: HdWallet; mnemonic: string } {
  const wallet = HdWallet.generate(3);
  const mnemonic = wallet.checkedMnemonic;
  mkdirSync(dirname(walletFile), { recursive: true });
  writeFileSync(walletFile, mnemonic + "\n", { mode: 0o600 });
  return { wallet, mnemonic };
}

/** The account's `.sp` address (account 0). */
export function walletAddress(wallet: HdWallet): string {
  return wallet.address(0);
}

/** The u64 principal the node derives from an address (for signing preimages). */
export function principalOf(address: string): bigint {
  return addressToPrincipal(address);
}

export interface SignCallerOpts {
  chainId: bigint;
  nonce?: number;
  timestampMs?: number;
}

/**
 * Produce the caller-auth fields for a write RPC.
 *
 * - v3 (47-char) addresses sign the hybrid (Ed25519 ‖ ML-DSA-65) envelope over
 *   `callerAuthPreimageV3(chainId, method, principal, ts, nonce, alg)`.
 * - v1/v2 addresses sign the Ed25519 v2 caller-auth preimage.
 */
export function signCallerAuth(
  wallet: HdWallet,
  method: string,
  opts: SignCallerOpts,
): SignedCallerFields {
  const address = wallet.address(0);
  const principal = principalOf(address);
  const ts = opts.timestampMs ?? Date.now();
  const nonce = opts.nonce ?? ts * 1000 + Math.floor(Math.random() * 1000);
  const key = wallet.deriveAccount(0);

  if (address.length === 47) {
    return signCallerAuthPq(key, method, principal, nonce, {
      chainId: opts.chainId,
      timestampMs: ts,
    });
  }
  return legacyCallerAuth(key, method, principal, nonce, ts, opts.chainId);
}

function legacyCallerAuth(
  key: HdKey,
  method: string,
  principal: bigint,
  nonce: number,
  ts: number,
  chainId: bigint,
): SignedCallerFields {
  const auth = sdkSignCallerAuth(key, method, principal, nonce, { chainId, timestampMs: ts });
  return {
    caller_pubkey: auth.caller_pubkey,
    caller_signature: auth.caller_signature,
    caller_alg: 1,
    caller_sig_version: auth.caller_sig_version,
    caller_ts_ms: auth.caller_ts_ms,
    caller_nonce: auth.caller_nonce,
  };
}

/** Sign a transfer from account 0 to `to`. */
export function signTransfer(wallet: HdWallet, to: string, amount: bigint, chainId: bigint) {
  return wallet.sign(0, to, amount, { version: 2, chainId });
}
