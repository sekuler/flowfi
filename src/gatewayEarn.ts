import { concat, keccak256, numberToHex, pad, parseAbi, parseEventLogs, parseUnits, size, type Hex, type Log, type PublicClient } from "viem";
import { SOURCE_CHAINS, type SourceChain } from "./components/cctpSourceChains";
import { ARC_DOMAIN, GENERIC_EXECUTOR, executorHook, ranDeposit, type ArcAction } from "./crossChainEarn";

// From the user's Gateway balance straight into an Arc Earn vault, with one signature and no transaction by the user.
//
// The user signs a burn intent (EIP-712, no network fee): take this much USDC from my balance on that chain, mint it on Arc
// for Circle's GenericExecutor, which deposits it into this vault for me. Circle's Forwarding Service submits the Arc
// transaction. Only Circle's contracts are used, the same ones as in crossChainEarn.ts, and the vault shares go straight to
// the user. Mint and deposit are one transaction: if the vault refuses, nothing is taken from the balance.
//
// Checked on mainnet on 25 December 2026 with POST /v1/estimate?enableForwarder=true: Circle takes this hook for each of our
// USDC vaults and dry-runs it (a wrong vault or handler is refused as UNESTIMABLE). It also takes one WITHOUT a
// destinationCaller, and then only mints to the executor, so the caller must always be the executor.

export const GATEWAY_API = "https://gateway-api.circle.com";
export const GATEWAY_WALLET = "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE" as const;
export const GATEWAY_MINTER = "0x2222222d7164433c4C09B0b0D809a9b52C04C205" as const;
const ARC_USDC = "0x3600000000000000000000000000000000000000" as const;

/** A chain where the user can have a Gateway balance in USDC. `src` is missing for Arc itself. */
export interface GatewayFrom { key: string; name: string; domain: number; usdc: `0x${string}`; src?: SourceChain }
/** Cheapest first: Circle's fee is about 0.04 USDC from Arc, 0.05 from the others and 1 from Ethereum. */
export const GATEWAY_FROM: GatewayFrom[] = [
  { key: "arc", name: "Arc", domain: ARC_DOMAIN, usdc: ARC_USDC },
  ...["base", "arbitrum", "avalanche", "worldchain", "ethereum"].map((k) => {
    const src = SOURCE_CHAINS.find((c) => c.key === k)!;
    return { key: src.key, name: src.name, domain: src.domain, usdc: src.usdc, src };
  }),
];

/** What can be spent on each chain now, in the token's own units. Throws when Circle doesn't answer. */
export async function gatewayBalances(owner: string, token = "USDC", on: { key: string; domain: number }[] = GATEWAY_FROM, decimals = 6): Promise<Record<string, bigint>> {
  const r = await fetch(`${GATEWAY_API}/v1/balances`, {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ token, sources: on.map((c) => ({ domain: c.domain, depositor: owner })) }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(d?.balances)) throw new Error("Couldn't read your Gateway balance. Please try again.");
  const units = (v: unknown) => { try { return parseUnits(String(v ?? "0"), decimals); } catch { return 0n; } };
  return Object.fromEntries(on.map((c) => {
    const e = (d.balances as { domain: number; balance?: string; pendingBatch?: string }[]).find((b) => Number(b.domain) === c.domain);
    const free = units(e?.balance) - units(e?.pendingBatch);
    return [c.key, free > 0n ? free : 0n];
  }));
}

// ---------- what the user signs ----------

export const INTENT_DOMAIN = { name: "GatewayWallet", version: "1" } as const;
export const INTENT_TYPES = {
  TransferSpec: [
    { name: "version", type: "uint32" }, { name: "sourceDomain", type: "uint32" }, { name: "destinationDomain", type: "uint32" },
    { name: "sourceContract", type: "bytes32" }, { name: "destinationContract", type: "bytes32" }, { name: "sourceToken", type: "bytes32" }, { name: "destinationToken", type: "bytes32" },
    { name: "sourceDepositor", type: "bytes32" }, { name: "destinationRecipient", type: "bytes32" }, { name: "sourceSigner", type: "bytes32" }, { name: "destinationCaller", type: "bytes32" },
    { name: "value", type: "uint256" }, { name: "salt", type: "bytes32" }, { name: "hookData", type: "bytes" },
  ],
  BurnIntent: [{ name: "maxBlockHeight", type: "uint256" }, { name: "maxFee", type: "uint256" }, { name: "spec", type: "TransferSpec" }],
} as const;

export interface Spec {
  version: 1; sourceDomain: number; destinationDomain: number; sourceContract: Hex; destinationContract: Hex; sourceToken: Hex; destinationToken: Hex;
  sourceDepositor: Hex; destinationRecipient: Hex; sourceSigner: Hex; destinationCaller: Hex; value: bigint; salt: Hex; hookData: Hex;
}
const b32 = (a: string) => pad(a.toLowerCase() as Hex);
const newSalt = () => `0x${Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;

export const depositSpec = (from: GatewayFrom, owner: `0x${string}`, action: ArcAction, value: bigint, salt: Hex = newSalt()): Spec => ({
  version: 1, sourceDomain: from.domain, destinationDomain: ARC_DOMAIN, sourceContract: b32(GATEWAY_WALLET), destinationContract: b32(GATEWAY_MINTER),
  sourceToken: b32(from.usdc), destinationToken: b32(ARC_USDC), sourceDepositor: b32(owner), sourceSigner: b32(owner),
  // Both the executor: only it can use the mint, and it always runs the deposit with it.
  destinationRecipient: b32(GENERIC_EXECUTOR), destinationCaller: b32(GENERIC_EXECUTOR), value, salt, hookData: executorHook(owner, action),
});

/** The transfer's id onchain, the same on every chain: Arc's minter lets each one be used once. */
export const specHash = (s: Spec): Hex => keccak256(concat([
  "0xca85def7", numberToHex(s.version, { size: 4 }), numberToHex(s.sourceDomain, { size: 4 }), numberToHex(s.destinationDomain, { size: 4 }),
  s.sourceContract, s.destinationContract, s.sourceToken, s.destinationToken, s.sourceDepositor, s.destinationRecipient, s.sourceSigner, s.destinationCaller,
  numberToHex(s.value, { size: 32 }), s.salt, numberToHex(size(s.hookData), { size: 4 }), s.hookData,
]));

const toJSON = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
const post = async (path: string, body: string, signal: AbortSignal = AbortSignal.timeout(20_000)) => {
  const r = await fetch(`${GATEWAY_API}${path}?enableForwarder=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal });
  return { status: r.status, ok: r.ok, json: await r.json().catch(() => null) };
};

export interface GatewayQuote { spec: Spec; hash: Hex; /** What Circle expects to charge. */ fee: bigint; /** The most it can charge: part of what is signed. */ maxFee: bigint; maxBlockHeight: bigint; at: number }

/** Circle's fee for exactly this deposit. Circle dry-runs it too, so a vault that would refuse it has no quote. */
export async function quoteDeposit(from: GatewayFrom, owner: `0x${string}`, action: ArcAction, value: bigint, signal?: AbortSignal): Promise<GatewayQuote> {
  const spec = depositSpec(from, owner, action, value), hash = specHash(spec);
  const { ok, json } = await post("/v1/estimate", toJSON([{ spec }]), signal);
  if (!ok) {
    if (/UNESTIMABLE/i.test(JSON.stringify(json ?? ""))) throw new Error("This vault isn't taking this deposit right now. Try a smaller amount or another vault.");
    throw new Error("Couldn't get a fee quote from Circle. Please try again.");
  }
  const bi = json?.body?.[0]?.burnIntent, priced = json?.fees?.perIntent?.[0]?.transferSpecHash;
  const digits = (v: unknown) => /^\d{1,30}$/.test(String(v));
  if (!digits(bi?.maxFee) || !digits(bi?.maxBlockHeight) || BigInt(bi.maxBlockHeight) === 0n || !/^\d+(\.\d{1,6})?$/.test(String(json?.fees?.total)) || json.fees.token !== "USDC") throw new Error("Circle returned an incomplete fee quote. Please try again.");
  if (String(priced).toLowerCase() !== hash) throw new Error("Circle quoted a different deposit. Please try again.");
  // Circle's own example leaves 20% room, because the fee moves until the transfer is accepted.
  return { spec, hash, fee: parseUnits(String(json.fees.total), 6), maxFee: (BigInt(bi.maxFee) * 12n) / 10n, maxBlockHeight: BigInt(bi.maxBlockHeight), at: Date.now() };
}

export const intentOf = (q: GatewayQuote) => ({ maxBlockHeight: q.maxBlockHeight, maxFee: q.maxFee, spec: q.spec });
export const signedBody = (q: GatewayQuote, signature: Hex) => toJSON([{ burnIntent: intentOf(q), signature }]);

// ---------- after the signature ----------

/** Hands the signed deposit to Circle. `refused`: Circle answered that it doesn't take it. Throws when there is no clear answer. */
export async function submitDeposit(body: string): Promise<{ id: string } | { refused: string }> {
  const { ok, status, json } = await post("/v1/transfer", body);
  const id = json?.transferId ?? json?.[0]?.transferId;
  if (ok && typeof id === "string" && id) return { id };
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return { refused: String(json?.message ?? "") };
  throw new Error(`Gateway answered ${status}`);
}

export type GatewayStatus = { state: "pending" } | { state: "done"; tx?: Hex } | { state: "ended" };
export async function depositStatus(id: string): Promise<GatewayStatus> {
  const r = await fetch(`${GATEWAY_API}/v1/transfer/${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  const j = r.ok ? await r.json().catch(() => null) : null;
  const st = String(j?.status ?? "").toLowerCase();
  if (st === "confirmed" || st === "finalized") return { state: "done", tx: /^0x[0-9a-fA-F]{64}$/.test(j.transactionHash ?? "") ? j.transactionHash : undefined };
  return { state: st === "failed" || st === "expired" ? "ended" : "pending" };
}

/** Has Arc used this transfer? Only Circle's executor could, and it deposits in the same transaction. */
export const depositUsed = (arc: PublicClient, hash: Hex) =>
  arc.readContract({ address: GATEWAY_MINTER, abi: parseAbi(["function isTransferSpecHashUsed(bytes32) view returns (bool)"]), functionName: "isTransferSpecHashUsed", args: [hash] });

const HANDLED = parseAbi(["event Handled(address indexed token, address indexed target, address indexed spender, uint256 amount)"]);
const DEPOSITED = parseAbi(["event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)"]);
/** True when these logs show Circle's executor and handler depositing this amount into this vault, with the shares for this user. */
export function gotShares(logs: Log[], vault: string, owner: string, amount: bigint): boolean {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return ranDeposit(logs)
    && parseEventLogs({ abi: HANDLED, logs }).some((l) => same(l.args.target, vault) && l.args.amount === amount)
    && parseEventLogs({ abi: DEPOSITED, logs }).some((l) => same(l.address, vault) && same(l.args.owner, owner) && l.args.assets === amount && l.args.shares > 0n);
}
