import { createPublicClient, createWalletClient, custom, defineChain, encodeFunctionData, erc20Abi, fallback, http, type EIP1193Provider } from "viem";
import { createClient, executeRoute, type Route, type RouteExtended } from "@lifi/sdk";
import { EthereumProvider } from "@lifi/sdk-provider-ethereum";
import { SolanaProvider } from "@lifi/sdk-provider-solana";
import { BitcoinProvider } from "@lifi/sdk-provider-bitcoin";
import { getSolanaWallet, bitcoinWalletClient } from "./multiWallets";
import { trackLifiRoute } from "../txTracking";
import { ARC_MAINNET_CHAIN_ID } from "../chains";
import type { Follow } from "../activity";
import { BITCOIN, classifyRelayTx, isNative, parseRelayChains, readApprove, RELAY_STATUS, relayChainId, relayCurrency, relayOrderFor, relayTxsOk, SOLANA, solanaDeposit, type RelayChainInfo, type RelayDeposit, type RelayTx, type SolanaInstruction } from "./relaySafety";
import { LIFI_PINNED_DIAMONDS, RELAY_PINNED_OTHER, RELAY_PINNED_TARGETS, RELAY_PINNED_WRAPPED } from "./bridgeContracts";

// Sends the route picked in FlowFi's own bridge list (AnyRouteBridge).
// Safety: every transaction must go to a contract the source itself publishes for that chain
// (LI.FI's diamond, Relay's router/approval/depository contracts). Anything else is stopped before the wallet sees it.
// One exception for Relay: a same-chain wrap/unwrap of the native token goes straight to the wrapped-native contract
// Relay lists for that chain, and only as an exact deposit()/withdraw(amount) (relaySafety.ts).
// Token approvals are checked the same way: the token must be the one being sent and the spender a known contract.
// And whatever a source answers, no transaction may approve or carry more than the amount the user typed (plus, for LI.FI,
// the fee in the network's own coin that the picked route showed). LI.FI's and Relay's lists of contracts come from their own
// servers, like the quotes, so this is what still holds if one of those is broken into.

export type ChainMeta = { id: number; name: string; chainType?: string; metamask?: { chainId?: string; chainName?: string; nativeCurrency?: { name: string; symbol: string; decimals: number }; rpcUrls?: string[]; blockExplorerUrls?: string[] } };
/** `sent`: the transfer itself (not an approval) has left the wallet; `follow` says how to see where it is (activity.ts). */
export type ExecUpdate = { text: string; hash?: string; explorer?: string; sent?: boolean; follow?: Follow };

/** The wallet signed, but the network never took it. */
export class NothingSent extends Error {}

const lc = (s: string) => s.toLowerCase();
// Routes that fail these checks are already left out of the route list (lifiRouteAllowed, relayQuoteAllowed,
// ecoQuoteAllowed), so this only shows if a quote changed between listing and sending.
const SAFETY_STOP = "This route isn't available right now, so nothing was sent. Please pick another route.";

function rpcUrl(chain?: ChainMeta) {
  if (chain?.id === ARC_MAINNET_CHAIN_ID) return `${window.location.origin}/api/rpc-proxy?network=mainnet`;
  return chain?.metamask?.rpcUrls?.[0];
}
export function explorerTx(chain: ChainMeta | undefined, hash: string) {
  const base = chain?.metamask?.blockExplorerUrls?.[0];
  return base ? `${base.replace(/\/+$/, "")}/tx/${hash}` : undefined;
}

// ---------- known contracts ----------

// Keeps only the addresses that appear in both the live list and the recorded set (bridgeContracts.ts), so a server
// can never introduce a contract of its own. An address the live list adds that isn't recorded yet is left out and
// logged, so a genuine provider rotation is noticed rather than trusted.
function pinned(live: Iterable<string>, recorded: ReadonlySet<string>, label: string): Set<string> {
  const kept = new Set<string>();
  const unknown: string[] = [];
  for (const a of live) {
    if (recorded.has(a)) kept.add(a);
    else unknown.push(a);
  }
  if (unknown.length) console.info(`[FlowFi] ${label}: address in the live list but not recorded yet, left out:`, unknown);
  return kept;
}

let lifiDiamonds: Promise<Set<string>> | null = null;
function loadLifiDiamonds(): Promise<Set<string>> {
  lifiDiamonds ??= fetch("/api/lifi-proxy/chains?chainTypes=EVM").then((r) => r.json())
    .then((d) => pinned((d?.chains ?? []).map((c: { diamondAddress?: string }) => c.diamondAddress).filter(Boolean).map(lc), LIFI_PINNED_DIAMONDS, "LI.FI diamond"))
    .catch(() => { lifiDiamonds = null; return new Set<string>(); });
  return lifiDiamonds;
}

// Route list check (before a LI.FI route is shown): every EVM approval the route will ask for must go to LI.FI's
// diamond, the same rule runLifi enforces when sending. If LI.FI's chain list can't be loaded right now the route is
// still shown, and runLifi checks it before anything is sent.
export async function lifiRouteAllowed(route: { steps?: { estimate?: { approvalAddress?: string } }[] }): Promise<boolean> {
  const diamonds = await loadLifiDiamonds();
  if (!diamonds.size) return true;
  return (route.steps ?? []).every((st) => {
    const a = st.estimate?.approvalAddress ?? "";
    return !/^0x[0-9a-fA-F]{40}$/.test(a) || diamonds.has(lc(a));
  });
}

let relayChains: Promise<Map<number, RelayChainInfo>> | null = null;
// Relay's own chain list: its contracts (router, approval proxy, receiver, ...), depository and solver addresses,
// and the wrapped native token, per chain.
function loadRelayChains(): Promise<Map<number, RelayChainInfo>> {
  relayChains ??= fetch("/api/relay/chains").then((r) => r.json()).then(parseRelayChains).then(pinRelayChains)
    .catch(() => { relayChains = null; return new Map<number, RelayChainInfo>(); });
  return relayChains;
}

// Every target, spender and wrapped-native address Relay offers is narrowed to the recorded set (bridgeContracts.ts),
// so a transaction is only ever sent to a Relay contract FlowFi has recorded, whatever the live list returns.
function pinRelayChains(map: Map<number, RelayChainInfo>): Map<number, RelayChainInfo> {
  for (const [id, info] of map) {
    map.set(id, {
      ...info,
      contracts: pinned(info.contracts, RELAY_PINNED_TARGETS, "Relay contract"),
      spenders: pinned(info.spenders, RELAY_PINNED_TARGETS, "Relay spender"),
      wrappedNative: pinned(info.wrappedNative, RELAY_PINNED_WRAPPED, "Relay wrapped-native"),
      depository: info.depository && RELAY_PINNED_OTHER.has(info.depository) ? info.depository : undefined,
      vault: info.vault && RELAY_PINNED_OTHER.has(info.vault) ? info.vault : undefined,
    });
  }
  return map;
}

// ---------- wallet helpers ----------

async function switchTo(provider: EIP1193Provider, chain: ChainMeta) {
  const hex = `0x${chain.id.toString(16)}`;
  const cur = (await provider.request({ method: "eth_chainId" })) as string;
  if (Number(cur) === chain.id) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if ((e as { code?: number })?.code !== 4902 || !chain.metamask) throw e;
    const m = chain.metamask;
    await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: m.chainName ?? chain.name, nativeCurrency: m.nativeCurrency, rpcUrls: m.rpcUrls, blockExplorerUrls: m.blockExplorerUrls }] as never });
  }
}

function walletFor(provider: EIP1193Provider, address: string, chain?: ChainMeta) {
  // LI.FI's SDK needs the client to know its chain; built from LI.FI's own chain data.
  const c = chain ? defineChain({
    id: chain.id, name: chain.name,
    nativeCurrency: chain.metamask?.nativeCurrency ?? { name: "ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl(chain) ?? ""] } },
  }) : undefined;
  return createWalletClient({ account: address as `0x${string}`, chain: c, transport: custom(provider) });
}

async function currentChain(provider: EIP1193Provider, byId: Map<number, ChainMeta>) {
  const id = Number((await provider.request({ method: "eth_chainId" })) as string);
  return byId.get(id);
}

// ---------- LI.FI ----------

// Networks whose own coin is a token too (LI.FI's chain list, Dec 29, 2026): some bridges take it as the transaction's own
// value, without an approval. `unit`: how much of the value one unit of the token is.
const COIN_AND_TOKEN: Record<number, { address: string; unit: bigint }> = {
  [ARC_MAINNET_CHAIN_ID]: { address: "0x3600000000000000000000000000000000000000", unit: 10n ** 12n }, // USDC
  988: { address: "0x779ded0c9e1022225f8e0630b35a9b54be713736", unit: 10n ** 12n }, // USDT0 on Stable
  42220: { address: "0x471ece3750da237f93b8e339c536989b8978a438", unit: 1n }, // CELO
};
type NativeCost = { amount?: string; included?: boolean; token?: { address?: string; chainId?: number } };
type ShownStep = { action: { fromChainId: number; fromToken: { address: string }; fromAmount: string }; estimate?: { feeCosts?: NativeCost[] } };
/** The most of a network's own coin a LI.FI transaction may carry: the amount being sent when it is that coin, and the
 *  bridge fees paid on top that the picked route showed. Fees move, so those have 30% room, as Circle's have. */
export function lifiMostValue(steps: ShownStep[], chainId: number): bigint {
  const i = steps.findIndex((s) => s.action.fromChainId === chainId), step = steps[i];
  if (!step) return 0n;
  const whole = (v: unknown) => (/^\d+$/.test(String(v)) ? BigInt(String(v)) : 0n);
  const fees = (step.estimate?.feeCosts ?? []).filter((f) => f.included === false && isNative(f.token?.address ?? "") && (f.token?.chainId ?? chainId) === chainId).reduce((t, f) => t + whole(f.amount), 0n);
  const { address } = step.action.fromToken, amount = whole(step.action.fromAmount), both = COIN_AND_TOKEN[chainId];
  const own = isNative(address) ? amount : both?.address === lc(address) ? amount * both.unit : 0n;
  // A second step sends on what the first one really brought, which can be a little more than was planned.
  return (i > 0 ? (own * 11n) / 10n : own) + (fees * 13n) / 10n;
}

// Arc and Solana go through FlowFi's own proxy (api/rpc-proxy.js): Arc's RPC doesn't answer browsers, and Solana's needs a
// key that must stay on the server. LI.FI adds its public RPCs for every other chain.
export function lifiRpcUrls(): Record<number, string[]> {
  const proxy = `${window.location.origin}/api/rpc-proxy?network=`;
  return { [ARC_MAINNET_CHAIN_ID]: [`${proxy}mainnet`], [SOLANA]: [`${proxy}solana`] };
}

// EVM wallet: the app's connected wallet. Solana/Bitcoin: the wallets connected in the bridge form (multiWallets.ts).
export async function runLifi(route: Route, evm: { provider: EIP1193Provider; address: string } | null, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void, feature?: string): Promise<RouteExtended> {
  const byId = new Map(chains.map((c) => [c.id, c]));
  const evmSource = (byId.get(route.fromChainId)?.chainType ?? "EVM") === "EVM";
  // The contract check covers every EVM transaction and approval. Solana and Bitcoin transactions are
  // built by LI.FI and signed in the user's own wallet, exactly as in the LI.FI widget.
  const diamonds = evmSource ? await loadLifiDiamonds() : new Set<string>();
  if (evmSource && !diamonds.size) throw new Error(SAFETY_STOP);
  if (evmSource && !evm) throw new Error("Connect your wallet first.");
  const fromToken = lc(route.fromToken.address);

  const client = createClient({
    integrator: "flowfi",
    apiUrl: `${window.location.origin}/api/lifi-proxy`,
    rpcUrls: lifiRpcUrls(),
    providers: [
      ...(evm ? [EthereumProvider({
        getWalletClient: async () => walletFor(evm.provider, evm.address, await currentChain(evm.provider, byId)),
        switchChain: async (id: number) => { const c = byId.get(id); if (c) await switchTo(evm.provider, c); return walletFor(evm.provider, evm.address, c); },
        disableMessageSigning: true, // plain approve + send only, every step visible in the wallet
      })] : []),
      SolanaProvider({ getWallet: async () => getSolanaWallet() }),
      BitcoinProvider({ getWalletClient: bitcoinWalletClient }),
    ],
  });

  let approved = false;
  const done = await executeRoute(client, route, {
    updateTransactionRequestHook: async (tx) => {
      // LI.FI's SDK runs this hook for every chain. Solana (base64) and Bitcoin (PSBT) transactions carry no
      // EVM calldata; they are built by LI.FI and signed in the user's own wallet, as in the widget.
      // Anything with EVM calldata ("0x...") must go to LI.FI's diamond, with or without an EVM source chain.
      const isEvmTx = tx.requestType === "approve" || (tx.data ?? "").startsWith("0x") || !!tx.to;
      if (!isEvmTx) return {};
      if (!diamonds.size) for (const d of await loadLifiDiamonds()) diamonds.add(d);
      const to = lc(tx.to ?? "");
      if (tx.requestType === "approve") {
        const a = readApprove(tx.data ?? "");
        if (!a || to !== fromToken || !diamonds.has(a.spender) || a.amount > BigInt(route.fromAmount)) throw new Error(SAFETY_STOP);
        approved = true;
      } else {
        const chainId = tx.chainId ?? route.fromChainId, value = BigInt(tx.value ?? 0);
        if (!diamonds.has(to) || value > lifiMostValue(route.steps as ShownStep[], chainId)) throw new Error(SAFETY_STOP);
        // Either approved or sent along, never both: together they would be twice the amount.
        if (value > 0n && approved && COIN_AND_TOKEN[chainId]) throw new Error(SAFETY_STOP);
      }
      return {};
    },
    updateRouteHook: (r) => {
      for (const s of r.steps) {
        const acts = s.execution?.actions ?? [];
        const a = acts[acts.length - 1];
        if (!a) continue;
        const c = byId.get(a.chainId ?? route.fromChainId);
        const hash = a.txHash;
        const text = a.status === "ACTION_REQUIRED" ? "Confirm in your wallet..."
          : a.type === "SET_ALLOWANCE" || a.type === "CHECK_ALLOWANCE" ? "Approving the token..."
          : a.type === "RECEIVING_CHAIN" ? "Waiting for the funds to arrive..."
          : a.status === "DONE" ? "Done." : "Sending...";
        // LI.FI gives a ready explorer link for every chain (Solana and Bitcoin included).
        const link = (a as { txLink?: string }).txLink;
        const sent = !!hash && (a.type === "SWAP" || a.type === "CROSS_CHAIN");
        const more = s !== r.steps[r.steps.length - 1];
        onUpdate({ text, hash, explorer: link ?? (hash ? explorerTx(c, hash) : undefined), ...(sent ? { sent, follow: { by: "lifi", tx: hash, ...(more ? { more } : {}) } } : {}) });
      }
    },
  });
  // FlowFi's own volume counter (EVM txs are also seen by the wallet wrapper; the server counts each hash once).
  trackLifiRoute(done, feature);
  return done;
}

// ---------- Relay ----------

type RelayItem = { status?: string; data?: { to?: string; data?: string; value?: string; chainId?: number }; check?: { endpoint?: string } };
type RelayStep = { id?: string; kind?: string; items?: RelayItem[]; data?: RelayItem["data"]; status?: string; check?: RelayItem["check"] };
export type RelayQuote = { requestId?: string; steps: RelayStep[]; originGas?: { amount?: string }; details?: { currencyOut?: { amount?: string } } };

// Newer responses put the transaction on the step itself, older ones inside items[].
function relayItems(step: RelayStep): RelayItem[] {
  return step.items ?? (step.data ? [{ status: step.status, data: step.data, check: step.check }] : []);
}

// Route list check (before the Relay route is shown): every transaction in the quote must pass the same check
// runRelay applies when sending. Routes needing a step FlowFi can't send (e.g. a signature) are left out too.
// If Relay's chain list can't be loaded right now the route is still shown, and runRelay checks it before sending.
export async function relayQuoteAllowed(quote: { steps?: RelayStep[] }, req: RelayDeposit): Promise<boolean> {
  const known = await loadRelayChains();
  if (!known.size) return true;
  const txs = relayTxs(quote);
  const ok = !!txs && relayTxsOk(txs, (id) => known.get(id), req) && depositGoesToUser(quote, txs, req, (id) => known.get(id));
  if (!ok) console.info("[FlowFi] Relay route left out by the safety check", txs?.map((t) => ({ chainId: t.chainId, to: t.to, selector: t.data.slice(0, 10) })));
  return ok;
}

// A bridge deposit (a transaction to one of Relay's own contracts) is only sent when the quote carries an order that
// pays this wallet alone, in the asset shown, at least the amount shown — and the deposit's own calldata carries that
// order's id. So an answer can't keep an honest-looking order beside a deposit that delivers somewhere else: the id
// ties the two together. A same-chain wrap / unwrap carries no order and is checked by its own rule instead.
function depositGoesToUser(quote: { steps?: RelayStep[] }, txs: RelayTx[], d: RelayDeposit, infoOf: (id: number) => RelayChainInfo | undefined): boolean {
  const deposits = txs.filter((t) => classifyRelayTx(t, infoOf(t.chainId), d) === "relay");
  if (!deposits.length) return true;
  const order = relayOrderFor(quote, d);
  return !!order && deposits.every((t) => lc(t.data).includes(order.slice(2)));
}

/** What a quote still asks the wallet to send, or null when it needs a step FlowFi can't send (a signature, for example). */
function relayTxs(quote: { steps?: RelayStep[] }): RelayTx[] | null {
  const list: RelayTx[] = [];
  for (const step of quote.steps ?? []) {
    for (const item of relayItems(step)) {
      if (item.status === "complete") continue;
      if (step.kind !== "transaction" || !item.data?.to || !item.data.chainId) return null;
      const { to, data = "0x", value = "0", chainId } = item.data;
      list.push({ to, data, value, chainId });
    }
  }
  return list;
}

/** Relay's quote request. `recipient` is needed only when the two sides use different kinds of addresses. */
export function relayBody(d: RelayDeposit, publicKey?: string) {
  const mixed = d.recipient.toLowerCase() !== d.user.toLowerCase();
  return {
    user: d.user, ...(mixed ? { recipient: d.recipient, refundTo: d.user } : {}),
    originChainId: relayChainId(d.fromChainId), destinationChainId: relayChainId(d.toChainId),
    originCurrency: relayCurrency(d.fromChainId, d.fromToken), destinationCurrency: relayCurrency(d.toChainId, d.toToken),
    amount: d.amountIn.toString(), tradeType: "EXACT_INPUT",
    ...(publicKey && d.fromChainId === BITCOIN && /^3/.test(d.user) ? { additionalData: { userPublicKey: publicKey } } : {}), // Relay needs it for these addresses
  };
}

export async function freshRelayQuote(d: RelayDeposit, publicKey?: string) {
  // The header tells FlowFi's own volume counter that this is the quote being sent (api/_lib/statsProof.js).
  const r = await fetch("/api/relay/quote/v3", { method: "POST", headers: { "Content-Type": "application/json", "x-flowfi-send": "1" }, body: JSON.stringify(relayBody(d, publicKey)) });
  const q = await r.json().catch(() => null);
  if (!r.ok || !q?.steps) throw new Error(q?.message ? `Relay: ${q.message}` : "Relay could not quote this right now.");
  return q as RelayQuote;
}

// Returns true once Relay confirms delivery (or a same-chain wrap/unwrap is confirmed onchain); false when there is
// no status to follow.
export async function runRelay(quote: { steps: RelayStep[] }, req: RelayDeposit, provider: EIP1193Provider, address: string, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<boolean> {
  const known = await loadRelayChains();
  const byId = new Map(chains.map((c) => [c.id, c]));
  let statusEndpoint: string | undefined;
  let lastHash: string | undefined;
  let lastChain: ChainMeta | undefined;
  let wrapConfirmed = false;

  // The whole quote first: nothing is signed when a later step of it wouldn't be sent, or the deposit isn't tied to an
  // order that pays this wallet.
  const all = relayTxs(quote);
  if (all && (!relayTxsOk(all, (id) => known.get(id), req) || !depositGoesToUser(quote, all, req, (id) => known.get(id)))) {
    // Shown in the browser console so a blocked route can be diagnosed from a screenshot of it.
    console.warn("[FlowFi] Relay transaction blocked by the safety check", all.map((t) => ({ chainId: t.chainId, to: t.to, selector: t.data.slice(0, 10) })));
    throw new Error(SAFETY_STOP);
  }
  for (const step of quote.steps) {
    for (const item of relayItems(step)) {
      if (item.status === "complete") continue;
      if (step.kind !== "transaction" || !item.data?.to || !item.data.chainId) throw new Error("This Relay route needs a signature step FlowFi doesn't support yet. Pick another route.");
      const { to, data = "0x", value = "0", chainId } = item.data;
      const kind = classifyRelayTx({ to, data, value, chainId }, known.get(chainId), req);
      if (!kind) throw new Error(SAFETY_STOP);
      const isApprove = kind === "approve";
      const isWrap = kind === "wrap" || kind === "unwrap";
      const status = RELAY_STATUS.test(item.check?.endpoint ?? "") ? item.check!.endpoint! : undefined;

      const chain = byId.get(chainId);
      if (!chain) throw new Error("Unknown chain in the Relay route.");
      await switchTo(provider, chain);
      onUpdate({ text: isApprove ? "Approve the token in your wallet..." : isWrap ? `Confirm the ${kind} in your wallet...` : "Confirm the transfer in your wallet..." });
      const hash = await walletFor(provider, address).sendTransaction({
        chain: null, account: address as `0x${string}`,
        to: to as `0x${string}`, data: data as `0x${string}`, value: BigInt(value),
      });
      lastHash = hash; lastChain = chain;
      onUpdate({ text: isApprove ? "Approving..." : isWrap ? (kind === "wrap" ? "Wrapping..." : "Unwrapping...") : "Sending...", hash, explorer: explorerTx(chain, hash),
        ...(isApprove ? {} : { sent: true, follow: status ? { by: "relay", path: status } : { by: "chain", chainId, tx: hash } }) });
      // Every RPC LI.FI lists for this chain, with fallback (Arc: FlowFi's own proxy).
      const rpcs = chain.id === ARC_MAINNET_CHAIN_ID ? [rpcUrl(chain)!] : (chain.metamask?.rpcUrls ?? []);
      if (rpcs.length) {
        const r = await createPublicClient({ transport: fallback(rpcs.map((u) => http(u))) }).waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null);
        if (r?.status === "reverted") throw new Error("The transaction reverted. Nothing was sent.");
        // A wrap/unwrap is done the moment it is mined: there is nothing for Relay to deliver.
        if (isWrap && r?.status === "success") wrapConfirmed = true;
      }
      if (isWrap) continue;
      if (status) statusEndpoint = status;
    }
  }

  if (wrapConfirmed && !statusEndpoint) return true;
  // Follow the transfer until Relay says it's delivered (or failed), up to 15 minutes.
  if (!statusEndpoint) return false;
  onUpdate({ text: "Waiting for the funds to arrive...", hash: lastHash, explorer: lastHash ? explorerTx(lastChain, lastHash) : undefined });
  if (await relayArrives(statusEndpoint)) return true;
  throw new Error("Still processing. Check your wallet on the destination chain in a few minutes.");
}

/** True once Relay has delivered, false when 15 minutes weren't enough. `also` is asked in between and may throw. */
async function relayArrives(endpoint: string, also?: () => Promise<void>): Promise<boolean> {
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 4000));
    const s = await fetch(`/api/relay${endpoint}`).then((r) => r.json()).catch(() => null);
    const st = String(s?.status ?? "").toLowerCase();
    if (st === "success") return true;
    if (st === "failure" || st === "refund") throw new Error(st === "refund" ? "Relay refunded the transfer to your wallet." : "Relay could not complete the transfer.");
    if (st === "waiting" || st === "unknown" || !st) await also?.();
  }
  return false;
}

/** The single deposit a quote from Solana or Bitcoin may ask for, checked (relaySafety.ts, relayBitcoin.ts). Null when it asks for anything else. */
async function relayDeposit(quote: RelayQuote, d: RelayDeposit, info: RelayChainInfo | undefined): Promise<{ path: string; instructions?: SolanaInstruction[]; psbt?: string } | null> {
  const items = quote.steps?.flatMap((st) => relayItems(st).map((item) => ({ kind: st.kind, ...item }))) ?? [];
  const [item] = items, path = item?.check?.endpoint, order = relayOrderFor(quote, d);
  if (items.length !== 1 || item.kind !== "transaction" || !order || !path || !RELAY_STATUS.test(path)) return null;
  if (d.fromChainId === SOLANA) {
    const instructions = solanaDeposit(item.data, order, d, info);
    return instructions && { path, instructions };
  }
  if (d.fromChainId !== BITCOIN) return null;
  const fee = quote.originGas?.amount;
  const { bitcoinDepositOk } = await import("./relayBitcoin");
  return typeof fee === "string" && /^\d+$/.test(fee) && bitcoinDepositOk(item.data, order, d, info, BigInt(fee)) ? { path, psbt: (item.data as { psbt: string }).psbt } : null;
}

/** Route list check for a quote with a Solana or Bitcoin side: it isn't shown when runRelay or runRelayFrom would stop it. */
export async function relayMixedAllowed(quote: RelayQuote, d: RelayDeposit): Promise<boolean> {
  const known = await loadRelayChains();
  if (d.fromChainId === SOLANA || d.fromChainId === BITCOIN) return !!(await relayDeposit(quote, d, known.get(relayChainId(d.fromChainId))));
  return !!relayOrderFor(quote, d) && relayQuoteAllowed(quote, d);
}

/** Sends a checked quote from the Solana or Bitcoin wallet. True once Relay confirms delivery, false when it's still on its way. */
export async function runRelayFrom(quote: RelayQuote, d: RelayDeposit, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<boolean> {
  const chain = chains.find((c) => c.id === d.fromChainId), urls = [...(lifiRpcUrls()[d.fromChainId] ?? []), ...(chain?.metamask?.rpcUrls ?? [])];
  const deposit = await relayDeposit(quote, d, (await loadRelayChains()).get(relayChainId(d.fromChainId)));
  if (!deposit) throw new Error(SAFETY_STOP);
  const follow: Follow = { by: "relay", path: deposit.path };
  onUpdate({ text: "Confirm the transfer in your wallet..." });

  if (deposit.instructions) {
    const { sendSolana } = await import("./relaySolana");
    const sent = await sendSolana(deposit.instructions, d.user, getSolanaWallet(), urls);
    onUpdate({ text: "Sending...", hash: sent.signature, explorer: explorerTx(chain, sent.signature), sent: true, follow });
    onUpdate({ text: "Waiting for the funds to arrive...", hash: sent.signature, explorer: explorerTx(chain, sent.signature) });
    const start = Date.now();
    let landed = false, gone = 0;
    const arrived = await relayArrives(deposit.path, async () => {
      if (landed) return;
      const r = await sent.result().catch(() => undefined);
      if (r === "failed") throw new NothingSent("The transaction failed on Solana. Nothing was sent.");
      landed = r === "ok";
      // Solana drops a transaction it didn't include within about a minute. Said only when two looks agree.
      if (r === null && Date.now() - start > 90_000 && (await sent.alive().catch(() => true)) === false) gone += 1; else gone = 0;
      if (gone >= 2) throw new NothingSent("Solana didn't include the transaction in time. Nothing was sent. Please try again.");
    });
    return arrived;
  }

  const { signBitcoin, broadcastBitcoin } = await import("./relayBitcoin");
  const tx = await signBitcoin(deposit.psbt!, d.user, (await bitcoinWalletClient()) as unknown as Parameters<typeof signBitcoin>[2]);
  onUpdate({ text: "Sending...", hash: tx.txid, explorer: explorerTx(chain, tx.txid) });
  if (!(await broadcastBitcoin(tx.hex, tx.txid, urls))) throw new Error("We couldn't confirm that your transfer was sent. Check your Bitcoin wallet's activity before trying again.");
  onUpdate({ text: "Waiting for the funds to arrive. Bitcoin can take 10 minutes or more...", hash: tx.txid, explorer: explorerTx(chain, tx.txid), sent: true, follow });
  return relayArrives(deposit.path);
}

// ---------- Eco Routes (API v1, docs.eco.com/routes/integrate/api) ----------

export type EcoQuote = {
  id?: string; expiresAt?: number; intentHash?: string | null;
  source?: { chainId?: number; token?: string; amount?: string; funder?: string };
  destination?: { chainId?: number; token?: string; amountOut?: string; minAmountOut?: string; recipient?: string };
  steps?: { estimatedDurationSec?: unknown; intents?: { intentHash?: string | null; role?: string }[] }[];
  fees?: { amount?: string; token?: { chainId?: number; address?: string; decimals?: number | null } }[];
  execution?: { transaction?: { type?: string; chainId?: number; to?: string; data?: string; value?: string }; intent?: { reward?: { tokens?: { token: string; amount: string }[] } } };
};
export type EcoRequest = { fromChainId: number; fromToken: string; amount: string; funder: string; toChainId: number; toToken: string; recipient: string };

export function ecoBody(r: EcoRequest) {
  return {
    type: "exact-in",
    source: { chainId: r.fromChainId, token: r.fromToken, amount: r.amount, funder: r.funder },
    destination: { chainId: r.toChainId, token: r.toToken, recipient: r.recipient },
    slippage: 0.005,
    dappId: "flowfi",
  };
}

// Eco sometimes answers "rate limited, retry after 3 seconds" (429) for a moment, or a server error. Without a second try
// its route, often the best one, was simply missing from the list. Asked once more, after the wait Eco names (3s at most).
// An answer such as "chain not supported" is final. Null when there is no quote, or when `signal` says it isn't wanted.
const ECO_WAIT_MS = 8000;
export async function askEco(r: EcoRequest, signal?: AbortSignal): Promise<EcoQuote | null> {
  for (let again = false; ; again = true) {
    let wait = 1000, late = false;
    const c = new AbortController(), stop = () => c.abort(); // AbortSignal.any is missing in older wallet browsers
    signal?.addEventListener("abort", stop);
    const timer = setTimeout(() => { late = true; stop(); }, ECO_WAIT_MS);
    try {
      const res = await fetch("/api/eco/v1/quotes", { method: "POST", signal: c.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(ecoBody(r)) });
      const d = await res.json().catch(() => null);
      if (res.ok) return d?.execution?.transaction ? (d as EcoQuote) : null;
      if (res.status !== 429 && res.status < 500) return null;
      if (typeof d?.retryAfterSeconds === "number" && d.retryAfterSeconds > 0) wait = Math.min(d.retryAfterSeconds, 3) * 1000;
    } catch { /* no answer */ } finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
    if (again || late || signal?.aborted) return null;
    await new Promise((ok) => setTimeout(ok, wait));
    if (signal?.aborted) return null;
  }
}

export async function freshEcoQuote(r: EcoRequest): Promise<EcoQuote> {
  const q = await askEco(r);
  if (!q) throw new Error("Eco could not quote this right now.");
  return q;
}

// Eco's Portal, the same contract on every EVM chain (docs.eco.com, and Eco's own chain list). Written here, not only read
// from Eco's API, so an answer from that API can't choose where the user's tokens go. If Eco
// ever moves it, Eco's routes stop being offered here until the new address has been checked and written down.
export const ECO_PORTAL = "0xec000769a73b70e16f361a442292500b3bcf4a85";

// Eco's own chain list: which chains are live, and the Portal it names there.
let ecoPortals: Promise<Map<number, string>> | null = null;
function loadEcoPortals(): Promise<Map<number, string>> {
  ecoPortals ??= fetch("/api/eco/v1/chains").then((r) => r.json()).then((d) => {
    const m = new Map<number, string>();
    for (const c of d?.chains ?? []) if (c?.status === "live" && typeof c?.contracts?.portal === "string") m.set(Number(c.chainId), lc(c.contracts.portal));
    return m;
  }).catch(() => { ecoPortals = null; return new Map<number, string>(); });
  return ecoPortals;
}

// Source-chain RPC client (every RPC LI.FI lists for the chain, with fallback; Arc through FlowFi's own proxy).
function publicFor(chain: ChainMeta) {
  const rpcs = chain.id === ARC_MAINNET_CHAIN_ID ? [rpcUrl(chain)!] : (chain.metamask?.rpcUrls ?? []);
  return rpcs.length ? createPublicClient({ transport: fallback(rpcs.map((u) => http(u))) }) : null;
}

// Network cost of an Eco quote on the source chain, in the chain's native coin (wei), at the current gas price:
// the approval (only when the allowance is short, same as runEco) plus the Portal transaction.
// With an approval still needed, both are simulated in order (eth_simulateV1), since the Portal call can't be
// estimated on its own before the approval. If the chain's RPC can't do that, the cost stays unknown (undefined).
export async function estimateEcoGas(q: EcoQuote, req: EcoRequest, chain: ChainMeta): Promise<bigint | undefined> {
  const tx = q.execution?.transaction;
  const pc = publicFor(chain);
  if (!tx?.to || !tx.data || !pc) return undefined;
  const from = req.funder as `0x${string}`;
  const value = BigInt(tx.value ?? "0");
  const approvals: { to: `0x${string}`; data: `0x${string}` }[] = [];
  for (const t of q.execution?.intent?.reward?.tokens ?? []) {
    const need = BigInt(t.amount);
    const have = await pc.readContract({ address: t.token as `0x${string}`, abi: erc20Abi, functionName: "allowance", args: [from, tx.to as `0x${string}`] }).catch(() => 0n);
    if (have < need) approvals.push({ to: t.token as `0x${string}`, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [tx.to as `0x${string}`, need] }) });
  }
  let gas: bigint;
  if (!approvals.length) {
    gas = await pc.estimateGas({ account: from, to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value });
  } else {
    const calls = [...approvals.map((a) => ({ from, ...a })), { from, to: tx.to, data: tx.data, value: `0x${value.toString(16)}` }];
    const res = (await pc.request({ method: "eth_simulateV1", params: [{ blockStateCalls: [{ calls }], validation: false }, "latest"] } as never)) as { calls?: { status?: string; gasUsed?: string }[] }[];
    const out = res?.[0]?.calls ?? [];
    if (out.length !== calls.length || out.some((c) => c.status !== "0x1" || !c.gasUsed)) return undefined;
    gas = out.reduce((s, c) => s + BigInt(c.gasUsed!), 0n);
  }
  return gas * (await pc.getGasPrice());
}

// The quote must be exactly what was asked (chains, tokens, amount, wallets), the transaction must go to Eco's Portal,
// the only token it may take is the one being sent, in all no more of it than was typed, and it carries the network's own
// coin only when that coin is what is being sent.
function ecoQuoteOk(q: EcoQuote, req: EcoRequest, portal: string | undefined): boolean {
  const tx = q.execution?.transaction;
  const ok = !!tx && portal === ECO_PORTAL && tx.type === "evm" && tx.chainId === req.fromChainId && !!tx.to && lc(tx.to) === portal && !!tx.data
    && q.source?.chainId === req.fromChainId && lc(q.source?.token ?? "") === lc(req.fromToken) && q.source?.amount === req.amount
    && lc(q.source?.funder ?? "") === lc(req.funder)
    && q.destination?.chainId === req.toChainId && lc(q.destination?.token ?? "") === lc(req.toToken) && lc(q.destination?.recipient ?? "") === lc(req.recipient);
  const rewardTokens = q.execution?.intent?.reward?.tokens ?? [];
  try {
    const most = BigInt(req.amount), value = BigInt(tx?.value ?? "0");
    const takes = rewardTokens.map((t) => (lc(t.token) === lc(req.fromToken) ? BigInt(t.amount) : -1n));
    return ok && takes.every((v) => v >= 0n) && takes.reduce((a, b) => a + b, 0n) <= most && value >= 0n && value <= (isNative(req.fromToken) ? most : 0n);
  } catch { return false; } // not a number
}

// Route list check (before the Eco route is shown): the same rule runEco enforces when sending. If Eco's chain list
// can't be loaded right now the route is still shown, and runEco checks it before anything is sent.
export async function ecoQuoteAllowed(q: EcoQuote, req: EcoRequest): Promise<boolean> {
  const portals = await loadEcoPortals();
  if (!portals.size) return true;
  const ok = ecoQuoteOk(q, req, portals.get(req.fromChainId));
  if (!ok) console.info("[FlowFi] Eco route left out by the safety check", { chainId: req.fromChainId, to: q.execution?.transaction?.to });
  return ok;
}

// Returns true once Eco reports the intent filled; false when there's no intent to follow.
export async function runEco(q: EcoQuote, req: EcoRequest, provider: EIP1193Provider, address: string, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<boolean> {
  const tx = q.execution?.transaction;
  const portal = (await loadEcoPortals()).get(req.fromChainId);
  if (!ecoQuoteOk(q, req, portal) || !tx?.to || !tx.data) throw new Error(SAFETY_STOP);
  const rewardTokens = q.execution?.intent?.reward?.tokens ?? [];

  const byId = new Map(chains.map((c) => [c.id, c]));
  const chain = byId.get(req.fromChainId);
  if (!chain) throw new Error("Unknown chain in the Eco route.");
  await switchTo(provider, chain);
  const rpcs = chain.id === ARC_MAINNET_CHAIN_ID ? [rpcUrl(chain)!] : (chain.metamask?.rpcUrls ?? []);
  const pc = rpcs.length ? createPublicClient({ transport: fallback(rpcs.map((u) => http(u))) }) : null;
  const wallet = walletFor(provider, address);
  const expired = () => typeof q.expiresAt === "number" && q.expiresAt * 1000 < Date.now() + 10_000;

  // Approve the Portal for exactly what the intent takes, only if the current allowance is short.
  for (const t of rewardTokens) {
    const need = BigInt(t.amount);
    const have = pc ? await pc.readContract({ address: t.token as `0x${string}`, abi: erc20Abi, functionName: "allowance", args: [address as `0x${string}`, tx.to as `0x${string}`] }).catch(() => 0n) : 0n;
    if (have >= need) continue;
    onUpdate({ text: "Approve the token in your wallet..." });
    const hash = await wallet.sendTransaction({
      chain: null, account: address as `0x${string}`, to: t.token as `0x${string}`,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [tx.to as `0x${string}`, need] }),
    });
    onUpdate({ text: "Approving...", hash, explorer: explorerTx(chain, hash) });
    const r = pc ? await pc.waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null) : null;
    if (r?.status === "reverted") throw new Error("The approval reverted. Nothing was sent.");
  }
  if (expired()) throw new Error("Eco's price expired. Review the routes again.");

  // Track the delivery intent: the quote's intentHash, or the last intent in the route (multi-intent routes).
  const intents = (q.steps ?? []).flatMap((s) => s.intents ?? []).filter((i) => i.intentHash);
  const intentHash = q.intentHash ?? intents[intents.length - 1]?.intentHash;
  onUpdate({ text: "Confirm the transfer in your wallet..." });
  const hash = await wallet.sendTransaction({
    chain: null, account: address as `0x${string}`,
    to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value: BigInt(tx.value ?? "0"),
  });
  onUpdate({ text: "Sending...", hash, explorer: explorerTx(chain, hash), sent: true, ...(intentHash ? { follow: { by: "eco", intent: intentHash } } : {}) });
  const r = pc ? await pc.waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null) : null;
  if (r?.status === "reverted") throw new Error("The transaction reverted. Nothing was sent.");

  if (!intentHash) return false;
  onUpdate({ text: "Waiting for the funds to arrive...", hash, explorer: explorerTx(chain, hash) });
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    await new Promise((res) => setTimeout(res, 4000));
    const s = await fetch(`/api/eco/v1/intents/status?intentHash=${intentHash}`).then((x) => x.json()).catch(() => null);
    const st = String(s?.results?.[0]?.status ?? "").toLowerCase();
    if (st === "filled" || st === "settled") return true;
    if (st === "refunded") throw new Error("Eco refunded the transfer to your wallet.");
    if (st === "failed" || st === "expired" || st === "refundable") throw new Error("Eco could not complete the transfer. Your funds can be refunded to your wallet.");
  }
  throw new Error("Still processing. Check your wallet on the destination chain in a few minutes.");
}
