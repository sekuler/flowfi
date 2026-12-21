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
};

type Json = Record<string, unknown>;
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
    m.set(Number(c?.id), { contracts, wrappedNative });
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
