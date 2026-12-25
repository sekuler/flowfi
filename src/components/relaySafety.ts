// Safety check for every transaction a Relay quote asks the wallet to send (see runRelay in bridgeExec.ts).
// A transaction is sent only if it is one of these; anything else is stopped before the wallet sees it:
//   - an approval of the token being sent, to a contract Relay publishes for that chain;
//   - a call to a contract Relay publishes for that chain (router, approval proxy, receiver, depository, solver);
//   - a same-chain wrap or unwrap of the chain's native token: Relay answers those with a direct call to the
//     wrapped-native contract (WETH and the like) instead of one of its own contracts. That call is accepted only
//     when it is deposit() with exactly the amount being sent, or withdraw(amount) for exactly that amount with no
//     value, on the wrapped-native token Relay itself lists for that chain, and the tokens on both sides match.
//     Relay appends a short tag to the wrap calldata (28 bytes after deposit(), seen Dec 2026). Bytes after the
//     arguments are ignored by deposit() and withdraw(uint256), so a tag can't change what the call does.

export const APPROVE_SELECTOR = "0x095ea7b3";
const WRAP_DATA = "0xd0e30db0"; // deposit()
const UNWRAP_SELECTOR = "0x2e1a7d4d"; // withdraw(uint256)

const lc = (s: string) => s.toLowerCase();
const NATIVE = new Set([
  "0x0000000000000000000000000000000000000000",
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
]);
export const isNative = (token: string) => NATIVE.has(lc(token));

/** What Relay's chain list says about one chain. */
export type RelayChainInfo = {
  /** Relay's own contracts, depository and solver addresses on the chain. */
  contracts: Set<string>;
  /** The wrapped native token(s) Relay lists for the chain (WETH on Ethereum, WBNB on BNB Chain, ...). */
  wrappedNative: Set<string>;
  /** Solana and Bitcoin only: where deposits go. A program and its vault on Solana, an address on Bitcoin. */
  depository?: string;
  vault?: string;
};

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
function collectAddresses(v: unknown, out: Set<string>) {
  if (typeof v === "string") {
    if (/^0x[0-9a-fA-F]{40}$/.test(v)) out.add(lc(v));
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x) => collectAddresses(x, out));
    return;
  }
  if (v && typeof v === "object") Object.values(v).forEach((x) => collectAddresses(x, out));
}

/** Builds the per-chain lists from Relay's GET /chains response. */
export function parseRelayChains(d: unknown): Map<number, RelayChainInfo> {
  const m = new Map<number, RelayChainInfo>();
  for (const c of ((d as Json)?.chains as Json[] | undefined) ?? []) {
    const contracts = new Set<string>();
    collectAddresses(c?.contracts, contracts);
    collectAddresses(c?.protocol, contracts);
    collectAddresses(c?.solverAddresses, contracts);
    // The wrapped native token is the listed token whose symbol is "W" + the native symbol (WETH, WBNB, WAVAX, WPOL).
    const nativeSymbol = String((c?.currency as Json | undefined)?.symbol ?? "").toUpperCase();
    const wrappedNative = new Set<string>();
    if (nativeSymbol) {
      for (const key of ["featuredTokens", "erc20Currencies", "solverCurrencies"]) {
        for (const t of (c?.[key] as Json[] | undefined) ?? []) {
          const address = typeof t?.address === "string" ? t.address : "";
          if (
            String(t?.symbol ?? "").toUpperCase() === `W${nativeSymbol}` &&
            /^0x[0-9a-fA-F]{40}$/.test(address)
          ) {
            wrappedNative.add(lc(address));
          }
        }
      }
    }
    const v2 = ((c?.protocol as Json | undefined)?.v2 ?? {}) as Json;
    const other = c?.vmType === "svm" || c?.vmType === "bvm";
    m.set(Number(c?.id), { contracts, wrappedNative, ...(other ? { depository: text(v2.depository), vault: text(v2.depositoryVault) } : {}) });
  }
  return m;
}

export type RelayTx = { to: string; data: string; value: string; chainId: number };
export type RelayRequest = {
  fromChainId: number;
  toChainId: number;
  fromToken: string;
  toToken: string;
  amountIn: bigint;
};
export type RelayTxKind = "approve" | "relay" | "wrap" | "unwrap";

const withdrawData = (amount: bigint) =>
  `${UNWRAP_SELECTOR}${amount.toString(16).padStart(64, "0")}`;
// `head` followed by nothing or by whole bytes of hex (Relay's tag).
const callIs = (data: string, head: string) =>
  data.startsWith(head) && /^([0-9a-f]{2})*$/.test(data.slice(head.length));

/** Which allowed kind of transaction this is, or null if it must not be sent. */
export function classifyRelayTx(
  tx: RelayTx,
  info: RelayChainInfo | undefined,
  req: RelayRequest,
): RelayTxKind | null {
  if (!info?.contracts.size) return null;
  const to = lc(tx.to);
  const data = lc(tx.data || "0x");
  let value: bigint;
  try {
    value = BigInt(tx.value || "0");
  } catch {
    return null;
  }

  if (data.startsWith(APPROVE_SELECTOR)) {
    const spender = `0x${data.slice(34, 74)}`;
    return to === lc(req.fromToken) && info.contracts.has(spender) ? "approve" : null;
  }
  if (info.contracts.has(to)) return "relay";

  // Same-chain wrap / unwrap, straight on the wrapped-native contract.
  const sameChain = req.fromChainId === req.toChainId && tx.chainId === req.fromChainId;
  if (!sameChain || !info.wrappedNative.has(to)) return null;
  if (
    isNative(req.fromToken) &&
    lc(req.toToken) === to &&
    callIs(data, WRAP_DATA) &&
    value === req.amountIn
  )
    return "wrap";
  if (
    isNative(req.toToken) &&
    lc(req.fromToken) === to &&
    callIs(data, withdrawData(req.amountIn)) &&
    value === 0n
  )
    return "unwrap";
  return null;
}

// ---------- from Solana and Bitcoin ----------
// The wallet there is asked for one deposit into Relay's depository and nothing else. The deposit carries the number of
// an order, and the order says who receives what. All of it is checked before the wallet is asked: the program or
// address is the one Relay publishes, the amount is exactly the amount typed, the only signer is the user, and the order
// pays the user's own address in the token that was picked. Bitcoin's own checks are in relayBitcoin.ts.

/** LI.FI's chain numbers (used in the app) and Relay's. EVM chains have the same number on both. */
const RELAY_ID: Record<number, number> = { 1151111081099710: 792703809, 20000000000001: 8253038 };
export const SOLANA = 1151111081099710, BITCOIN = 20000000000001;
export const relayChainId = (lifiId: number) => RELAY_ID[lifiId] ?? lifiId;
const RELAY_BTC = "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8"; // Relay's name for the coin itself
export const relayCurrency = (chainId: number, token: string) => (chainId === BITCOIN ? RELAY_BTC : token);

export type RelayDeposit = { user: string; recipient: string; fromChainId: number; toChainId: number; fromToken: string; toToken: string; amountIn: bigint };
type Order = { orderId?: unknown; orderData?: { inputs?: { payment?: Json; refunds?: Json[] }[]; output?: { payments?: Json[]; calls?: unknown[] } } };

const sameAddress = (a: unknown, b: string) => typeof a === "string" && (/^0x/i.test(b) ? lc(a) === lc(b) : a === b); // base58 is case-sensitive

/** The number of the quote's order, if that order pays only the user, in the token that was picked. Else null.
 *  From Solana and Bitcoin it must also take exactly what the user sends (from an EVM chain, Relay's router may swap first). */
export function relayOrderFor(quote: unknown, d: RelayDeposit): string | null {
  const o = (quote as { protocol?: { v2?: Order } } | null)?.protocol?.v2;
  const id = o?.orderId, pays = o?.orderData?.output?.payments, inputs = o?.orderData?.inputs;
  if (typeof id !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(id) || !Array.isArray(pays) || !Array.isArray(inputs)) return null;
  if (pays.length !== 1 || inputs.length !== 1 || (o?.orderData?.output?.calls ?? []).length) return null;
  const out = relayCurrency(d.toChainId, d.toToken), minimum = String((quote as { details?: { currencyOut?: { minimumAmount?: unknown } } }).details?.currencyOut?.minimumAmount ?? "");
  if (!sameAddress(pays[0].recipient, d.recipient) || !sameAddress(pays[0].currency, out)) return null;
  if (!/^\d+$/.test(minimum) || !/^\d+$/.test(String(pays[0].minimumAmount)) || BigInt(String(pays[0].minimumAmount)) < BigInt(minimum)) return null; // not less than the screen shows
  const [{ payment, refunds }] = inputs;
  if (relayChainId(d.fromChainId) !== d.fromChainId && (!sameAddress(payment?.currency, relayCurrency(d.fromChainId, d.fromToken)) || String(payment?.amount) !== d.amountIn.toString())) return null;
  if (!(refunds ?? []).every((r) => sameAddress(r?.recipient, d.user) || sameAddress(r?.recipient, d.recipient))) return null;
  return lc(id);
}

export type SolanaInstruction = { programId: string; data: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] };
const SYSTEM = "11111111111111111111111111111111", COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111", ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
// First 8 bytes of sha256("global:deposit_native" / "global:deposit_token"): relayprotocol/relay-depository, solana-vm.
const DEPOSIT_NATIVE = "0d9e0ddf5fd51c06", DEPOSIT_TOKEN = "0b9c60da27a3b413";
const u64le = (v: bigint) => (v.toString(16).padStart(16, "0").match(/../g) ?? []).reverse().join("");
const readLe = (hex: string) => BigInt(`0x${(hex.match(/../g) ?? []).reverse().join("") || "0"}`);
const MAX_PRIORITY_LAMPORTS = 5_000_000n; // 0.005 SOL

/** The one instruction the wallet may be asked for, plus a capped priority fee. Null when there is anything else in it. */
export function solanaDeposit(data: unknown, orderId: string, d: RelayDeposit, info: RelayChainInfo | undefined): SolanaInstruction[] | null {
  const list = (data as { instructions?: SolanaInstruction[] } | null)?.instructions;
  if (!info?.depository || !info.vault || !Array.isArray(list) || !list.length) return null;
  let deposits = 0, units = 1_400_000n, price = 0n;
  for (const ix of list) {
    const hex = lc(String(ix?.data ?? "")), keys = Array.isArray(ix?.keys) ? ix.keys : [];
    if (!/^([0-9a-f]{2})*$/.test(hex)) return null;
    if (ix.programId === COMPUTE_BUDGET) {
      if (keys.length) return null;
      if (/^02.{8}$/.test(hex)) units = readLe(hex.slice(2));
      else if (/^03.{16}$/.test(hex)) price = readLe(hex.slice(2));
      else return null;
      continue;
    }
    if (ix.programId !== info.depository) return null;
    const native = d.fromToken === SYSTEM;
    if (hex !== `${native ? DEPOSIT_NATIVE : DEPOSIT_TOKEN}${u64le(d.amountIn)}${orderId.slice(2)}`) return null;
    const at = keys.map((k) => k.pubkey);
    if (at[1] !== d.user || at[2] !== d.user || at[3] !== info.vault) return null; // sender, who it is credited to, vault
    if (native ? at.length !== 5 || at[4] !== SYSTEM : at.length !== 10 || at[4] !== d.fromToken || !TOKEN_PROGRAMS.has(at[7]) || at[8] !== ATA_PROGRAM || at[9] !== SYSTEM) return null;
    if (keys.some((k) => k.isSigner && k.pubkey !== d.user)) return null;
    deposits += 1;
  }
  return deposits === 1 && (units * price) / 1_000_000n <= MAX_PRIORITY_LAMPORTS ? list : null;
}
