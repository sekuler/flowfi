import { useEffect, useMemo, useRef, useState } from "react";
import { formatUnits, parseUnits, type EIP1193Provider } from "viem";
import { balancesOf } from "./lifiRead";
import { ArrowDown, ArrowLeftRight, Check, ChevronDown, ChevronRight, Clock, Fuel, RefreshCw, Receipt, Search, X } from "lucide-react";
import { useIsMobile } from "../useIsMobile";
import { TOKEN_LOGO } from "./TokenIcon";
import FlowFiMark from "./FlowFiMark";
import OnTop from "./OnTop";
import type { Route } from "@lifi/sdk";
import { NothingSent, runLifi, runRelay, runRelayFrom, relayBody, relayMixedAllowed, freshRelayQuote, type RelayQuote, runEco, freshEcoQuote, askEco, estimateEcoGas, lifiRouteAllowed, relayQuoteAllowed, ecoQuoteAllowed, type ChainMeta, type ExecUpdate, type EcoRequest, type EcoQuote } from "./bridgeExec";
import { useSolanaWallet, useBitcoinWallet, listSolanaWallets, listBitcoinWallets, connectSolana, connectBitcoin, disconnectSolana, disconnectBitcoin, bitcoinWalletClient, type WalletOption } from "./multiWallets";
import { ARC_MAINNET_CHAIN_ID } from "../chains";
import { SOURCE_CHAINS } from "./cctpSourceChains";
import { BITCOIN, SOLANA, type RelayDeposit } from "./relaySafety";
import { trackRelay } from "../txTracking";
import { arriveActivity, dropActivity, lastMoveAt, moveActivity, noteActivity, shortAmount, type Touched } from "../activity";
import { flowfiRouteQuote, runFlowfiRoute, type FlowfiRouteQuote } from "./flowfiRoute";
import { gasReserve } from "./gasReserve";
import { linksOf, type Chat } from "./copilotDeal";
import { useMoveNews, type OnMove } from "./flowmap/watchSends";

// FlowFi's own "Any token" bridge screen (Bridge page, "Any token" tab).
// Chain + token pickers, balance, amount, one route list (LI.FI's routes + a direct Relay quote) and sending.
// Chains and tokens come from LI.FI's list through FlowFi's server (/api/lifi-proxy): EVM chains, Solana and Bitcoin.
// EVM uses the app's connected wallet; Solana and Bitcoin wallets are connected here (multiWallets.ts).
// Relay is asked only for EVM <-> EVM; routes touching Solana or Bitcoin come from LI.FI.

const BLUE = "#3D5AF1";
const INK = "#16151C";
const MUTED = "#5E5B6B";
const LINE = "#E7E4DD";
const NATIVE = "0x0000000000000000000000000000000000000000";
const ARC_USDC = "0x3600000000000000000000000000000000000000";
const SLOW_SECS = 5 * 60;

export type BChain = ChainMeta & { logoURI?: string; nativeToken?: { address?: string }; mainnet?: boolean };

// Test networks (LI.FI marks them mainnet: false; names as a backup check) are listed apart, at the very bottom,
// so nobody sends real funds toward a testnet by mistake.
const isTestnet = (c: BChain) => c.mainnet === false || /testnet|sepolia|goerli|holesky|devnet/i.test(c.name);

type VmType = "EVM" | "SVM" | "UTXO";
// Relay and Eco want an address with every quote. Until a wallet is connected they are asked with these well-known burn
// addresses, so everybody sees all prices. Sending needs the user's own wallets and a new quote made for them (send()).
const SAMPLE: Record<VmType, string> = {
  EVM: "0x000000000000000000000000000000000000dEaD",
  SVM: "1nc1nerator11111111111111111111111111111111",
  UTXO: "1BitcoinEaterAddressDontSendf59kuE",
};
const VM_NAME: Record<VmType, string> = { EVM: "EVM", SVM: "Solana", UTXO: "Bitcoin" };
export type BToken = { address: string; symbol: string; name?: string; decimals: number; logoURI?: string; priceUSD?: string; volumeUSD24H?: number | null; verificationStatus?: string; chainId: number };

const tokenCache = new Map<number, BToken[]>();

// Circle's own tokens on Arc get Circle's official logos (the same ones used across FlowFi),
// matched by their Arc contract address only, so a look-alike token never gets an official logo.
const ARC_OFFICIAL_LOGO: Record<string, string> = {
  "0x3600000000000000000000000000000000000000": TOKEN_LOGO.USDC,
  "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1": TOKEN_LOGO.EURC,
  "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": TOKEN_LOGO.CIRBTC,
  "0x8a5d989bbb96929f689b0200f435f53da42bf490": TOKEN_LOGO.USYC,
};
// The same for two of Robinhood Chain's: USDG by Paxos and Robinhood's NVIDIA stock token, as on the map on Home.
const RH_LOGO: Record<string, string> = {
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168": "/logos/usdg.png",
  "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec": "/logos/nvda.png",
};

// Circle's EURC and cirBTC on other networks (the addresses Gateway uses, GatewayMainnet.tsx).
const CIRCLE_LOGO: Record<string, string> = {
  "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42": TOKEN_LOGO.EURC, // Base
  "0x1abaea1f7c830bd89acc67ec4af516284b1bc33c": TOKEN_LOGO.EURC, // Ethereum
  "0xc891eb4cbdeff6e073e859e987815ed1505c2acd": TOKEN_LOGO.EURC, // Avalanche
  "0x1c60ba0a0ed1019e8eb035e6daf4155a5ce2380b": TOKEN_LOGO.EURC, // World Chain
  "0x72dfb2e44f59c5ad2bafe84314e5b99a7cd5075e": TOKEN_LOGO.CIRBTC, // Ethereum
};

async function loadTokens(chainId: number): Promise<BToken[]> {
  const hit = tokenCache.get(chainId);
  if (hit) return hit;
  // Same list settings the LI.FI widget uses: most traded first (24h volume), dust-priced tokens left out.
  const r = await fetch(`/api/lifi-proxy/tokens?chains=${chainId}&chainTypes=EVM,SVM,UTXO&orderBy=volumeUSD24H&extended=true&limit=1100&minPriceUSD=0.000001`);
  const d = await r.json();
  const list: BToken[] = (d?.tokens?.[chainId] ?? [])
    .filter((t: BToken & { verificationStatus?: string }) => t.verificationStatus !== "flagged")
    .map((t: BToken) => {
      const official = (chainId === ARC_MAINNET_CHAIN_ID ? ARC_OFFICIAL_LOGO : chainId === 4663 ? RH_LOGO : {})[t.address.toLowerCase()]
        ?? CIRCLE_LOGO[t.address.toLowerCase()] ?? (SOURCE_CHAINS.some((c) => c.chain.id === chainId && same(c.usdc, t.address)) ? TOKEN_LOGO.USDC : undefined); // native USDC
      return { ...t, chainId, ...(official ? { logoURI: official } : {}) };
    });
  // The chain's own coin (ETH, etc.) always first.
  list.sort((a, b) => Number(same(b.address, NATIVE)) - Number(same(a.address, NATIVE)));
  tokenCache.set(chainId, list);
  return list;
}

export type RouteRow = { id: string; source: "lifi" | "relay" | "eco" | "flowfi"; name: string; logo?: string; out: bigint; minOut?: bigint; gasUsd?: number; feesUsd?: number; steps?: { name: string; logo?: string }[]; secs?: number; tools: string[]; raw: unknown };

// A dollar amount from an API field that may come as a number or a numeric string.
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

type LifiStep = { tool?: string; toolDetails?: { key?: string; name?: string; logoURI?: string }; estimate?: { executionDuration?: number; feeCosts?: { amountUSD?: string }[]; approvalAddress?: string } };
type LifiRoute = { id: string; toAmount: string; toAmountMin?: string; gasCostUSD?: string; steps: LifiStep[] };

let relayLogo: string | undefined; // taken from LI.FI's own Relay entry, so we never guess an image URL
// Also loaded from LI.FI's tool list once, so the logo shows even when LI.FI has no Relay route of its own.
let relayLogoLoad: Promise<void> | null = null;
function loadRelayLogo() {
  relayLogoLoad ??= fetch("/api/lifi-proxy/tools").then((r) => r.json()).then((d) => {
    const t = (d?.bridges ?? []).find((b: { key?: string; logoURI?: string }) => (b.key ?? "").toLowerCase().startsWith("relay") && b.logoURI);
    if (t && !relayLogo) relayLogo = t.logoURI;
  }).catch(() => { relayLogoLoad = null; });
  return relayLogoLoad;
}

async function lifiRoutes(from: BToken, to: BToken, amountIn: bigint, address: string | undefined, toAddress: string | undefined, signal: AbortSignal): Promise<RouteRow[]> {
  try {
    const r = await fetch("/api/lifi-proxy/advanced/routes", {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", "x-lifi-integrator": "flowfi" },
      body: JSON.stringify({
        fromChainId: from.chainId, toChainId: to.chainId,
        fromTokenAddress: from.address, toTokenAddress: to.address,
        fromAmount: amountIn.toString(),
        ...(address ? { fromAddress: address } : {}),
        ...(toAddress ? { toAddress } : {}),
        options: { integrator: "flowfi", order: "CHEAPEST", slippage: 0.005 },
      }),
    });
    const d = await r.json();
    const all: LifiRoute[] = Array.isArray(d?.routes) ? d.routes : [];
    // Routes that wouldn't pass the check at send time aren't shown at all (bridgeExec.ts).
    const allowed = await Promise.all(all.map((rt) => lifiRouteAllowed(rt)));
    const list = all.filter((_, i) => allowed[i]);
    return list.map((rt) => {
      // LI.FI names its Relay tool slightly differently in places, so tool, key and display name are all checked.
      const isRelay = (s: LifiStep) => [s.tool, s.toolDetails?.key, s.toolDetails?.name].some((v) => (v ?? "").toLowerCase().startsWith("relay"));
      const tools = rt.steps.map((s) => (isRelay(s) ? "relay" : (s.tool ?? s.toolDetails?.key ?? "").toLowerCase()));
      const relayStep = rt.steps.find(isRelay);
      if (relayStep?.toolDetails?.logoURI) relayLogo = relayStep.toolDetails.logoURI;
      return {
        id: `lifi:${rt.id}`, source: "lifi" as const,
        name: rt.steps.map((s) => s.toolDetails?.name).filter(Boolean).join(" + ") || "LI.FI",
        logo: rt.steps[0]?.toolDetails?.logoURI,
        out: BigInt(rt.toAmount),
        minOut: rt.toAmountMin ? BigInt(rt.toAmountMin) : undefined,
        gasUsd: rt.gasCostUSD !== undefined && Number.isFinite(Number(rt.gasCostUSD)) ? Number(rt.gasCostUSD) : undefined,
        secs: rt.steps.reduce((t, s) => t + (s.estimate?.executionDuration ?? 0), 0),
        // Fees LI.FI lists for the route's steps (bridge/protocol fees and LI.FI's own), in $.
        feesUsd: rt.steps.reduce((t, st) => t + (st.estimate?.feeCosts ?? []).reduce((a, f) => a + (num(f.amountUSD) ?? 0), 0), 0),
        steps: rt.steps.map((st) => ({ name: st.toolDetails?.name ?? st.tool ?? "", logo: st.toolDetails?.logoURI })),
        tools, raw: rt,
      };
    });
  } catch { return []; }
}

/** Relay takes these directly. Every other chain that isn't EVM goes through LI.FI. */
const RELAY_OTHER = new Set([SOLANA, BITCOIN]);
const relayTakes = (chainId: number, type: VmType) => type === "EVM" || RELAY_OTHER.has(chainId);
const relayAsk = (from: BToken, to: BToken, amountIn: bigint, user: string, recipient: string): RelayDeposit =>
  ({ user, recipient, fromChainId: from.chainId, toChainId: to.chainId, fromToken: from.address, toToken: to.address, amountIn });
/** Relay needs the public key of a "3..." address. Without it those keep LI.FI's routes. */
const btcKey = async (d: RelayDeposit) => (d.fromChainId === BITCOIN && /^3/.test(d.user) ? ((await bitcoinWalletClient().catch(() => null))?.account as { publicKey?: string } | undefined)?.publicKey : undefined);

/** `priceOnly`: asked with a SAMPLE address, so there is a price to show but nothing that could be sent. */
async function relayQuote(ask: RelayDeposit, signal: AbortSignal, priceOnly = false): Promise<RouteRow | null> {
  try {
    const mixed = RELAY_OTHER.has(ask.fromChainId) || RELAY_OTHER.has(ask.toChainId);
    const r = await fetch("/api/relay/quote/v3", {
      method: "POST", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(relayBody(ask, await btcKey(ask))),
    });
    const d = await r.json();
    const amt = d?.details?.currencyOut?.amount;
    if (!r.ok || typeof amt !== "string") return null;
    // A quote that wouldn't pass the check at send time isn't shown at all (bridgeExec.ts / relaySafety.ts).
    if (!priceOnly && !(await (mixed ? relayMixedAllowed(d as RelayQuote, ask) : relayQuoteAllowed(d, ask)))) return null;
    return {
      id: "relay", source: "relay", name: "Relay", logo: relayLogo,
      out: BigInt(amt),
      minOut: typeof d?.details?.currencyOut?.minimumAmount === "string" ? BigInt(d.details.currencyOut.minimumAmount) : undefined,
      // Relay's estimate starts when the deposit has confirmed, which takes Bitcoin a while. LI.FI gives the same route 20 minutes.
      secs: typeof d?.details?.timeEstimate === "number" ? d.details.timeEstimate + (ask.fromChainId === BITCOIN ? 1200 : 0) : undefined,
      // Relay v3: the user's own origin-chain gas is the top-level originGas; Relay's costs are in fees.*.
      gasUsd: num(d?.originGas?.usd) ?? num(d?.originGas?.amountUsd),
      feesUsd: (() => {
        const parts = ["execution", "swap", "platform", "app"].map((k) => num(d?.fees?.[k]?.usd) ?? num(d?.fees?.[k]?.amountUsd)).filter((v): v is number => v !== undefined);
        return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined; // unknown, not "0", if Relay sends none
      })(),
      steps: [{ name: "Relay" }],
      tools: ["relay"], raw: d,
    };
  } catch { return null; }
}

// Eco Routes: direct quote (EVM <-> EVM). Logo: public/logos/eco.jpg (letter badge if the file is missing).
const ECO_LOGO = "/logos/eco.jpg";
// Eco v1 quote (docs.eco.com/routes-api/v1/quotes): time = steps[].estimatedDurationSec; fees[] = { amount (base units),
// token { chainId, address, decimals } }. No USD in the response, so a fee is priced with LI.FI's price of the same token
// (the token being sent or received); if any fee can't be priced, the fee stays unknown ("—") instead of a guess.
async function ecoQuote(req: EcoRequest, priced: BToken[], signal: AbortSignal): Promise<RouteRow | null> {
  try {
    const d = await askEco(req, signal);
    const amt = d?.destination?.amountOut;
    if (!d || typeof amt !== "string") return null;
    // A quote that wouldn't pass the check at send time isn't shown at all (bridgeExec.ts).
    if (!(await ecoQuoteAllowed(d, req))) return null;
    return {
      id: "eco", source: "eco", name: "Eco", logo: ECO_LOGO,
      out: BigInt(amt),
      minOut: typeof d?.destination?.minAmountOut === "string" ? BigInt(d.destination.minAmountOut) : undefined,
      secs: (() => {
        const t = (Array.isArray(d?.steps) ? d.steps : []).map((st: { estimatedDurationSec?: unknown }) => st?.estimatedDurationSec).filter((v: unknown): v is number => typeof v === "number");
        return t.length ? t.reduce((a: number, b: number) => a + b, 0) : undefined;
      })(),
      feesUsd: (() => {
        const fees: { amount?: string; token?: { chainId?: number; address?: string; decimals?: number | null } }[] = Array.isArray(d?.fees) ? d.fees : [];
        let total = 0;
        for (const f of fees) {
          const t = priced.find((x) => x.chainId === f.token?.chainId && same(x.address, f.token?.address ?? ""));
          const px = num(t?.priceUSD);
          const dec = typeof f.token?.decimals === "number" ? f.token.decimals : t?.decimals;
          if (!t || px === undefined || dec === undefined || typeof f.amount !== "string") return undefined;
          total += Number(formatUnits(BigInt(f.amount), dec)) * px;
        }
        return total;
      })(),
      steps: [{ name: "Eco", logo: ECO_LOGO }],
      tools: ["eco"], raw: d,
    };
  } catch { return null; }
}

// 25/50% and MAX amounts: at most 6 decimals, rounded down, so the box stays readable and never exceeds the balance.
function trimAmt(v: bigint, decimals: number) {
  const s = formatUnits(v, decimals);
  const [w, f = ""] = s.split(".");
  const t = f.slice(0, 6).replace(/0+$/, "");
  return t ? `${w}.${t}` : w === "0" ? s : w; // smaller than that: all of it
}
const amtSize = (a: string) => (a.length > 14 ? 20 : a.length > 10 ? 24 : 30);

function fmtTime(s: number) {
  if (s < 60) return `${Math.max(1, Math.round(s))}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${Math.round(s / 3600)}h`;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function fmt(v: bigint, decimals: number) {
  const n = Number(formatUnits(v, decimals));
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1 ? 4 : 6 });
}

// FlowFi Route (Arc -> Arc only): FlowFi's own onchain router, see flowfiRoute.ts. Shown with the FlowFi mark.
const FLOWFI_ROUTE = "FlowFi";
async function flowfiRow(from: BToken, to: BToken, amountIn: bigint): Promise<RouteRow | null> {
  if (from.chainId !== ARC_MAINNET_CHAIN_ID || to.chainId !== ARC_MAINNET_CHAIN_ID) return null;
  // The route is run onchain before it is shown (see flowfiRoute.ts), which takes a few seconds; past 8s the list
  // is shown without it rather than kept waiting.
  const q = await Promise.race([
    flowfiRouteQuote(from, to, amountIn).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 8000)),
  ]);
  if (!q) return null;
  return {
    id: "flowfi", source: "flowfi", name: FLOWFI_ROUTE,
    out: q.out, minOut: (q.out * 995n) / 1000n,
    feesUsd: 0, // FlowFi adds no fee of its own
    gasUsd: q.gasUsd, // estimated, see flowfiRoute.ts
    secs: 0, // one transaction on Arc, shown as "instant" like the other Arc routes
    steps: [{ name: FLOWFI_ROUTE }],
    tools: ["flowfi"], raw: q,
  };
}

function Logo({ src, alt, size }: { src?: string; alt: string; size: number }) {
  const [bad, setBad] = useState(false);
  if (alt === FLOWFI_ROUTE) return <span style={{ display: "inline-flex", flexShrink: 0 }}><FlowFiMark size={size} /></span>;
  if (!src || bad) return <span style={{ width: size, height: size, borderRadius: 999, background: "#E3E8FD", color: BLUE, fontSize: size * 0.45, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{alt.charAt(0)}</span>;
  return <img src={src} alt="" width={size} height={size} onError={() => setBad(true)} style={{ borderRadius: 999, flexShrink: 0 }} />;
}

// Filled from outside: Copilot ("bridge 2 USDC from Base to Arc") and the "Bridge into" token strip.
// `n` changes on every new fill, so the same fill twice still applies.
export type BridgePrefill = { fromChainId: number; fromToken: string; amount: string; n: number; /** Without these: USDC on Arc. */ toChainId?: number; toToken?: string };
export type BridgeToPick = { address: string; from?: string; n: number }; // Arc token addresses; `from` also sets the source
// Starting pair. Bridge: Base USDC -> Arc USDC. Swap page: Arc USDC -> Arc EURC.
export type PairDefaults = { fromChainId: number; fromToken: string; toChainId: number; toToken: string };
const BRIDGE_DEFAULTS: PairDefaults = { fromChainId: 8453, fromToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", toChainId: 5042, toToken: "0x3600000000000000000000000000000000000000" };

// `onMove` and `onNoToken` (a token of the prefill isn't in the lists) are for the map on Home, see NativeCctpBridge.tsx.
// `title` names the screen and its verbs ("Bridge" or "Swap"); `defaults` is the starting pair.
export default function AnyRouteBridge({ address, provider, prefill, toPick, onConnect, title = "Bridge", defaults = BRIDGE_DEFAULTS, onMove, onNoToken, chat: Card }: { address?: string; provider?: EIP1193Provider; prefill?: BridgePrefill | null; toPick?: BridgeToPick | null; onConnect?: () => void; title?: "Bridge" | "Swap"; defaults?: PairDefaults; onMove?: OnMove; onNoToken?: () => void; chat?: Chat }) {
  const verbing = title === "Swap" ? "Swapping" : "Bridging";
  const [chains, setChains] = useState<BChain[]>([]);
  const [fromChain, setFromChain] = useState(defaults.fromChainId);
  const [toChain, setToChain] = useState(defaults.toChainId);
  const [fromToken, setFromToken] = useState<BToken | null>(null);
  const [toToken, setToToken] = useState<BToken | null>(null);
  const [amount, setAmount] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const filled = useRef<string | null>(null); // the amount as it was filled in from outside, see maxSend below
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const [step, setStep] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [status, setStatus] = useState<ExecUpdate | null>(null);
  // The transfer screen (shown in place of the form while sending and after): progress lines and the result.
  const [log, setLog] = useState<ExecUpdate[]>([]);
  const [result, setResult] = useState<{ token: BToken; chain?: BChain; amount: bigint; final: boolean; srcLink?: string; dstLink?: string; to: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useMoveNews(onMove, step, () => (result ? { got: result.final ? formatUnits(result.amount, result.token.decimals) : undefined, arrived: result.final } : {}));
  const [tick, setTick] = useState(0); // bumped after a transfer so balance and routes reload

  useEffect(() => {
    fetch("/api/lifi-proxy/chains?chainTypes=EVM,SVM,UTXO").then((r) => r.json())
      .then((d) => setChains(Array.isArray(d?.chains) ? d.chains : []))
      .catch(() => setChains([]));
  }, []);

  // Starting pair (see `defaults`).
  useEffect(() => {
    loadTokens(defaults.fromChainId).then((l) => setFromToken((t) => t ?? l.find((x) => same(x.address, defaults.fromToken)) ?? null)).catch(() => {});
    loadTokens(defaults.toChainId).then((l) => setToToken((t) => t ?? l.find((x) => same(x.address, defaults.toToken)) ?? null)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!prefill) return;
    let stop = false;
    Promise.all([loadTokens(prefill.fromChainId), loadTokens(prefill.toChainId ?? ARC_MAINNET_CHAIN_ID)]).then(([src, dst]) => {
      if (stop) return;
      const f = src.find((x) => same(x.address, prefill.fromToken));
      const t = dst.find((x) => same(x.address, prefill.toToken ?? ARC_USDC));
      if (onNoToken && (!f || !t)) { onNoToken(); return; }
      if (f) { setFromChain(f.chainId); setFromToken(f); }
      if (t) { setToChain(t.chainId); setToToken(t); }
      filled.current = prefill.amount;
      setAmount(prefill.amount);
    }).catch(() => { if (!stop) onNoToken?.(); });
    return () => { stop = true; };
  }, [prefill?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toPick) return;
    let stop = false;
    loadTokens(ARC_MAINNET_CHAIN_ID).then((arc) => {
      const t = arc.find((x) => same(x.address, toPick.address));
      const f = toPick.from ? arc.find((x) => same(x.address, toPick.from!)) : undefined;
      if (!stop && t) { setToChain(t.chainId); setToToken(t); }
      if (!stop && f) { setFromChain(f.chainId); setFromToken(f); }
    }).catch(() => {});
    return () => { stop = true; };
  }, [toPick?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  const chainById = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains]);
  const fromC = chainById.get(fromChain);
  const toC = chainById.get(toChain);

  // Which wallet signs (source chain) and which receives (destination chain).
  const solW = useSolanaWallet();
  const btcW = useBitcoinWallet();
  const [walletModal, setWalletModal] = useState<VmType | null>(null);
  const typeOf = (id: number): VmType => (chainById.get(id)?.chainType as VmType) ?? "EVM";
  const addrFor = (t: VmType) => (t === "SVM" ? solW.address : t === "UTXO" ? btcW.address : address) ?? undefined;
  const fromType = typeOf(fromChain);
  const toType = typeOf(toChain);
  const fromAddr = addrFor(fromType);
  const toAddr = addrFor(toType);

  // Balance of the "from" token in the connected wallet (LI.FI SDK, same as the widget).
  useEffect(() => {
    setBalance(null);
    if (!fromAddr || !fromToken) return;
    let stop = false;
    balancesOf(fromAddr, [fromToken])
      .then((b) => { if (!stop) setBalance(b[fromToken.address.toLowerCase()] ?? 0n); })
      .catch(() => {});
    return () => { stop = true; };
  }, [fromAddr, fromToken, tick]);

  let amountIn = 0n;
  try { amountIn = fromToken && amount ? parseUnits(amount, fromToken.decimals) : 0n; } catch { amountIn = 0n; }
  const usdIn = fromToken?.priceUSD && amountIn > 0n ? Number(formatUnits(amountIn, fromToken.decimals)) * Number(fromToken.priceUSD) : null;
  const tooMuch = balance !== null && amountIn > balance;
  // Same coin on both sides (e.g. USDC -> USDC): the received side is priced with the sent side's price,
  // so two price feeds for the same coin don't show up as a fake gain or loss (5 -> 5 = 0%).
  const sameAsset = !!fromToken && !!toToken && fromToken.symbol === toToken.symbol;
  const toPx = sameAsset ? fromToken?.priceUSD : toToken?.priceUSD;

  // What MAX/% are based on: the full balance, minus a gas reserve when it's the chain's own coin.
  const isNative = !!fromToken && !!fromC?.nativeToken?.address && same(fromToken.address, fromC.nativeToken.address);
  const [reserve, setReserve] = useState(0n);
  useEffect(() => {
    setReserve(0n);
    if (!isNative) return;
    let stop = false;
    gasReserve(fromChain).then((r) => { if (!stop) setReserve(r); }).catch(() => {});
    return () => { stop = true; };
  }, [isNative, fromChain]);
  const maxSend = balance === null ? null : balance > reserve ? balance - reserve : 0n;
  // An amount filled in from the map is the whole balance: it is lowered to what MAX would give, until the user types.
  useEffect(() => {
    if (!onMove || filled.current === null || amount !== filled.current || !fromToken || !maxSend || amountIn <= maxSend) return;
    filled.current = trimAmt(maxSend, fromToken.decimals);
    setAmount(filled.current);
  }, [onMove, amount, amountIn, maxSend, fromToken]);

  // A finished or failed transfer's message is about that transfer only: clear it once the user
  // types a new amount or picks other tokens/chains (the "Done" right after sending stays until then).
  // (Emptying the amount after a send doesn't count, so the "Done" message shows.)
  const pairKey = [fromToken?.chainId, fromToken?.address, toToken?.chainId, toToken?.address].join("|");
  const lastInput = useRef({ pairKey, amount });
  useEffect(() => {
    const prev = lastInput.current;
    lastInput.current = { pairKey, amount };
    const changed = pairKey !== prev.pairKey || (amount !== prev.amount && amount !== "");
    if (changed && (step === "done" || step === "error")) { setStep("idle"); setStatus(null); }
  }, [pairKey, amount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Routes: LI.FI's routes and a direct Relay quote for the same input, asked in parallel shortly after typing stops.
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // route name the user picked (null = top of the list)
  const [openId, setOpenId] = useState<string | null>(null); // route card whose details are open
  const [sortBy, setSortBy] = useState<"price" | "fast">("price");
  const [refreshN, setRefreshN] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const lastKey = useRef("");
  const reqKey = fromToken && toToken && amountIn > 0n ? [fromToken.chainId, fromToken.address, toToken.chainId, toToken.address, amountIn.toString(), fromAddr ?? "", toAddr ?? ""].join("|") : "";

  useEffect(() => {
    if (step === "busy") return; // keep the route being sent on screen
    // Same input (a refresh): keep the current list on screen while new prices load.
    const isRefresh = !!reqKey && reqKey === lastKey.current;
    lastKey.current = reqKey;
    if (!isRefresh) { setRoutes([]); setPicked(null); setOpenId(null); }
    setRouteNote(null);
    if (!reqKey || !fromToken || !toToken) { setLoadingRoutes(false); setRefreshing(false); return; }
    if (isRefresh) setRefreshing(true); else setLoadingRoutes(true);
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const evmPair = fromType === "EVM" && toType === "EVM";
      const payer = fromAddr ?? SAMPLE[fromType], receiver = toAddr ?? SAMPLE[toType], priceOnly = !fromAddr || !toAddr;
      const ecoReq: EcoRequest | null = evmPair ? { fromChainId: fromToken.chainId, fromToken: fromToken.address, amount: amountIn.toString(), funder: payer, toChainId: toToken.chainId, toToken: toToken.address, recipient: receiver } : null;
      const [lifi, relay, eco, flowfi] = await Promise.all([
        lifiRoutes(fromToken, toToken, amountIn, fromAddr, toAddr, ctrl.signal),
        relayTakes(fromChain, fromType) && relayTakes(toChain, toType) ? relayQuote(relayAsk(fromToken, toToken, amountIn, payer, receiver), ctrl.signal, priceOnly) : Promise.resolve(null),
        ecoReq ? ecoQuote(ecoReq, [fromToken, toToken], ctrl.signal) : Promise.resolve(null),
        flowfiRow(fromToken, toToken, amountIn),
      ]);
      if (ctrl.signal.aborted) return;
      // Eco's quote has no network cost, so it's estimated on the source chain and priced with LI.FI's price
      // of that chain's own coin. If either is missing, it stays unknown ("—") rather than showing as free.
      if (eco && ecoReq && fromC) {
        const [wei, list] = await Promise.all([
          estimateEcoGas(eco.raw as EcoQuote, ecoReq, fromC).catch(() => undefined),
          loadTokens(fromC.id).catch(() => [] as BToken[]),
        ]);
        if (ctrl.signal.aborted) return;
        const px = num(list.find((t) => same(t.address, fromC.nativeToken?.address ?? NATIVE))?.priceUSD);
        if (wei !== undefined && px !== undefined) eco.gasUsd = Number(formatUnits(wei, fromC.metamask?.nativeCurrency?.decimals ?? 18)) * px;
      }
      if (relay && !relay.logo) { await loadRelayLogo(); if (ctrl.signal.aborted) return; relay.logo = relayLogo; }
      if (relay?.steps?.[0]) relay.steps[0].logo = relay.logo;
      // Direct Relay always beats Relay through LI.FI (no LI.FI fee), so the LI.FI copy is hidden when we have it.
      // Same for Eco: LI.FI's own Eco route (if it has one) is hidden when the direct quote is there.
      const viaLifi = lifi.filter((r) => !(relay && r.tools.includes("relay")) && !(eco && r.tools.some((t) => t.startsWith("eco"))));
      const rows = [...(flowfi ? [flowfi] : []), ...viaLifi, ...(relay ? [relay] : []), ...(eco ? [eco] : [])];
      setRoutes(rows);
      setLoadingRoutes(false); setRefreshing(false);
      if (!rows.length) setRouteNote("No route found for this pair and amount.");
    }, 600);
    return () => { clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey, tick, refreshN]);

  // Prices age, so the list refreshes itself every 30 seconds (not while a transfer is being sent).
  useEffect(() => {
    if (!reqKey || step === "busy") return;
    const id = setInterval(() => setRefreshN((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [reqKey, step]);

  // Sorting: by what you receive (routes over 5 minutes last), or by speed.
  const shown = useMemo(() => {
    const slow = (r: RouteRow) => (r.secs ?? 0) > SLOW_SECS;
    // On the same output, FlowFi Route is listed first (same amount for the user).
    const byOut = (a: RouteRow, b: RouteRow) => (b.out > a.out ? 1 : b.out < a.out ? -1 : a.source === "flowfi" ? -1 : b.source === "flowfi" ? 1 : 0);
    return [...routes].sort(sortBy === "price"
      ? (a, b) => (Number(slow(a)) - Number(slow(b))) || byOut(a, b)
      : (a, b) => (a.secs ?? Infinity) - (b.secs ?? Infinity) || byOut(a, b));
  }, [routes, sortBy]);
  const bestId = (() => {
    const fast = routes.filter((r) => (r.secs ?? 0) <= SLOW_SECS);
    return [...(fast.length ? fast : routes)].sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : a.source === "flowfi" ? -1 : b.source === "flowfi" ? 1 : 0))[0]?.id;
  })();
  const sel = shown.find((r) => r.name === picked) ?? shown[0];

  async function send() {
    if (!sel || !fromToken || !toToken || !fromAddr || !toAddr) return;
    const tok = { ...toToken, priceUSD: toPx ?? toToken.priceUSD }, dstChain = toC, to = toAddr;
    let arrived: boolean; // delivery confirmed on the destination chain
    setStep("busy"); setStatus({ text: "Preparing..." }); setLog([]); setCopied(false);
    setResult({ token: tok, chain: dstChain, amount: sel.out, final: false, to });
    let srcLink: string | undefined;
    // The bell follows it once it has left the wallet, also when this page is left. One line per transfer, under its first transaction.
    let line: string | null = null, followed = false;
    const sends = new Set<string>();
    let relayId: string | undefined;
    const what = `${shortAmount(formatUnits(amountIn, fromToken.decimals))} ${fromToken.symbol}`;
    const oneChain = fromToken.chainId === toToken.chainId;
    // Whose balances change, as far as they are this wallet's (Solana and Bitcoin have wallets of their own).
    const side = (t: BToken, c: BChain | undefined, who: string): Touched[] => (!address || !same(who, address) ? [] : [{
      chainId: t.chainId, address: same(t.address, NATIVE) || same(t.address, c?.nativeToken?.address ?? "") ? null : t.address, symbol: t.symbol, decimals: t.decimals, price: num(t.priceUSD), name: c?.name, icon: c?.logoURI,
    }]);
    const touched = [...side(fromToken, fromC, fromAddr), ...side(tok, dstChain, to)];
    const follow = (u: ExecUpdate) => {
      if (u.sent && u.hash && relayId && u.follow?.by === "relay") trackRelay(u.hash, fromToken.chainId, fromAddr, relayId, Card && "any-bridge");
      if (!u.sent || !u.hash || !address) return;
      line ??= u.hash; followed ||= !!u.follow; sends.add(u.hash);
      noteActivity(address, {
        id: line, kind: oneChain ? "swap" : "transfer", title: oneChain ? `Swap ${what} to ${toToken.symbol}` : what, symbol: fromToken.symbol, logo: /^(https:|\/)/.test(fromToken.logoURI ?? "") ? fromToken.logoURI : undefined,
        from: fromC?.name, to: toC?.name, via: sel.source === "flowfi" ? "FlowFi" : sel.name, about: sel.secs !== undefined && sel.secs >= 1 ? `about ${fmtTime(sel.secs)}` : undefined,
        src: u.explorer, open: { tab: "mainnetbridge", part: "lifi" }, touched, ...(u.follow ? { follow: u.follow } : {}),
      });
    };
    // Each progress update: shown as the current status and kept as a line on the transfer screen.
    const push = (u: ExecUpdate) => {
      follow(u);
      setStatus(u);
      // Last link wins: the transfer itself, not the approval before it.
      if (u.explorer) srcLink = u.explorer;
      setLog((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.text === u.text) return [...prev.slice(0, -1), { ...last, ...u }];
        return [...prev, u];
      });
    };
    try {
      if (sel.source === "flowfi") {
        if (!provider || !address) throw new Error("Connect your wallet first.");
        const r = await runFlowfiRoute(sel.raw as FlowfiRouteQuote, fromToken, toToken, amountIn, provider, address,
          (text, explorer, hash) => push({ text, explorer, ...(hash ? { hash, sent: true, follow: { by: "chain", chainId: ARC_MAINNET_CHAIN_ID, tx: hash } } : {}) }));
        arrived = true;
        setResult({ token: tok, chain: dstChain, amount: r.out, final: true, srcLink, to });
      } else if (sel.source === "eco") {
        if (!provider || !address) throw new Error("Connect your wallet first.");
        const req: EcoRequest = { fromChainId: fromToken.chainId, fromToken: fromToken.address, amount: amountIn.toString(), funder: address, toChainId: toToken.chainId, toToken: toToken.address, recipient: to };
        // Fresh quote right before sending; stop if the price got worse than what was shown (0.5% margin).
        const q = await freshEcoQuote(req);
        const out = BigInt(q.destination?.amountOut ?? "0");
        if (out < (sel.out * 995n) / 1000n) { setStep("error"); setStatus({ text: "Eco's price changed. Review the routes again." }); setTick((t) => t + 1); return; }
        arrived = await runEco(q, req, provider, address, chains, push);
        setResult({ token: tok, chain: dstChain, amount: out, final: arrived, srcLink, to });
      } else if (sel.source === "relay") {
        const ask = relayAsk(fromToken, toToken, amountIn, fromAddr, to);
        if (fromType === "EVM" && (!provider || !address)) throw new Error("Connect your wallet first.");
        // Fresh quote right before sending; stop if the price got worse than what was shown (0.5% margin).
        const q = await freshRelayQuote(ask, await btcKey(ask));
        relayId = q.requestId;
        const out = BigInt(q.details?.currencyOut?.amount ?? "0");
        if (out < (sel.out * 995n) / 1000n) { setStep("error"); setStatus({ text: "Relay's price changed. Review the routes again." }); setTick((t) => t + 1); return; }
        if (fromType !== "EVM") arrived = await runRelayFrom(q, ask, chains, push);
        else if (toType !== "EVM" && !(await relayMixedAllowed(q, ask))) throw new Error("This route isn't available right now, so nothing was sent. Please pick another route.");
        else arrived = await runRelay(q, ask, provider!, address!, chains, push);
        setResult({ token: tok, chain: dstChain, amount: out, final: arrived, srcLink, to });
      } else {
        const done = await runLifi(sel.raw as Route, provider && address ? { provider, address } : null, chains, push, Card && "any-bridge");
        // What LI.FI reports as actually received, and the source / destination transaction links.
        let src: string | undefined, dst: string | undefined, got: bigint | undefined;
        for (const st of done.steps) {
          for (const a of st.execution?.actions ?? []) {
            if (!a.txLink) continue;
            if (a.type === "RECEIVING_CHAIN") dst = a.txLink;
            else if (!src) src = a.txLink;
          }
          const ex = st.execution;
          if (ex?.toAmount && (!ex.toToken || same(ex.toToken.address, tok.address))) got = BigInt(ex.toAmount);
        }
        arrived = got !== undefined;
        setResult({ token: tok, chain: dstChain, amount: got ?? sel.out, final: arrived, srcLink: src ?? srcLink, dstLink: dst, to });
        if (line && address && arrived) arriveActivity(address, line, dst);
      }
      if (line && address) {
        if (arrived) arriveActivity(address, line);
        else if (!followed) moveActivity(address, line, { stage: "ended", note: `Sent. Check your wallet on ${dstChain?.name ?? "the destination chain"}.` });
      }
      setStep("done");
      const where = dstChain?.name ?? "the destination chain";
      setStatus({ text: arrived ? `${tok.symbol} has arrived in your wallet on ${where}.` : `${tok.symbol} is on its way to your wallet on ${where}.` });
      setAmount(""); setTick((t) => t + 1);
    } catch (e) {
      const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? "Something went wrong.";
      if (line && address && sends.size === 1 && (e instanceof NothingSent || /revert/i.test(m))) dropActivity(address, line); // nothing was sent
      setStep("error");
      setStatus((s) => ({ ...s, text: /reject|denied|cancel/i.test(m) ? "You cancelled in your wallet. Nothing was sent." : m.slice(0, 220) }));
    }
  }

  // A Solana/Bitcoin wallet that is still missing is connected right from the main button.
  const needWallet: { type: VmType; receive: boolean } | null =
    !fromAddr ? { type: fromType, receive: false } : !toAddr ? { type: toType, receive: true } : null;
  // Solana/Bitcoin wallets connect here; the EVM wallet through the app's own connect window (onConnect).
  const canConnect = !!needWallet && (needWallet.type !== "EVM" || !!onConnect);
  const evmNeeded = fromType === "EVM" && !(provider && address);
  const canSend = !needWallet && !evmNeeded && !!sel && amountIn > 0n && !tooMuch && step !== "busy";
  const cta = needWallet ? (needWallet.type === "EVM" ? "Connect your wallet" : `Connect ${VM_NAME[needWallet.type]} wallet${needWallet.receive ? " to receive" : ""}`)
    : amountIn === 0n ? "Enter an amount" : tooMuch ? "Not enough balance"
    : loadingRoutes ? "Finding routes..." : !sel ? "No route" : step === "busy" ? "Working..." : `${title} via ${sel.name}`;
  const usdOut = sel && toToken && toPx ? Number(formatUnits(sel.out, toToken.decimals)) * Number(toPx) : null;

  function choose(side: "from" | "to", t: BToken) {
    if (side === "from") { setFromChain(t.chainId); setFromToken(t); }
    else { setToChain(t.chainId); setToToken(t); }
    setPicker(null);
  }

  function flip() {
    setFromChain(toChain); setToChain(fromChain);
    setFromToken(toToken); setToToken(fromToken);
    setAmount("");
  }

  const isMobile = useIsMobile();

  const backToForm = () => { setStep("idle"); setStatus(null); setLog([]); setResult(null); };
  const linkBtn = (href?: string) => href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label="View transaction" style={{ display: "flex", color: MUTED }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
    </a>
  ) : null;
  const stepLine = (key: string | number, text: string, state: "done" | "active" | "error", href?: string, extra?: React.ReactNode) => (
    <div key={key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 12, background: "#F5F7FF", fontSize: 13.5 }}>
      {state === "done" ? <span style={{ width: 20, height: 20, borderRadius: 99, background: "#DCFCE7", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Check size={12} color="#16A34A" strokeWidth={3} /></span>
        : state === "error" ? <span style={{ width: 20, height: 20, borderRadius: 99, background: "#FDECEC", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><X size={12} color="#B91C1C" strokeWidth={3} /></span>
        : <span style={{ width: 16, height: 16, margin: 2, borderRadius: 99, border: `2px solid ${BLUE}`, borderTopColor: "transparent", animation: "ff-spin 0.8s linear infinite", flexShrink: 0 }} />}
      <span style={{ flex: 1, minWidth: 0, color: INK, fontWeight: state === "active" ? 700 : 500 }}>{text}</span>
      {extra}
      {linkBtn(href)}
    </div>
  );
  const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
  const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const timeText = (secs?: number) => (secs === undefined ? "" : secs < 1 ? "instant" : `~${fmtTime(secs)}`);
  const gasText = (g?: number) => (g === undefined ? "" : g < 0.01 ? "< $0.01" : usd(g));
  const rate = sel && fromToken && toToken && amountIn > 0n
    ? Number(formatUnits(sel.out, toToken.decimals)) / Number(formatUnits(amountIn, fromToken.decimals)) : null;
  const usdDiff = usdIn && usdOut !== null ? ((usdOut - usdIn) / usdIn) * 100 : null;

  // Token pill: logo with chain badge, symbol, chain name.
  const pill = (side: "from" | "to") => {
    const t = side === "from" ? fromToken : toToken;
    const c = side === "from" ? fromC : toC;
    return (
      <button type="button" onClick={() => setPicker(side)}
        style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px 8px 8px", borderRadius: 999, border: "none", background: t ? "#F2F4FB" : "#E3E8FD", color: INK, cursor: "pointer", flexShrink: 0, font: "inherit" }}>
        {t ? <>
          <span style={{ position: "relative", display: "inline-flex" }}>
            <Logo src={t.logoURI} alt={t.symbol} size={34} />
            {c && <span style={{ position: "absolute", right: -3, bottom: -3, border: "2px solid #F2F4FB", borderRadius: 6, display: "inline-flex", background: "#F2F4FB" }}><Logo src={c.logoURI} alt={c.name} size={14} /></span>}
          </span>
          <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", lineHeight: 1.2 }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>{t.symbol}</span>
            <span style={{ fontSize: 12, color: MUTED }}>{c?.name ?? ""}</span>
          </span>
        </> : <span style={{ fontSize: 14, fontWeight: 800, color: BLUE, padding: "8px 4px 8px 8px" }}>Select token</span>}
        <ChevronRight size={16} color={t ? MUTED : BLUE} />
      </button>
    );
  };

  // Wallet shown at the top right of a card; Solana/Bitcoin wallets are connected and disconnected right there.
  const walletTag = (side: "from" | "to") => {
    const type = side === "from" ? fromType : toType;
    const a = side === "from" ? fromAddr : toAddr;
    const prefix = side === "to" ? "to " : "";
    if (a) return (
      <span style={{ display: "flex", alignItems: "center", gap: 6, color: side === "from" ? BLUE : MUTED, fontWeight: 600 }}>
        {side === "from" && <span style={{ width: 8, height: 8, borderRadius: 99, background: "#22C55E" }} />}
        {prefix}{short(a)}
        {type !== "EVM" && (
          <button type="button" aria-label={`Disconnect ${VM_NAME[type]} wallet`} onClick={() => void (type === "SVM" ? disconnectSolana() : disconnectBitcoin())}
            style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex", padding: 2 }}><X size={13} color={MUTED} /></button>
        )}
      </span>
    );
    if (type !== "EVM") return (
      <button type="button" onClick={() => setWalletModal(type)}
        style={{ font: "inherit", border: "none", background: "transparent", cursor: "pointer", color: BLUE, fontWeight: 700, padding: 0 }}>Connect {VM_NAME[type]} wallet</button>
    );
    return onConnect ? (
      <button type="button" onClick={onConnect}
        style={{ font: "inherit", border: "none", background: "transparent", cursor: "pointer", color: BLUE, fontWeight: 700, padding: 0 }}>Connect wallet</button>
    ) : <span style={{ color: MUTED }}>Not connected</span>;
  };

  const card = { background: "#F5F7FF", borderRadius: 18, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 } as const;
  // The two raised white boxes (form and routes), same look as the rest of FlowFi's Bridge.
  const shell = { background: "#FFFFFF", border: "1px solid #E7E4DD", borderRadius: 24, padding: 16, boxShadow: "0 24px 60px -16px rgba(61,90,241,0.18)", boxSizing: "border-box" } as const;
  const chip = { border: "none", background: "#EEF1FE", color: BLUE, fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 999, cursor: "pointer" } as const;
  const row = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 } as const;

  // Fastest route (the one that arrives first), tagged like the LI.FI widget does.
  const fastestId = routes.length > 1
    ? [...routes].filter((r) => r.secs !== undefined).sort((a, b) => (a.secs ?? 0) - (b.secs ?? 0) || (b.out > a.out ? 1 : -1))[0]?.id
    : undefined;
  const detail = (label: string, value: string | null) => value === null ? null : (
    <span style={row}><span style={{ color: MUTED }}>{label}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{value}</span></span>
  );
  const tag = (text: string, bg: string, fg: string) => (
    <span style={{ padding: "3px 10px", borderRadius: 99, background: bg, color: fg, fontSize: 11.5, fontWeight: 700 }}>{text}</span>
  );

  const routesPanel = (
    <div style={{ ...shell, width: "100%", maxWidth: isMobile ? 480 : 400, display: "flex", flexDirection: "column", gap: 12 }}>
      <style>{`@keyframes ff-spin { to { transform: rotate(360deg); } }`}</style>
      <div style={{ ...row, padding: "2px 4px" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 18, fontWeight: 800, color: INK }}>Routes</span>
          {(routes.length > 0 || loadingRoutes) && (
            <span style={{ padding: "4px 10px", borderRadius: 99, background: "#EEF1FE", color: BLUE, fontSize: 12, fontWeight: 700 }}>
              {loadingRoutes ? "Finding routes…" : `${routes.length} ${routes.length === 1 ? "route" : "routes"}`}
            </span>
          )}
        </span>
        <button type="button" aria-label="Refresh routes" disabled={!reqKey || loadingRoutes || refreshing || step === "busy"} onClick={() => setRefreshN((n) => n + 1)}
          style={{ width: 34, height: 34, borderRadius: 10, border: "1px solid #E7E9F3", background: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", cursor: reqKey ? "pointer" : "default" }}>
          <RefreshCw size={15} color={MUTED} style={{ animation: refreshing || loadingRoutes ? "ff-spin 0.9s linear infinite" : "none" }} />
        </button>
      </div>
      {routes.length > 1 && (
        <div role="radiogroup" aria-label="Sort routes" style={{ display: "flex", gap: 4, padding: 4, background: "#F2F4FB", borderRadius: 12, alignSelf: "flex-start" }}>
          {([["price", "Best price"], ["fast", "Fastest"]] as const).map(([k, t]) => (
            <button key={k} type="button" role="radio" aria-checked={sortBy === k} onClick={() => { setSortBy(k); setPicked(null); }}
              style={{ font: "inherit", padding: "6px 14px", borderRadius: 9, border: "none", cursor: "pointer", fontSize: 13, fontWeight: 700, background: sortBy === k ? "#FFFFFF" : "transparent", color: sortBy === k ? INK : MUTED, boxShadow: sortBy === k ? "0 1px 4px rgba(22,21,28,0.12)" : "none" }}>{t}</button>
          ))}
        </div>
      )}
      {!loadingRoutes && routes.length === 0 && (
        <div style={{ fontSize: 13, color: MUTED, lineHeight: 1.5, padding: "8px 4px" }}>{routeNote ?? "Enter an amount to see the routes."}</div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: isMobile ? undefined : 560, overflowY: isMobile ? undefined : "auto", paddingRight: isMobile ? 0 : 2 }}>
        {loadingRoutes && [0, 1, 2].map((k) => <div key={k} style={{ height: 116, borderRadius: 16, background: "#F5F7FF" }} />)}
        {!loadingRoutes && toToken && fromToken && shown.map((r, i) => {
          const on = r.id === sel?.id;
          const slowR = (r.secs ?? 0) > SLOW_SECS;
          const outN = Number(formatUnits(r.out, toToken.decimals));
          const rUsd = toPx ? outN * Number(toPx) : null;
          const pct = rUsd !== null && usdIn ? ((rUsd - usdIn) / usdIn) * 100 : null;
          const rRate = amountIn > 0n ? outN / Number(formatUnits(amountIn, fromToken.decimals)) : null;
          const isBest = r.id === bestId && routes.length > 1;
          const isFast = r.id === fastestId && !slowR;
          const open = openId === r.id;
          return (
            <div key={r.id} role="radio" aria-checked={on} tabIndex={0}
              onClick={() => setPicked(i === 0 ? null : r.name)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPicked(i === 0 ? null : r.name); } }}
              style={{ width: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 16, cursor: "pointer", textAlign: "left", color: INK, outline: "none",
                border: on ? `1.5px solid ${BLUE}` : "1px solid #E7E9F3", background: on ? "#EEF1FE" : "#FFFFFF", boxShadow: on ? "0 8px 22px -12px rgba(61,90,241,0.55)" : "none" }}>
              {(isBest || isFast || slowR) && (
                <span style={{ display: "flex", gap: 6 }}>
                  {isBest && tag("Best price", "#DCFCE7", "#166534")}
                  {isFast && tag("Fastest", "#E0E7FF", "#3730A3")}
                  {slowR && tag("Slow", "#FEF3C7", "#92400E")}
                </span>
              )}
              <span style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
                  <Logo src={toToken.logoURI} alt={toToken.symbol} size={36} />
                  {toC && <span style={{ position: "absolute", right: -3, bottom: -3, border: `2px solid ${on ? "#EEF1FE" : "#FFFFFF"}`, borderRadius: 6, display: "inline-flex", background: on ? "#EEF1FE" : "#FFFFFF" }}><Logo src={toC.logoURI} alt={toC.name} size={14} /></span>}
                </span>
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0, lineHeight: 1.25, flex: 1 }}>
                  <span style={{ fontSize: 21, fontWeight: 800, letterSpacing: "-0.01em", whiteSpace: "nowrap" }}>{fmt(r.out, toToken.decimals)} <span style={{ fontSize: 13, fontWeight: 600, color: MUTED }}>{toToken.symbol}</span></span>
                  <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: MUTED, flexWrap: "wrap" }}>
                    {rUsd !== null && <span>{usd(rUsd)}</span>}
                    {pct !== null && <span>· {pct >= 0 ? "+" : "−"}{Math.abs(pct).toFixed(2)}% ·</span>}
                    <Logo src={r.logo} alt={r.name} size={14} />
                    <span style={{ fontWeight: 600, color: INK }}>{r.name}</span>
                  </span>
                </span>
                <button type="button" aria-label={open ? "Hide route details" : "Show route details"} aria-expanded={open}
                  onClick={(e) => { e.stopPropagation(); setOpenId(open ? null : r.id); }}
                  style={{ width: 28, height: 28, flexShrink: 0, borderRadius: 99, border: "none", background: on ? "#DCE3FD" : "#F2F4FB", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                  <ChevronDown size={16} color={MUTED} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
                </button>
              </span>
              {open ? (
                <span style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5, borderTop: `1px solid ${on ? "#D9E0FC" : "#F0F1F7"}`, paddingTop: 10 }}>
                  <span style={row}>
                    <span style={{ color: MUTED }}>Route</span>
                    {/* Path: source chain → each step's tool → destination chain */}
                    <span style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", justifyContent: "flex-end", fontWeight: 600 }}>
                      {fromC && <span style={{ display: "flex", alignItems: "center", gap: 4 }}><Logo src={fromC.logoURI} alt={fromC.name} size={16} />{fromC.name}</span>}
                      {(r.steps ?? []).map((st, k) => (
                        <span key={k} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <ChevronRight size={12} color="#8A8798" />
                          <span style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 7px", borderRadius: 99, background: on ? "#DCE3FD" : "#F2F4FB" }}><Logo src={st.logo} alt={st.name || "?"} size={14} />{st.name}</span>
                        </span>
                      ))}
                      {toC && <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ChevronRight size={12} color="#8A8798" /><Logo src={toC.logoURI} alt={toC.name} size={16} />{toC.name}</span>}
                    </span>
                  </span>
                  {detail("Network cost", r.gasUsd !== undefined ? gasText(r.gasUsd) : null)}
                  {detail("Route fees", r.feesUsd !== undefined ? (r.feesUsd <= 0 ? "$0.00" : r.feesUsd < 0.01 ? "< $0.01" : usd(r.feesUsd)) : null)}
                  {detail("Price impact", pct !== null ? `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%` : null)}
                  {detail("Max. slippage", "0.5%")}
                  {detail("Min. received", r.minOut !== undefined ? `${fmt(r.minOut, toToken.decimals)} ${toToken.symbol}` : null)}
                  {detail("Exchange rate", rRate !== null ? `1 ${fromToken.symbol} ≈ ${rRate.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${toToken.symbol}` : null)}
                  {detail("Estimated time", r.secs !== undefined ? timeText(r.secs) : null)}
                </span>
              ) : (
                <span style={{ ...row, fontSize: 12, color: MUTED, borderTop: `1px solid ${on ? "#D9E0FC" : "#F0F1F7"}`, paddingTop: 9 }}>
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{rRate !== null ? `1 ${fromToken.symbol} ≈ ${rRate.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${toToken.symbol}` : ""}</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, color: INK, fontWeight: 600 }}>
                    {r.gasUsd !== undefined && <span style={{ display: "flex", alignItems: "center", gap: 4 }}><Fuel size={13} color="#8A8798" />{gasText(r.gasUsd)}</span>}
                    {r.secs !== undefined && <span style={{ display: "flex", alignItems: "center", gap: 4 }}><Clock size={13} color="#8A8798" />{timeText(r.secs)}</span>}
                  </span>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {routes.length > 1 && <p style={{ margin: "0 4px", fontSize: 12, color: MUTED }}>{sortBy === "price" ? "Sorted by what you receive. Routes over 5 minutes are listed last." : "Sorted by arrival time."} Prices refresh every 30 seconds.</p>}
    </div>
  );

  if (Card) {
    const went = log.some((u) => u.sent), out = step === "idle" ? sel?.out : result?.amount, cost = sel?.gasUsd !== undefined ? sel.gasUsd + (sel.feesUsd ?? 0) : null;
    // The same coin on both sides needs no price: 5 USDC in, 4.98 out.
    const loss = sameAsset && rate !== null ? (1 - rate) * 100 : usdDiff === null ? null : -usdDiff;
    return <Card deal={{
      stage: step === "busy" ? (went ? "sent" : "wallet") : step === "done" ? "done"
        : step === "error" ? (went && !/nothing was sent|revert/i.test(status?.text ?? "") ? "unsure" : "failed")
        : canSend ? "ready" : reqKey && !loadingRoutes && routeNote && !routes.length ? "no" : tooMuch ? "no" : "reading",
      pay: amount, get: out !== undefined && toToken ? formatUnits(out, toToken.decimals) : null,
      least: step === "idle" && sel?.minOut && toToken ? formatUnits(sel.minOut, toToken.decimals) : undefined, loss,
      facts: sel ? [cost === null ? "" : cost < 0.01 ? "Fees under $0.01" : `Fees about ${usd(cost)}`, sel.secs === undefined ? "" : sel.secs < 1 ? "Instant" : `About ${fmtTime(sel.secs)}`, `Via ${sel.name}`].filter(Boolean) : [],
      say: tooMuch ? `You have ${balance !== null && fromToken ? fmt(balance, fromToken.decimals) : "0"} ${fromToken?.symbol ?? ""} there.` : routeNote && !routes.length ? "There's no route for this amount right now." : null,
      note: step === "idle" || (step === "done" && result?.final) ? null : status?.text,
      links: linksOf(["View transaction", result?.srcLink ?? [...log].reverse().find((u) => u.explorer)?.explorer], ["Arrival", result?.dstLink]),
      go: step === "error" ? () => { backToForm(); setRefreshN((n) => n + 1); } : () => void send(), label: step === "error" ? "Try again" : undefined,
    }} />;
  }

  return (
    <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "center" : "flex-start", justifyContent: "center", gap: 16, margin: "18px auto 0", width: "100%", fontVariantNumeric: "tabular-nums" }}>
      <style>{`.ff-arb-amt, .ff-arb-amt:focus { outline: none !important; box-shadow: none !important; border: none !important; background: transparent !important; }`}</style>
      <div style={{ ...shell, width: "100%", maxWidth: 480, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ ...row, padding: "2px 4px 6px" }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: INK }}>{title}</span>
          <span style={{ fontSize: 16, fontWeight: 800, letterSpacing: "-0.01em" }}><span style={{ color: INK }}>Flow</span><span style={{ color: BLUE }}>Fi</span></span>
        </div>

        {step === "idle" ? (<>
        {/* Sell */}
        <div style={card}>
          <div style={{ ...row, fontSize: 14 }}>
            <span style={{ color: MUTED, fontWeight: 500 }}>Sell</span>
            {walletTag("from")}
          </div>
          <div style={row}>
            <input className="ff-arb-amt" type="text" inputMode="decimal" placeholder="0" value={amount} aria-label="Amount"
              onChange={(e) => { if (/^\d*\.?\d*$/.test(e.target.value)) setAmount(e.target.value); }}
              style={{ fontSize: amtSize(amount) + 10, fontWeight: 700, color: INK, padding: 0, minWidth: 0, width: "100%", letterSpacing: "-0.02em" }} />
            {pill("from")}
          </div>
          <div style={{ ...row, fontSize: 13, color: MUTED, minHeight: 20 }}>
            <span style={{ color: tooMuch ? "#B91C1C" : MUTED }}>{tooMuch ? "Not enough balance" : usdIn !== null ? usd(usdIn) : "$0.00"}</span>
            {balance !== null && fromToken && (
              <span style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                <span>Balance {fmt(balance, fromToken.decimals)}</span>
                {maxSend !== null && maxSend > 0n && <>
                  <button type="button" style={chip} onClick={() => setAmount(trimAmt(maxSend / 4n, fromToken.decimals))}>25%</button>
                  <button type="button" style={chip} onClick={() => setAmount(trimAmt(maxSend / 2n, fromToken.decimals))}>50%</button>
                  <button type="button" style={chip} onClick={() => setAmount(trimAmt(maxSend, fromToken.decimals))}>MAX</button>
                </>}
              </span>
            )}
          </div>
        </div>

        <div style={{ height: 0, display: "flex", justifyContent: "center", position: "relative", zIndex: 2 }}>
          <button type="button" onClick={flip} aria-label="Switch"
            style={{ marginTop: -22, width: 36, height: 36, borderRadius: 10, border: "1px solid #E3E6F5", background: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", boxShadow: "0 0 0 4px #FFFFFF" }}>
            <ArrowDown size={16} color={MUTED} />
          </button>
        </div>

        {/* Buy */}
        <div style={card}>
          <div style={{ ...row, fontSize: 14 }}>
            <span style={{ color: MUTED, fontWeight: 500 }}>Buy</span>
            {walletTag("to")}
          </div>
          <div style={row}>
            <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: "-0.02em", color: sel ? INK : "#B5B3BE", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
              {sel && toToken ? fmt(sel.out, toToken.decimals) : loadingRoutes ? "…" : "0"}
            </span>
            {pill("to")}
          </div>
          <div style={{ fontSize: 13, color: MUTED, minHeight: 20 }}>
            {usdOut !== null ? usd(usdOut) : "$0.00"}
            {usdDiff !== null && <span style={{ color: "#8A8798" }}> ({usdDiff >= 0 ? "+" : "−"}{Math.abs(usdDiff).toFixed(2)}%)</span>}
          </div>
        </div>

        {/* Rate | Time | Fee of the selected route */}
        {sel && fromToken && toToken && (() => {
          // Unknown network cost = unknown total ("—"), never shown as free.
          const fee = sel.gasUsd !== undefined ? sel.gasUsd + (sel.feesUsd ?? 0) : null;
          const cell = (icon: React.ReactNode, label: string, value: string, grow: number, last = false) => (
            <div style={{ flex: `${grow} 1 0`, minWidth: 0, display: "flex", flexDirection: "column", gap: 4, padding: "0 12px", borderRight: last ? "none" : "1px solid #E3E6F5" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: MUTED }}>{icon}{label}</span>
              <span style={{ fontSize: 13.5, fontWeight: 700, color: INK, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</span>
            </div>
          );
          return (
            <div style={{ ...card, flexDirection: "row", gap: 0, padding: "14px 4px" }}>
              {cell(<ArrowLeftRight size={13} />, "Rate", rate !== null ? `1 ${fromToken.symbol} = ${rate.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${toToken.symbol}` : "—", 2.4)}
              {cell(<Clock size={13} />, "Time", sel.secs !== undefined ? timeText(sel.secs) : "—", 1)}
              {cell(<Receipt size={13} />, "Fee", fee === null ? "—" : fee < 0.01 ? "< $0.01" : usd(fee), 1, true)}
            </div>
          );
        })()}

        </>) : result && (
          // Transfer screen: progress while sending, then the result (in place of the form, like the LI.FI widget).
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <style>{`@keyframes ff-spin { to { transform: rotate(360deg); } } @keyframes ff-pop { from { transform: scale(0.4); opacity: 0; } to { transform: scale(1); opacity: 1; } } @keyframes ff-grow { from { transform: scale(0.85); opacity: 0.6; } to { transform: scale(1); opacity: 1; } }`}</style>
            <div style={{ ...card, alignItems: "center", gap: 12, padding: "24px 18px" }}>
              {/* FlowFi emblem with a status badge: spinning ring while sending, green tick when done, red X on failure. */}
              <div style={{ position: "relative", width: 112, height: 112, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {step === "busy" && <span style={{ position: "absolute", inset: 4, borderRadius: 99, border: "4px solid #DCE3FD", borderTopColor: BLUE, animation: "ff-spin 0.9s linear infinite" }} />}
                {step === "done" && <span style={{ position: "absolute", inset: 6, borderRadius: 34, background: "radial-gradient(closest-side, rgba(61,90,241,0.28), rgba(61,90,241,0))" }} />}
                <span style={{ position: "relative", display: "inline-flex", animation: step === "busy" ? "none" : "ff-grow 0.35s ease-out" }}><FlowFiMark size={76} /></span>
                {step !== "busy" && (
                  <span style={{ position: "absolute", right: 8, bottom: 8, width: 34, height: 34, borderRadius: 99, border: "3px solid #FFFFFF", display: "flex", alignItems: "center", justifyContent: "center",
                    background: step === "done" ? "#16A34A" : "#DC2626", boxShadow: step === "done" ? "0 4px 12px rgba(22,163,74,0.4)" : "0 4px 12px rgba(220,38,38,0.35)", animation: "ff-pop 0.3s ease-out 0.2s both" }}>
                    {step === "done" ? <Check size={18} color="#FFFFFF" strokeWidth={3.5} /> : <X size={16} color="#FFFFFF" strokeWidth={3.5} />}
                  </span>
                )}
              </div>
              <span style={{ fontSize: 18, fontWeight: 800, color: INK }}>
                {step === "done" ? `${title} successful` : step === "error" ? `${title} not completed` : `${verbing} ${result.token.symbol}…`}
              </span>
              {step !== "busy" && status && <span style={{ fontSize: 13, color: step === "error" ? "#B91C1C" : MUTED, textAlign: "center", lineHeight: 1.5 }}>{status.text}</span>}
              {step === "busy" && <span style={{ fontSize: 12.5, color: MUTED, textAlign: "center" }}>Keep this page open until it finishes.</span>}
              <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                {step === "done" ? <>
                  {stepLine("src", "Transaction confirmed", "done", result.srcLink)}
                  {stepLine("dst", result.final ? `${title} completed` : `${title} sent`, "done", result.dstLink)}
                  {stepLine("to", `Sent to wallet: ${short(result.to)}`, "done", undefined, (
                    <button type="button" aria-label="Copy address" onClick={() => { void navigator.clipboard?.writeText(result.to); setCopied(true); }}
                      style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex", padding: 0, color: copied ? "#16A34A" : MUTED, fontSize: 12, fontWeight: 600 }}>
                      {copied ? "Copied" : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>}
                    </button>
                  ))}
                </> : log.map((u, k) => stepLine(k, u.text, k < log.length - 1 ? "done" : step === "error" ? "error" : "active", u.explorer))}
              </div>
            </div>

            <div style={{ ...card, gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: INK }}>{step === "done" ? (result.final ? "Received" : "Receiving") : "You receive (estimated)"}</span>
              <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ position: "relative", display: "inline-flex" }}>
                  <Logo src={result.token.logoURI} alt={result.token.symbol} size={40} />
                  {result.chain && <span style={{ position: "absolute", right: -3, bottom: -3, border: "2px solid #F5F7FF", borderRadius: 6, display: "inline-flex", background: "#F5F7FF" }}><Logo src={result.chain.logoURI} alt={result.chain.name} size={15} /></span>}
                </span>
                <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.25 }}>
                  <span style={{ fontSize: 22, fontWeight: 800, color: INK }}>{fmt(result.amount, result.token.decimals)}</span>
                  <span style={{ fontSize: 12.5, color: MUTED }}>
                    {result.token.priceUSD ? `${usd(Number(formatUnits(result.amount, result.token.decimals)) * Number(result.token.priceUSD))} · ` : ""}{result.token.symbol} on {result.chain?.name ?? "destination"}
                  </span>
                </span>
              </span>
            </div>

            {step !== "busy" && (
              <button type="button" onClick={backToForm}
                style={{ font: "inherit", height: 56, borderRadius: 16, border: "none", background: BLUE, color: "#FFFFFF", fontSize: 17, fontWeight: 700, cursor: "pointer", boxShadow: "0 10px 24px -10px rgba(61,90,241,0.6)" }}>
                {step === "done" ? "Done" : "Back"}
              </button>
            )}
          </div>
        )}

        {isMobile && routesPanel}

        {step === "idle" && <button type="button" onClick={canConnect ? () => (needWallet!.type === "EVM" ? onConnect?.() : setWalletModal(needWallet!.type)) : send} disabled={!canConnect && !canSend}
          style={{ font: "inherit", height: 56, borderRadius: 16, border: "none", background: canConnect || canSend ? BLUE : "#E4E6EF", color: canConnect || canSend ? "#FFFFFF" : "#8A8798", fontSize: 17, fontWeight: 700, cursor: canConnect || canSend ? "pointer" : "not-allowed", boxShadow: canConnect || canSend ? "0 10px 24px -10px rgba(61,90,241,0.6)" : "none" }}>
          {cta}
        </button>}
      </div>

      {!isMobile && routesPanel}

      {picker && (
        <Picker chains={chains} initialChain={picker === "from" ? fromChain : toChain} addrFor={(id) => addrFor(typeOf(id))}
          onClose={() => setPicker(null)} onPick={(t) => choose(picker, t)} />
      )}

      {walletModal && <WalletModal type={walletModal} onClose={() => setWalletModal(null)} />}
    </div>
  );
}

// The wallet's balances for a chain's tokens: one multicall through the LI.FI SDK, same as the widget.
const balCache = new Map<string, { at: number; bals: Record<string, bigint> }>();

async function readBalances(chain: BChain, tokens: BToken[], address: string): Promise<Record<string, bigint>> {
  // Kept for a minute per wallet and chain, so reopening the picker is instant.
  const ck = `${chain.id}|${address.toLowerCase()}`;
  const hit = balCache.get(ck);
  if (hit && hit.at > lastMoveAt() && Date.now() - hit.at < 60_000) return hit.bals;
  const bals = await balancesOf(address, tokens);
  balCache.set(ck, { at: Date.now(), bals });
  return bals;
}

const usdValue = (t: BToken, bal: bigint) => (t.priceUSD ? Number(formatUnits(bal, t.decimals)) * Number(t.priceUSD) : 0);

// Chains shown first in the picker, in this order (LI.FI chain ids), then Robinhood Chain and Elysium,
// found by name in LI.FI's chain list so no chain id is guessed.
const POPULAR = [5042, 8453, 1, 57073, 42161, 1151111081099710];
const POPULAR_BY_NAME = [/robinhood/i, /elysium/i];
const ALL = 0;
const tkey = (t: { chainId: number; address: string }) => `${t.chainId}:${t.address.toLowerCase()}`;

function Picker({ chains, initialChain, addrFor, onClose, onPick }: { chains: BChain[]; initialChain: number; addrFor: (chainId: number) => string | undefined; onClose: () => void; onPick: (t: BToken) => void }) {
  const [chainId, setChainId] = useState(initialChain);
  const [tokens, setTokens] = useState<BToken[] | null>(null);
  const [bals, setBals] = useState<Record<string, bigint>>({});
  const [q, setQ] = useState("");
  const [chainQ, setChainQ] = useState("");
  const isMobile = useIsMobile();
  const [chainView, setChainView] = useState(false); // phone: full chain list instead of tokens
  const pickChain = (id: number) => { setChainId(id); setChainView(false); };
  const allIcon = (sz: number) => (
    <span style={{ width: sz, height: sz, flexShrink: 0, borderRadius: sz * 0.28, background: BLUE, display: "grid", gridTemplateColumns: "1fr 1fr", gap: sz * 0.1, padding: sz * 0.21, boxSizing: "border-box" }}>
      {[0, 1, 2, 3].map((k) => <span key={k} style={{ background: "#FFFFFF", borderRadius: 2 }} />)}
    </span>
  );
  const byId = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains]);
  const popularIds = useMemo(() => [
    ...POPULAR.filter((id) => byId.has(id)),
    ...POPULAR_BY_NAME.map((re) => chains.find((c) => re.test(c.name))?.id).filter((id): id is number => id !== undefined),
  ], [byId, chains]);
  const shownIds = chainId === ALL ? popularIds : [chainId];

  // One chain: its list. "All chains": the most traded tokens of the popular chains, together.
  useEffect(() => {
    setTokens(null);
    let stop = false;
    Promise.all(shownIds.map((id) => loadTokens(id).catch(() => [] as BToken[]))).then((lists) => {
      if (stop) return;
      const merged = chainId === ALL
        ? lists.flatMap((l) => l.slice(0, 25)).sort((a, b) => (b.volumeUSD24H ?? 0) - (a.volumeUSD24H ?? 0))
        : lists[0] ?? [];
      setTokens(merged);
    });
    return () => { stop = true; };
  }, [chainId, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Balances for each shown chain, with the wallet of that chain's type.
  const addrKey = shownIds.map((id) => addrFor(id) ?? "").join("|");
  useEffect(() => {
    setBals({});
    let stop = false;
    for (const id of shownIds) {
      const address = addrFor(id);
      const chain = byId.get(id);
      if (!address || !chain) continue;
      loadTokens(id).then((list) => readBalances(chain, list.slice(0, 300), address)).then((b) => {
        if (stop) return;
        setBals((prev) => {
          const next = { ...prev };
          for (const [addr, v] of Object.entries(b)) next[`${id}:${addr}`] = v;
          return next;
        });
      }).catch(() => {});
    }
    return () => { stop = true; };
  }, [chainId, addrKey, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = q.trim().toLowerCase();
  const match = (t: BToken) => !s || t.symbol.toLowerCase().includes(s) || (t.name ?? "").toLowerCase().includes(s) || same(t.address, s);
  const list = (tokens ?? []).filter(match);
  // Tokens the wallet holds first (by $ value), then the rest in LI.FI's order: most traded first.
  const held = list.filter((t) => bals[tkey(t)]).sort((a, b) => usdValue(b, bals[tkey(b)]) - usdValue(a, bals[tkey(a)]));
  const rest = list.filter((t) => !bals[tkey(t)]).slice(0, 100);

  // Phone only (the chain list isn't on screen there): a chain name typed into the token search ("ink") offers that chain.
  const chainHits = !isMobile || s.length < 2 ? [] : chains.filter((c) => c.id !== chainId && !isTestnet(c) && c.name.toLowerCase().startsWith(s)).slice(0, 4);

  const cq = chainQ.trim().toLowerCase();
  // While searching chains, one plain list (no Popular section repeating the same chain).
  const popular = cq ? [] : popularIds.map((id) => byId.get(id)).filter((c): c is BChain => !!c);
  const az = [...chains].filter((c) => !isTestnet(c) && c.name.toLowerCase().includes(cq)).sort((a, b) => a.name.localeCompare(b.name));
  const testnets = [...chains].filter((c) => isTestnet(c) && c.name.toLowerCase().includes(cq)).sort((a, b) => a.name.localeCompare(b.name));

  const searchBox = (value: string, set: (v: string) => void, ph: string) => (
    <label className="ff-pk-search" style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 14, background: "#FFFFFF", border: `1px solid ${LINE}`, flexShrink: 0 }}>
      <Search size={17} color={MUTED} />
      <input value={value} onChange={(e) => set(e.target.value)} placeholder={ph} aria-label={ph}
        // boxShadow "none": the box around it already shows focus; the app-wide input ring drew a second frame inside.
        style={{ font: "inherit", border: "none", outline: "none", boxShadow: "none", background: "transparent", fontSize: 15, color: INK, width: "100%" }} />
    </label>
  );
  const chainBtn = (c: BChain) => (
    <button key={c.id} type="button" onClick={() => pickChain(c.id)} className={c.id === chainId ? "ff-pk-chain on" : "ff-pk-chain"} aria-pressed={c.id === chainId}
      style={{ font: "inherit", width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", borderRadius: 12, border: "none", cursor: "pointer", color: INK, fontSize: 15, fontWeight: c.id === chainId ? 700 : 600, textAlign: "left" }}>
      <Logo src={c.logoURI} alt={c.name} size={34} />
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
      {c.id === chainId && selTick}
    </button>
  );
  const selTick = (
    <span style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 99, background: BLUE, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Check size={13} color="#FFFFFF" strokeWidth={3} /></span>
  );
  const label = (t: string) => <div style={{ fontSize: 11.5, fontWeight: 700, color: MUTED, padding: "12px 12px 6px", letterSpacing: "0.05em" }}>{t}</div>;
  const tokenRow = (t: BToken) => {
    const bal = bals[tkey(t)];
    const val = bal ? usdValue(t, bal) : 0;
    const c = byId.get(t.chainId);
    return (
      <button key={tkey(t)} type="button" onClick={() => onPick(t)} className="ff-pk-row"
        style={{ font: "inherit", width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "10px 12px", borderRadius: 14, border: "none", cursor: "pointer", color: INK, textAlign: "left" }}>
        <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
          <Logo src={t.logoURI} alt={t.symbol} size={42} />
          {c && <span style={{ position: "absolute", right: -3, bottom: -3, border: "2px solid #FFFFFF", borderRadius: 6, display: "inline-flex", background: "#FFFFFF" }}><Logo src={c.logoURI} alt={c.name} size={14} /></span>}
        </span>
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, lineHeight: 1.3 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 16, fontWeight: 700 }}>
            {t.symbol}
            {/* LI.FI's own verification mark */}
            {t.verificationStatus === "verified" && (
              <span title="Verified" style={{ width: 15, height: 15, borderRadius: 99, background: BLUE, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Check size={10} color="#FFFFFF" strokeWidth={3.5} /></span>
            )}
          </span>
          <span style={{ fontSize: 12.5, color: MUTED, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[t.name && t.name !== t.symbol ? t.name : null, c?.name].filter(Boolean).join(" · ")}</span>
        </span>
        {bal && (
          <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, lineHeight: 1.3 }}>
            <span style={{ fontSize: 15, fontWeight: 700 }}>{fmt(bal, t.decimals)} <span style={{ fontSize: 12.5, fontWeight: 600, color: MUTED }}>{t.symbol}</span></span>
            {val > 0 && <span style={{ fontSize: 12.5, color: MUTED }}>≈ ${val.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}
          </span>
        )}
      </button>
    );
  };

  const chainPanel = (
          <div style={{ width: isMobile ? "100%" : 250, flexShrink: 0, background: "#F7F8FD", border: "1px solid #ECEEF6", borderRadius: 18, padding: 12, display: "flex", flexDirection: "column", gap: 4, minHeight: 0, boxSizing: "border-box", flex: isMobile ? 1 : undefined }}>
            {searchBox(chainQ, setChainQ, "Search chains")}
            <div style={{ overflowY: "auto", flex: 1, marginTop: 4 }}>
              {!cq && (
                <button type="button" onClick={() => pickChain(ALL)} className={chainId === ALL ? "ff-pk-chain on" : "ff-pk-chain"}
                  style={{ font: "inherit", width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 12, border: "none", cursor: "pointer", color: INK, fontSize: 15, fontWeight: chainId === ALL ? 700 : 600, textAlign: "left" }}>
                  {allIcon(28)}
                  <span style={{ flex: 1 }}>All chains</span>
                  {chainId === ALL && selTick}
                </button>
              )}
              {popular.length > 0 && label("POPULAR")}
              {popular.map(chainBtn)}
              {label("CHAINS A–Z")}
              {az.map(chainBtn)}
              {testnets.length > 0 && <>
                <div style={{ height: 1, background: LINE, margin: "10px 6px 0" }} />
                {label("TESTNETS")}
                <div style={{ fontSize: 11.5, color: "#92400E", background: "#FEF3C7", borderRadius: 10, padding: "6px 10px", margin: "0 4px 6px", lineHeight: 1.4 }}>Test networks only. No real funds.</div>
                {testnets.map(chainBtn)}
              </>}
            </div>
          </div>
  );
  const tokenPanel = (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, gap: 8, background: "#F7F8FD", border: "1px solid #ECEEF6", borderRadius: 18, padding: 12 }}>
            {searchBox(q, setQ, "Search a token or paste address")}
            <div style={{ overflowY: "auto", flex: 1 }}>
              {tokens === null && <div style={{ padding: 14, fontSize: 13, color: MUTED }}>Loading…</div>}
              {chainHits.length > 0 && <div style={{ fontSize: 15, fontWeight: 800, color: INK, padding: "6px 6px 8px" }}>Chains</div>}
              {chainHits.length > 0 && <div className="ff-pk-group">
                {chainHits.map((c) => (
                  <button key={c.id} type="button" onClick={() => { setQ(""); pickChain(c.id); }} className="ff-pk-row"
                    style={{ font: "inherit", width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "10px 12px", borderRadius: 14, border: "none", cursor: "pointer", color: INK, fontSize: 15, fontWeight: 700, textAlign: "left" }}>
                    <Logo src={c.logoURI} alt={c.name} size={34} />
                    <span style={{ flex: 1, minWidth: 0 }}>{c.name}</span>
                    <ChevronRight size={18} color={MUTED} />
                  </button>
                ))}
              </div>}
              {tokens !== null && chainHits.length === 0 && held.length === 0 && rest.length === 0 && <div style={{ padding: 14, fontSize: 13, color: MUTED }}>No tokens found.</div>}
              {held.length > 0 && <div style={{ fontSize: 15, fontWeight: 800, color: INK, padding: "6px 6px 8px" }}>Your tokens</div>}
              {held.length > 0 && <div className="ff-pk-group">{held.map(tokenRow)}</div>}
              {rest.length > 0 && <div style={{ fontSize: 15, fontWeight: 800, color: INK, padding: held.length > 0 ? "22px 6px 8px" : "6px 6px 8px", marginTop: held.length > 0 ? 6 : 0, borderTop: held.length > 0 ? `1px solid ${LINE}` : "none" }}>Popular tokens</div>}
              {rest.length > 0 && <div className="ff-pk-group">{rest.map(tokenRow)}</div>}
            </div>
          </div>
  );
  // Phone: chains as a sideways row of chips (plus "More" for the full list), tokens below at full width.
  const cur = byId.get(chainId);
  const chipChains = [...(cur && !popularIds.includes(cur.id) ? [cur] : []), ...popularIds.map((id) => byId.get(id)).filter((c): c is BChain => !!c)];
  const chip = (key: string | number, on: boolean, icon: React.ReactNode, text: string, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} aria-pressed={on}
      style={{ font: "inherit", flexShrink: 0, display: "flex", alignItems: "center", gap: 7, padding: "7px 12px 7px 7px", borderRadius: 999, cursor: "pointer", fontSize: 13.5, fontWeight: 700, color: on ? BLUE : INK,
        border: on ? `1.5px solid ${BLUE}` : "1px solid #E7E9F3", background: on ? "#EEF1FE" : "#FFFFFF" }}>
      {icon}{text}
    </button>
  );
  const chipRow = (
    <div style={{ display: "flex", gap: 8, overflowX: "auto", padding: "2px 2px 4px", flexShrink: 0, scrollbarWidth: "none" }}>
      {chip("all", chainId === ALL, allIcon(22), "All", () => setChainId(ALL))}
      {chipChains.map((c) => chip(c.id, c.id === chainId, <Logo src={c.logoURI} alt={c.name} size={22} />, c.name, () => setChainId(c.id)))}
      {chip("more", false, <span style={{ width: 22, height: 22, borderRadius: 99, background: "#F2F4FB", display: "inline-flex", alignItems: "center", justifyContent: "center" }}><ChevronDown size={14} color={MUTED} /></span>, "More", () => setChainView(true))}
    </div>
  );

  return (
    <OnTop>
      <style>{`
        .ff-pk-row { background: transparent; transition: background 0.12s; }
        .ff-pk-row:hover { background: #F2F4FB; }
        .ff-pk-chain { background: transparent; transition: background 0.12s; }
        .ff-pk-chain:hover { background: #EEF1FB; }
        .ff-pk-chain.on { background: #E6EBFE; box-shadow: inset 3px 0 0 #3D5AF1; }
        .ff-pk-group { background: #FFFFFF; border: 1px solid #ECEEF6; border-radius: 16px; padding: 4px; margin-bottom: 6px; }
        .ff-pk-group > .ff-pk-row + .ff-pk-row { border-top: 1px solid #F0F1F7 !important; border-radius: 0 !important; }
        .ff-pk-search:focus-within { border-color: #3D5AF1 !important; box-shadow: 0 0 0 3px rgba(61,90,241,0.12); }
        @keyframes ff-pk-up { from { transform: translateY(30px); opacity: 0.6; } to { transform: translateY(0); opacity: 1; } }
        @keyframes ff-pk-in { from { opacity: 0; transform: translate(-50%,-48%) scale(0.98); } to { opacity: 1; transform: translate(-50%,-50%) scale(1); } }
      `}</style>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 40, background: "rgba(22,21,28,0.4)", backdropFilter: "blur(2px)" }} />
      <div style={isMobile
        ? { position: "fixed", zIndex: 41, left: 0, right: 0, bottom: 0, height: "92vh", background: "#FFFFFF", borderRadius: "24px 24px 0 0", boxShadow: "0 -20px 60px -20px rgba(22,21,28,0.45)", display: "flex", flexDirection: "column", overflow: "hidden", animation: "ff-pk-up 0.2s ease-out" }
        : { position: "fixed", zIndex: 41, top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: "min(840px, 95vw)", height: "min(660px, 88vh)", background: "#FFFFFF", borderRadius: 26, boxShadow: "0 40px 100px -24px rgba(22,21,28,0.5)", display: "flex", flexDirection: "column", overflow: "hidden", animation: "ff-pk-in 0.18s ease-out" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: isMobile ? "16px 16px 12px" : "20px 24px 16px" }}>
          <span style={{ display: "flex", alignItems: "center", gap: isMobile ? 10 : 12 }}>
            {isMobile && chainView ? (
              <button type="button" onClick={() => setChainView(false)} aria-label="Back to tokens" style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex", padding: 2 }}><ChevronRight size={22} color={INK} style={{ transform: "rotate(180deg)" }} /></button>
            ) : <FlowFiMark size={isMobile ? 28 : 32} />}
            {!isMobile && <>
              <span style={{ fontSize: 19, fontWeight: 800, letterSpacing: "-0.01em" }}><span style={{ color: INK }}>Flow</span><span style={{ color: BLUE }}>Fi</span></span>
              <span style={{ width: 1, height: 22, background: LINE }} />
            </>}
            <span style={{ fontSize: 18, fontWeight: 700, color: INK }}>{isMobile && chainView ? "Select chain" : "Select token"}</span>
          </span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex", padding: 4 }}><X size={18} color={MUTED} /></button>
        </div>
        {isMobile ? (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, gap: 10, padding: "0 12px 12px" }}>
            {chainView ? chainPanel : <>{chipRow}{tokenPanel}</>}
          </div>
        ) : (
          <div style={{ display: "flex", flex: 1, minHeight: 0, gap: 14, padding: "0 20px 20px" }}>
            {chainPanel}
            {tokenPanel}
          </div>
        )}
      </div>
    </OnTop>
  );
}

// Lists the Solana or Bitcoin wallets installed in this browser and connects the one picked.
function WalletModal({ type, onClose }: { type: VmType; onClose: () => void }) {
  const [opts, setOpts] = useState<WalletOption[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (type === "SVM") setOpts(listSolanaWallets());
    else listBitcoinWallets().then(setOpts).catch(() => setOpts([]));
  }, [type]);
  async function pick(o: WalletOption) {
    setBusy(o.id); setErr(null);
    try {
      if (type === "SVM") await connectSolana(o.id); else await connectBitcoin(o.id);
      onClose();
    } catch (e) {
      const m = (e as Error)?.message ?? "";
      setErr(/reject|denied|cancel/i.test(m) ? "Connection cancelled in the wallet." : "Could not connect. Unlock the wallet and try again.");
    } finally { setBusy(null); }
  }
  return (
    <OnTop>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 40, background: "rgba(22,21,28,0.25)" }} />
      <div style={{ position: "fixed", zIndex: 41, top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: "min(380px, 92vw)", background: "#FFFFFF", borderRadius: 24, border: `1px solid ${LINE}`, boxShadow: "0 30px 80px -20px rgba(22,21,28,0.35)", padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <span style={{ fontSize: 16, fontWeight: 800, color: INK }}>Connect a {VM_NAME[type]} wallet</span>
          <button type="button" onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex" }}><X size={18} color={MUTED} /></button>
        </div>
        {opts === null && <div style={{ fontSize: 13, color: MUTED, padding: 8 }}>Looking for wallets…</div>}
        {opts !== null && opts.length === 0 && (
          <div style={{ fontSize: 13, color: MUTED, padding: 8, lineHeight: 1.5 }}>
            No {VM_NAME[type]} wallet found in this browser. Install one{type === "SVM" ? " (e.g. Phantom or Backpack)" : " (e.g. Xverse or UniSat)"} and reload the page.
          </div>
        )}
        {opts?.map((o) => (
          <button key={o.id} type="button" disabled={!!busy} onClick={() => void pick(o)}
            style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 14, border: `1px solid ${LINE}`, background: busy === o.id ? "#EEF1FE" : "#FFFFFF", cursor: busy ? "wait" : "pointer", color: INK, fontSize: 14, fontWeight: 700, textAlign: "left" }}>
            <Logo src={o.icon} alt={o.name} size={26} /> {o.name}
            {busy === o.id && <span style={{ marginLeft: "auto", fontSize: 12, color: MUTED, fontWeight: 500 }}>Confirm in wallet…</span>}
          </button>
        ))}
        {err && <div style={{ fontSize: 12.5, color: "#B91C1C" }}>{err}</div>}
      </div>
    </OnTop>
  );
}
