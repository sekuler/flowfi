import { createPublicClient, createWalletClient, custom, defineChain, encodeFunctionData, erc20Abi, fallback, http, type EIP1193Provider } from "viem";
import { createClient, executeRoute, type Route, type RouteExtended } from "@lifi/sdk";
import { EthereumProvider } from "@lifi/sdk-provider-ethereum";
import { SolanaProvider } from "@lifi/sdk-provider-solana";
import { BitcoinProvider } from "@lifi/sdk-provider-bitcoin";
import { getSolanaWallet, bitcoinWalletClient } from "./multiWallets";
import { trackLifiRoute } from "../txTracking";
import { ARC_MAINNET_CHAIN_ID } from "../chains";

// Sends the route picked in FlowFi's own bridge list (AnyRouteBridge).
// Safety: every transaction must go to a contract the source itself publishes for that chain
// (LI.FI's diamond, Relay's router/approval/depository contracts). Anything else is stopped before the wallet sees it.
// Token approvals are checked the same way: the token must be the one being sent and the spender a known contract.

export type ChainMeta = { id: number; name: string; chainType?: string; metamask?: { chainId?: string; chainName?: string; nativeCurrency?: { name: string; symbol: string; decimals: number }; rpcUrls?: string[]; blockExplorerUrls?: string[] } };
export type ExecUpdate = { text: string; hash?: string; explorer?: string };

const APPROVE_SELECTOR = "0x095ea7b3";
const lc = (s: string) => s.toLowerCase();
const SAFETY_STOP = "This route didn't pass our safety check. Nothing was sent. Please pick another route.";

function rpcUrl(chain?: ChainMeta) {
  if (chain?.id === ARC_MAINNET_CHAIN_ID) return `${window.location.origin}/api/rpc-proxy?network=mainnet`;
  return chain?.metamask?.rpcUrls?.[0];
}
export function explorerTx(chain: ChainMeta | undefined, hash: string) {
  const base = chain?.metamask?.blockExplorerUrls?.[0];
  return base ? `${base.replace(/\/+$/, "")}/tx/${hash}` : undefined;
}

// ---------- known contracts ----------

let lifiDiamonds: Promise<Set<string>> | null = null;
function loadLifiDiamonds(): Promise<Set<string>> {
  lifiDiamonds ??= fetch("/api/lifi-proxy/chains?chainTypes=EVM").then((r) => r.json())
    .then((d) => new Set<string>((d?.chains ?? []).map((c: { diamondAddress?: string }) => c.diamondAddress).filter(Boolean).map(lc)))
    .catch(() => { lifiDiamonds = null; return new Set<string>(); });
  return lifiDiamonds;
}

let relayChains: Promise<Map<number, Set<string>>> | null = null;
function collectAddresses(v: unknown, out: Set<string>) {
  if (typeof v === "string") { if (/^0x[0-9a-fA-F]{40}$/.test(v)) out.add(lc(v)); return; }
  if (Array.isArray(v)) { v.forEach((x) => collectAddresses(x, out)); return; }
  if (v && typeof v === "object") Object.values(v).forEach((x) => collectAddresses(x, out));
}
// Relay's own chain list: its contracts (router, approval proxy, receiver, ...), depository and solver addresses per chain.
function loadRelayContracts(): Promise<Map<number, Set<string>>> {
  relayChains ??= fetch("/api/relay/chains").then((r) => r.json()).then((d) => {
    const m = new Map<number, Set<string>>();
    for (const c of d?.chains ?? []) {
      const s = new Set<string>();
      collectAddresses(c?.contracts, s);
      collectAddresses(c?.protocol, s);
      collectAddresses(c?.solverAddresses, s);
      m.set(Number(c?.id), s);
    }
    return m;
  }).catch(() => { relayChains = null; return new Map<number, Set<string>>(); });
  return relayChains;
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

// Solana RPC for LI.FI's SDK (same setting the widget uses); Arc through FlowFi's own proxy.
export function lifiRpcUrls(): Record<number, string[]> {
  const urls: Record<number, string[]> = { [ARC_MAINNET_CHAIN_ID]: [`${window.location.origin}/api/rpc-proxy?network=mainnet`] };
  const sol = import.meta.env.VITE_SOLANA_RPC as string | undefined;
  if (sol) urls[1151111081099710] = [sol];
  return urls;
}

// EVM wallet: the app's connected wallet. Solana/Bitcoin: the wallets connected in the bridge form (multiWallets.ts).
export async function runLifi(route: Route, evm: { provider: EIP1193Provider; address: string } | null, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<RouteExtended> {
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
        const data = (tx.data ?? "").toLowerCase();
        const spender = data.startsWith(APPROVE_SELECTOR) ? `0x${data.slice(34, 74)}` : "";
        if (to !== fromToken || !diamonds.has(spender)) throw new Error(SAFETY_STOP);
      } else if (!diamonds.has(to)) {
        throw new Error(SAFETY_STOP);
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
        onUpdate({ text, hash, explorer: link ?? (hash ? explorerTx(c, hash) : undefined) });
      }
    },
  });
  // FlowFi's own volume counter (EVM txs are also seen by the wallet wrapper; the server counts each hash once).
  trackLifiRoute(done);
  return done;
}

// ---------- Relay ----------

type RelayItem = { status?: string; data?: { to?: string; data?: string; value?: string; chainId?: number }; check?: { endpoint?: string } };
type RelayStep = { id?: string; kind?: string; items?: RelayItem[]; data?: RelayItem["data"]; status?: string; check?: RelayItem["check"] };

export async function freshRelayQuote(body: Record<string, unknown>) {
  const r = await fetch("/api/relay/quote/v3", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.steps) throw new Error(d?.message ? `Relay: ${d.message}` : "Relay could not quote this right now.");
  return d as { steps: RelayStep[]; details?: { currencyOut?: { amount?: string } } };
}

// Returns true once Relay confirms delivery; false when Relay gives no status to follow.
export async function runRelay(quote: { steps: RelayStep[] }, fromToken: string, provider: EIP1193Provider, address: string, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<boolean> {
  const known = await loadRelayContracts();
  const byId = new Map(chains.map((c) => [c.id, c]));
  let statusEndpoint: string | undefined;
  let lastHash: string | undefined;
  let lastChain: ChainMeta | undefined;

  for (const step of quote.steps) {
    // Newer responses put the transaction on the step itself, older ones inside items[].
    const items: RelayItem[] = step.items ?? (step.data ? [{ status: step.status, data: step.data, check: step.check }] : []);
    for (const item of items) {
      if (item.status === "complete") continue;
      if (step.kind !== "transaction" || !item.data?.to || !item.data.chainId) throw new Error("This Relay route needs a signature step FlowFi doesn't support yet. Pick another route.");
      const { to, data = "0x", value = "0", chainId } = item.data;
      const allowed = known.get(chainId);
      if (!allowed?.size) throw new Error(SAFETY_STOP);
      const isApprove = data.toLowerCase().startsWith(APPROVE_SELECTOR);
      if (isApprove) {
        const spender = `0x${data.toLowerCase().slice(34, 74)}`;
        if (lc(to) !== lc(fromToken) || !allowed.has(spender)) throw new Error(SAFETY_STOP);
      } else if (!allowed.has(lc(to))) {
        throw new Error(SAFETY_STOP);
      }

      const chain = byId.get(chainId);
      if (!chain) throw new Error("Unknown chain in the Relay route.");
      await switchTo(provider, chain);
      onUpdate({ text: isApprove ? "Approve the token in your wallet..." : "Confirm the transfer in your wallet..." });
      const hash = await walletFor(provider, address).sendTransaction({
        chain: null, account: address as `0x${string}`,
        to: to as `0x${string}`, data: data as `0x${string}`, value: BigInt(value),
      });
      lastHash = hash; lastChain = chain;
      onUpdate({ text: isApprove ? "Approving..." : "Sending...", hash, explorer: explorerTx(chain, hash) });
      // Every RPC LI.FI lists for this chain, with fallback (Arc: FlowFi's own proxy).
      const rpcs = chain.id === ARC_MAINNET_CHAIN_ID ? [rpcUrl(chain)!] : (chain.metamask?.rpcUrls ?? []);
      if (rpcs.length) {
        const r = await createPublicClient({ transport: fallback(rpcs.map((u) => http(u))) }).waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null);
        if (r?.status === "reverted") throw new Error("The transaction reverted. Nothing was sent.");
      }
      if (item.check?.endpoint) statusEndpoint = item.check.endpoint;
    }
  }

  // Follow the transfer until Relay says it's delivered (or failed), up to 15 minutes.
  if (!statusEndpoint) return false;
  const done = { text: "Waiting for the funds to arrive...", hash: lastHash, explorer: lastHash ? explorerTx(lastChain, lastHash) : undefined };
  onUpdate(done);
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 4000));
    const s = await fetch(`/api/relay${statusEndpoint}`).then((r) => r.json()).catch(() => null);
    const st = String(s?.status ?? "").toLowerCase();
    if (st === "success") return true;
    if (st === "failure" || st === "refund") throw new Error(st === "refund" ? "Relay refunded the transfer to your wallet." : "Relay could not complete the transfer.");
  }
  throw new Error("Still processing. Check your wallet on the destination chain in a few minutes.");
}

// ---------- Eco Routes (API v1, docs.eco.com/routes/integrate/api) ----------

export type EcoQuote = {
  id?: string; expiresAt?: number; intentHash?: string | null;
  source?: { chainId?: number; token?: string; amount?: string; funder?: string };
  destination?: { chainId?: number; token?: string; amountOut?: string; minAmountOut?: string; recipient?: string };
  steps?: { intents?: { intentHash?: string | null; role?: string }[] }[];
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

export async function freshEcoQuote(r: EcoRequest): Promise<EcoQuote> {
  const res = await fetch("/api/eco/v1/quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ecoBody(r)) });
  const d = await res.json().catch(() => null);
  if (!res.ok || !d?.execution?.transaction) throw new Error("Eco could not quote this right now.");
  return d as EcoQuote;
}

// Eco's own chain list: the Portal contract each live chain uses.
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

// Returns true once Eco reports the intent filled; false when there's no intent to follow.
export async function runEco(q: EcoQuote, req: EcoRequest, provider: EIP1193Provider, address: string, chains: ChainMeta[], onUpdate: (u: ExecUpdate) => void): Promise<boolean> {
  const tx = q.execution?.transaction;
  const portal = (await loadEcoPortals()).get(req.fromChainId);
  // The quote must be exactly what was asked (chains, tokens, amount, wallets) and the transaction must go to Eco's Portal.
  const ok = !!tx && !!portal && tx.type === "evm" && tx.chainId === req.fromChainId && !!tx.to && lc(tx.to) === portal && !!tx.data
    && q.source?.chainId === req.fromChainId && lc(q.source?.token ?? "") === lc(req.fromToken) && q.source?.amount === req.amount
    && lc(q.source?.funder ?? "") === lc(req.funder)
    && q.destination?.chainId === req.toChainId && lc(q.destination?.token ?? "") === lc(req.toToken) && lc(q.destination?.recipient ?? "") === lc(req.recipient);
  if (!ok || !tx?.to || !tx.data) throw new Error(SAFETY_STOP);
  const rewardTokens = q.execution?.intent?.reward?.tokens ?? [];
  if (rewardTokens.some((t) => lc(t.token) !== lc(req.fromToken))) throw new Error(SAFETY_STOP);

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

  onUpdate({ text: "Confirm the transfer in your wallet..." });
  const hash = await wallet.sendTransaction({
    chain: null, account: address as `0x${string}`,
    to: tx.to as `0x${string}`, data: tx.data as `0x${string}`, value: BigInt(tx.value ?? "0"),
  });
  onUpdate({ text: "Sending...", hash, explorer: explorerTx(chain, hash) });
  const r = pc ? await pc.waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null) : null;
  if (r?.status === "reverted") throw new Error("The transaction reverted. Nothing was sent.");

  // Track the delivery intent: the quote's intentHash, or the last intent in the route (multi-intent routes).
  const intents = (q.steps ?? []).flatMap((s) => s.intents ?? []).filter((i) => i.intentHash);
  const intentHash = q.intentHash ?? intents[intents.length - 1]?.intentHash;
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
