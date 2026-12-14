import { useState, useEffect } from "react";
import { takeCopilotPrefill, clearCopilotPrefill, COPILOT_PREFILL_EVENT, type CopilotPrefill } from "../copilotPrefill";
import { createPublicClient, createWalletClient, custom, http, erc20Abi, formatUnits, parseUnits, toHex, encodeFunctionData } from "viem";
import type { EIP1193Provider } from "viem";
import { ArrowDown, Check, ChevronRight, Search, X } from "lucide-react";
import FlowFiMark from "./FlowFiMark";
import { receiptOrUnknown, TxOutcomeUnknown, useUnconfirmedTx, UnconfirmedTxNotice, friendlyTxError } from "./UnconfirmedTx";
import { arcMainnet, ARC_MAINNET_CHAIN_ID, ARC_MAINNET_CHAIN_ID_HEX } from "../chains";
import { TokenIcon } from "./TokenIcon";
import { useIsMobile } from "../useIsMobile";
import { loadLifiDiamond } from "./txUtils";

// Same-chain swaps on Arc Mainnet, routed to whichever source gives the most output.
// Each source is asked for a quote in parallel (KyberSwap, De¹, Uniswap and LI.FI); the best one is
// shown and used. FlowFi Route is FlowFi's own onchain router: it can split one swap across several
// sources in a single transaction. The swap is signed by the user's own connected wallet; FlowFi holds nothing.
// Safety: the transaction target must be the known router of the chosen source, or nothing is sent.

const TOKENS = [
  { symbol: "USDC", address: "0x3600000000000000000000000000000000000000", decimals: 6 },
  { symbol: "EURC", address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 },
  { symbol: "cirBTC", address: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", decimals: 8 },
  { symbol: "USYC", address: "0x8a5D989Bbb96929F689B0200f435f53dA42bF490", decimals: 6 },
  // Trending on Arc tokens (Home card). Addresses verified against Arc Portal + explorer.arc.io, all 18 decimals.
  { symbol: "ARGUS", address: "0xeCe5cA8bf9220718E5727754026757512212cb3c", decimals: 18 },
  { symbol: "AF", address: "0x75d658f8101fBE6DC217FBba7E20a0312af5Fa2E", decimals: 18 },
  { symbol: "COOL", address: "0xEb64987643db71c76b2a2BE7E723DECC995E5b37", decimals: 18 },
  { symbol: "ASTOCK", address: "0x4C9b47Dbd5933aa4574B2c27F82419E4DBBD0222", decimals: 18 },
  { symbol: "TOLLY", address: "0xBc43CE8DEc648EA298C4275559b81D6261c90b67", decimals: 18 },
] as const;
type Tok = (typeof TOKENS)[number];

// KyberSwap MetaAggregationRouterV2 on Arc, from docs.kyberswap.com (Contracts & Addresses).
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
// De¹ Exchange router on Arc (returned by its own /quote as "exchange"), from docs.de1.exchange.
const DE1_ROUTER = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
const DE1_API = "https://open-api.de1.exchange/v4/arc";
// Uniswap Trading API, reached through FlowFi's server (/api/uniswap -> api/lifi-proxy.js), which adds the API key.
// Universal Router 2.1.2 and Permit2 on Arc: from Uniswap's supported-chains docs, both verified contracts on explorer.arc.io.
const UNI_ROUTER = "0x8702463e73f74d0b6765abceb314ef07acb92650";
const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const SLIPPAGE_BPS = 50; // 0.5%
const QUOTE_ADDRESS = "0x000000000000000000000000000000000000dEaD"; // quotes before a wallet is connected

// FlowFi Route: FlowFiSplitRouter on Arc Mainnet (contracts/mainnet/FlowFiSplitRouter.sol, verified on Arcscan).
// It pulls the input once, runs up to 4 allowlisted DEX calls, checks the total output and sends it to the user.
// It keeps nothing between transactions. A source is only used as a leg if the router has it allowlisted onchain.
const FLOWFI_ROUTER = "0x053bd67670f6c85facbdff65721ecfb5a3ef50a6";
const ROUTER_ABI = [
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "allowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  {
    type: "function", name: "swap", stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" },
      { name: "amountIn", type: "uint256" }, { name: "minAmountOut", type: "uint256" },
      { name: "legs", type: "tuple[]", components: [
        { name: "target", type: "address" }, { name: "spender", type: "address" },
        { name: "amountIn", type: "uint256" }, { name: "data", type: "bytes" }, { name: "mode", type: "uint8" },
      ] },
      { name: "recipient", type: "address" }, { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;
// Split ratios tried between the two best router-ready sources (share of the first one, in bps).
const SPLITS = [2500n, 5000n, 7500n];

type Source = "FlowFi Route" | "KyberSwap" | "De¹" | "Uniswap" | "LI.FI";
interface Quote { source: Source; out: bigint; raw: unknown }
// Sources the router can call in Approve mode (their API can build a swap with the router as sender and recipient).
type LegSource = "KyberSwap" | "De¹" | "LI.FI";
interface RouteLeg { src: LegSource; amount: bigint; q: Quote }
interface FlowRaw { legs: RouteLeg[] }

const BLUE = "#3D5AF1";
const INK = "#16151C";
const MUTED = "#5E5B6B";
const LINE = "#E7E4DD";

const pc = createPublicClient({ chain: arcMainnet, transport: http() });

async function kyberQuote(from: Tok, to: Tok, amountIn: bigint): Promise<Quote | null> {
  try {
    const r = await fetch(`${KYBER_API}/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amountIn}&gasInclude=true&excludeRFQSources=true`, { headers: { "x-client-id": "flowfi" } });
    const d = await r.json();
    const rs = d?.data?.routeSummary;
    if (!r.ok || !rs?.amountOut) return null;
    if (String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) return null;
    return { source: "KyberSwap", out: BigInt(rs.amountOut), raw: rs };
  } catch { return null; }
}

function de1Params(from: Tok, to: Tok, amountIn: bigint, gasPrice: bigint) {
  return new URLSearchParams({
    inTokenAddress: from.address, outTokenAddress: to.address,
    amountDecimals: amountIn.toString(), gasPriceDecimals: gasPrice.toString(),
    slippage: String(SLIPPAGE_BPS / 100),
  });
}

// Gas price only tunes De¹'s route estimate; if the RPC call fails, fall back so De¹ is still asked.
const de1Gas = () => pc.getGasPrice().catch(() => 160000000000n);

async function de1Quote(from: Tok, to: Tok, amountIn: bigint): Promise<Quote | null> {
  try {
    const gp = await de1Gas();
    const r = await fetch(`${DE1_API}/quote?${de1Params(from, to, amountIn, gp)}`);
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.outAmount) return null;
    if (String(d.data.exchange).toLowerCase() !== DE1_ROUTER) return null;
    return { source: "De¹", out: BigInt(d.data.outAmount), raw: d.data };
  } catch { return null; }
}

async function lifiQuote(from: Tok, to: Tok, amountIn: bigint, fromAddress: string, toAddress?: string): Promise<Quote | null> {
  try {
    const q = new URLSearchParams({
      fromChain: String(ARC_MAINNET_CHAIN_ID), toChain: String(ARC_MAINNET_CHAIN_ID),
      fromToken: from.address, toToken: to.address, fromAmount: amountIn.toString(),
      fromAddress, integrator: "flowfi", slippage: String(SLIPPAGE_BPS / 10000),
    });
    if (toAddress) q.set("toAddress", toAddress);
    // Through FlowFi's server, which adds the LI.FI API key.
    const r = await fetch(`/api/lifi-proxy/quote?${q}`, { headers: { "x-lifi-integrator": "flowfi" } });
    const d = await r.json();
    if (!r.ok || !d?.estimate?.toAmount || !d?.transactionRequest) return null;
    return { source: "LI.FI", out: BigInt(d.estimate.toAmount), raw: d };
  } catch { return null; }
}

// Classic (onchain pool) routes only: the V2/V3/V4 protocol list keeps UniswapX orders out, so the result is
// a normal transaction to the Universal Router that can be dry-run like the other sources.
async function uniQuote(from: Tok, to: Tok, amountIn: bigint, swapper: string): Promise<Quote | null> {
  try {
    const r = await fetch("/api/uniswap/quote", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "EXACT_INPUT", amount: amountIn.toString(),
        tokenIn: from.address, tokenOut: to.address,
        tokenInChainId: String(ARC_MAINNET_CHAIN_ID), tokenOutChainId: String(ARC_MAINNET_CHAIN_ID),
        swapper, slippageTolerance: SLIPPAGE_BPS / 100, routingPreference: "BEST_PRICE", protocols: ["V2", "V3", "V4"],
      }),
    });
    const d = await r.json();
    if (!r.ok || d?.routing !== "CLASSIC" || !d?.quote?.output?.amount) return null;
    return { source: "Uniswap", out: BigInt(d.quote.output.amount), raw: d };
  } catch { return null; }
}

// ---------- FlowFi Route ----------

// Which leg sources the router accepts right now (read onchain, cached for the session; retried after a failure).
let routerState: Promise<{ paused: boolean; ready: LegSource[]; lifiDiamond: string | null }> | null = null;
function loadRouterState() {
  if (!routerState) {
    routerState = (async () => {
      const lifiDiamond = (await loadLifiDiamond().catch(() => null))?.toLowerCase() ?? null;
      const isAllowed = (a: string) => pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "allowed", args: [a as `0x${string}`, a as `0x${string}`] }).catch(() => false);
      const [paused, kyber, de1, lifi] = await Promise.all([
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "paused" }).catch(() => true),
        isAllowed(KYBER_ROUTER), isAllowed(DE1_ROUTER), lifiDiamond ? isAllowed(lifiDiamond) : Promise.resolve(false),
      ]);
      const ready: LegSource[] = [];
      if (kyber) ready.push("KyberSwap");
      if (de1) ready.push("De¹");
      if (lifi) ready.push("LI.FI");
      return { paused, ready, lifiDiamond };
    })().catch(() => { routerState = null; return { paused: true, ready: [] as LegSource[], lifiDiamond: null }; });
  }
  return routerState;
}

// A quote for one leg, sized for the router (LI.FI is asked with the router as sender and receiver).
function legQuote(src: LegSource, from: Tok, to: Tok, amount: bigint): Promise<Quote | null> {
  if (src === "KyberSwap") return kyberQuote(from, to, amount);
  if (src === "De¹") return de1Quote(from, to, amount);
  return lifiQuote(from, to, amount, FLOWFI_ROUTER, FLOWFI_ROUTER);
}

// FlowFi Route's quote: the best router-ready source on its own, or a split between the two best ones
// (25/75, 50/50, 75/25), whichever gives the most output.
async function flowfiQuote(from: Tok, to: Tok, amountIn: bigint, singles: Quote[]): Promise<Quote | null> {
  const st = await loadRouterState();
  if (st.paused || st.ready.length === 0) return null;
  const cands = singles.filter((q): q is Quote & { source: LegSource } => (st.ready as Source[]).includes(q.source));
  if (cands.length === 0) return null;
  const a = cands[0];
  let bestLegs: RouteLeg[] = [{ src: a.source, amount: amountIn, q: a }];
  let bestOut = a.out;
  if (cands.length > 1) {
    const b = cands[1];
    const tries = await Promise.all(SPLITS.map(async (bps) => {
      const amtA = (amountIn * bps) / 10000n;
      const amtB = amountIn - amtA;
      if (amtA === 0n || amtB === 0n) return null;
      const [qa, qb] = await Promise.all([legQuote(a.source, from, to, amtA), legQuote(b.source, from, to, amtB)]);
      if (!qa || !qb) return null;
      return { out: qa.out + qb.out, legs: [{ src: a.source, amount: amtA, q: qa }, { src: b.source, amount: amtB, q: qb }] as RouteLeg[] };
    }));
    for (const t of tries) if (t && t.out > bestOut) { bestOut = t.out; bestLegs = t.legs; }
  }
  return { source: "FlowFi Route", out: bestOut, raw: { legs: bestLegs } satisfies FlowRaw };
}

// Builds one leg's calldata with the router as sender and recipient, and checks it targets that source's known router.
async function buildLeg(leg: RouteLeg, from: Tok, to: Tok, lifiDiamond: string | null): Promise<{ target: `0x${string}`; data: `0x${string}`; out: bigint }> {
  if (leg.src === "KyberSwap") {
    const r = await fetch(`${KYBER_API}/route/build`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-client-id": "flowfi" },
      body: JSON.stringify({ routeSummary: leg.q.raw, sender: FLOWFI_ROUTER, recipient: FLOWFI_ROUTER, slippageTolerance: SLIPPAGE_BPS }),
    });
    const d = await r.json();
    if (!r.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build its part of the route.");
    if (String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER || BigInt(d.data.transactionValue || 0) !== 0n) throw new Error("Unexpected KyberSwap route. Nothing was sent.");
    return { target: KYBER_ROUTER, data: d.data.data, out: BigInt(d.data.amountOut ?? 0) };
  }
  if (leg.src === "De¹") {
    const q = de1Params(from, to, leg.amount, await de1Gas());
    q.set("account", FLOWFI_ROUTER);
    const r = await fetch(`${DE1_API}/swap?${q}`);
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De¹ couldn't build its part of the route.");
    if (String(d.data.to).toLowerCase() !== DE1_ROUTER || BigInt(d.data.value || 0) !== 0n) throw new Error("Unexpected De¹ route. Nothing was sent.");
    return { target: DE1_ROUTER, data: d.data.data, out: BigInt(d.data.outAmount ?? 0) };
  }
  const q = await lifiQuote(from, to, leg.amount, FLOWFI_ROUTER, FLOWFI_ROUTER);
  const tr = q?.raw as { transactionRequest?: { to: string; data: `0x${string}`; value?: string }; estimate?: { approvalAddress?: string; toAmount?: string } } | undefined;
  if (!q || !tr?.transactionRequest || !lifiDiamond) throw new Error("LI.FI couldn't build its part of the route.");
  const t = tr.transactionRequest.to.toLowerCase();
  if (t !== lifiDiamond || String(tr.estimate?.approvalAddress ?? t).toLowerCase() !== lifiDiamond || BigInt(tr.transactionRequest.value || 0) !== 0n) throw new Error("Unexpected LI.FI route. Nothing was sent.");
  return { target: lifiDiamond as `0x${string}`, data: tr.transactionRequest.data, out: q.out };
}

// Highest output first; on a tie FlowFi Route is listed first (same amount for the user).
const byOut = (a: Quote, b: Quote) => (b.out > a.out ? 1 : b.out < a.out ? -1 : a.source === "FlowFi Route" ? -1 : b.source === "FlowFi Route" ? 1 : 0);

async function switchToArc(provider: EIP1193Provider) {
  const cur = (await provider.request({ method: "eth_chainId" })) as string;
  if (cur.toLowerCase() === ARC_MAINNET_CHAIN_ID_HEX.toLowerCase()) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX }] });
  } catch (e: unknown) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX, chainName: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.arc.io"], blockExplorerUrls: ["https://arc.etherscan.io"] }] });
  }
}

// FlowFi Route shows the FlowFi mark instead of an image file.
const LOGOS: Record<Exclude<Source, "FlowFi Route">, string> = { "KyberSwap": "/logos/kyberswap.svg", "De¹": "/logos/de1.png", "Uniswap": "/logos/uniswap.svg", "LI.FI": "/logos/lifi.svg" };

const fmt = (v: bigint, t: Tok) => Number(formatUnits(v, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: t.decimals === 8 ? 8 : 4 });

export default function BestPriceSwap({ address, provider, onConnect }: { address?: string; provider?: EIP1193Provider; onConnect?: () => void }) {
  const isMobile = useIsMobile();
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(1);
  const [amount, setAmount] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  // The source the user picked in the Quotes list (null = the best price). If it drops out, the best one is used.
  const [picked, setPicked] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [step, setStep] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const unconfirmed = useUnconfirmedTx(address ? `swap-${address}` : null);
  const [tick, setTick] = useState(0);
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const [pq, setPq] = useState(""); // token picker search
  const [bals, setBals] = useState<Record<string, bigint>>({});
  // USD prices by token address, taken from De¹'s quotes (it returns them); kept so they don't flicker.
  const [px, setPx] = useState<Record<string, number>>({});
  // Market prices of the Trending on Arc tokens (DexScreener via /api/market-analysis, 60s server cache).
  const [dexPx, setDexPx] = useState<Record<string, number>>({});
  useEffect(() => {
    let cancelled = false;
    const load = () => fetch("/api/market-analysis?topic=trending")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !Array.isArray(d?.tokens)) return;
        const n: Record<string, number> = {};
        for (const t of d.tokens) if (typeof t?.address === "string" && Number(t.priceUsd) > 0) n[t.address.toLowerCase()] = Number(t.priceUsd);
        setDexPx(n);
      })
      .catch(() => {});
    load();
    const id = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);
  // Sources whose real on-chain output was worse than their quote; left out until the pair or amount changes.
  const [off, setOff] = useState<Source[]>([]);
  useEffect(() => { setOff([]); }, [amount, fromIdx, toIdx]);

  // Copilot prefill ("swap 1 USDC to EURC"): on open, and while the page is already open.
  useEffect(() => {
    const apply = (p: { fromToken: string; toToken: string; amount: string }) => {
      const f = TOKENS.findIndex((t) => t.symbol.toLowerCase() === p.fromToken.toLowerCase());
      const t = TOKENS.findIndex((t) => t.symbol.toLowerCase() === p.toToken.toLowerCase());
      if (f < 0 || t < 0 || f === t) return;
      setFromIdx(f); setToIdx(t); setAmount(p.amount); setPicked(null);
    };
    const stored = takeCopilotPrefill("swap");
    if (stored) apply(stored);
    const onFill = (e: Event) => {
      const p = (e as CustomEvent<CopilotPrefill>).detail;
      if (p?.kind !== "swap") return;
      clearCopilotPrefill();
      apply(p);
    };
    window.addEventListener(COPILOT_PREFILL_EVENT, onFill);
    return () => window.removeEventListener(COPILOT_PREFILL_EVENT, onFill);
  }, []);

  const from = TOKENS[fromIdx];
  const to = TOKENS[toIdx];
  let amountIn = 0n;
  try { amountIn = amount ? parseUnits(amount as `${number}`, from.decimals) : 0n; } catch { amountIn = 0n; }

  // Balance of the "from" token.
  useEffect(() => {
    if (!address) { setBalance(null); return; }
    let cancelled = false;
    pc.readContract({ address: from.address, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] })
      .then((b) => { if (!cancelled) setBalance(b); }).catch(() => { if (!cancelled) setBalance(null); });
    return () => { cancelled = true; };
  }, [address, fromIdx, tick]);

  // Balances of every listed token, for the token picker and the "Receive" side.
  useEffect(() => {
    if (!address) { setBals({}); return; }
    let cancelled = false;
    Promise.all(TOKENS.map((t) => pc.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] }).catch(() => null)))
      .then((res) => { if (cancelled) return; const m: Record<string, bigint> = {}; res.forEach((b, i) => { if (b !== null) m[TOKENS[i].symbol] = b; }); setBals(m); });
    return () => { cancelled = true; };
  }, [address, tick]);

  // Quotes from every source, in parallel, shortly after typing stops.
  useEffect(() => {
    setQuotes([]);
    if (amountIn <= 0n || fromIdx === toIdx || step === "busy") return;
    let cancelled = false;
    setQuoting(true);
    const t = setTimeout(async () => {
      const res = await Promise.all([
        off.includes("KyberSwap") ? Promise.resolve(null) : kyberQuote(from, to, amountIn),
        off.includes("De¹") ? Promise.resolve(null) : de1Quote(from, to, amountIn),
        off.includes("Uniswap") ? Promise.resolve(null) : uniQuote(from, to, amountIn, address ?? QUOTE_ADDRESS),
        lifiQuote(from, to, amountIn, address ?? QUOTE_ADDRESS),
      ]);
      if (cancelled) return;
      const singles = res.filter((q): q is Quote => !!q).sort(byOut);
      const d1 = res[1]?.raw as { inToken?: { address?: string; usd?: string }; outToken?: { address?: string; usd?: string } } | undefined;
      if (d1) setPx((m) => {
        const n = { ...m };
        for (const t of [d1.inToken, d1.outToken]) if (t?.address && Number(t.usd) > 0) n[t.address.toLowerCase()] = Number(t.usd);
        return n;
      });
      // FlowFi Route builds on the single-source quotes. The list is shown once, with FlowFi Route already in it,
      // so it doesn't jump; if FlowFi Route takes longer than 3s the list is shown without it.
      const ff = off.includes("FlowFi Route") ? null : await Promise.race([
        flowfiQuote(from, to, amountIn, singles).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), 3000)),
      ]);
      if (cancelled) return;
      if (ff) {
        // When FlowFi Route runs on a single source, that source's own row would show the same route twice, so it is left out.
        const legs = (ff.raw as FlowRaw).legs;
        const rest = legs.length === 1 ? singles.filter((q) => q.source !== legs[0].src) : singles;
        setQuotes([...rest, ff].sort(byOut));
      } else {
        setQuotes(singles);
      }
      setQuoting(false);
    }, 600);
    return () => { cancelled = true; clearTimeout(t); setQuoting(false); };
  }, [amount, fromIdx, toIdx, address, tick, off]);

  const best = quotes[0];
  const sel = quotes.find((q) => q.source === picked) ?? best;
  // "≈ $" value of an amount of a token, at its market price (not at this swap's rate, so the
  // received side shows what the tokens are really worth after price impact and fees).
  // Stablecoins: De¹'s price (USDC falls back to $1). Trending tokens (ARGUS, AF, COOL, ASTOCK, TOLLY):
  // DexScreener's price from the deepest pool. De¹'s price for those comes from its own thin pool and
  // can be far off (ASTOCK showed ~3x its real price). cirBTC: De¹'s price. No price, no "≈ $".
  const STABLE = ["USDC", "EURC", "USYC"];
  const pxFor = (t: Tok): number | undefined => {
    const a = t.address.toLowerCase(), sym = t.symbol.toUpperCase();
    if (STABLE.includes(sym)) return px[a] ?? (sym === "USDC" ? 1 : undefined);
    if (sym === "CIRBTC") return px[a];
    return dexPx[a];
  };
  const usdOf = (v: bigint, t: Tok) => { const p = pxFor(t); return p && Number.isFinite(p) ? `≈ $${(Number(formatUnits(v, t.decimals)) * p).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null; };
  const usd = (v: bigint) => usdOf(v, to);
  const insufficient = balance !== null && amountIn > balance;
  const minOut = sel ? (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n : 0n;

  function flip() { setFromIdx(toIdx); setToIdx(fromIdx); setAmount(""); setStep("idle"); setMsg(null); }

  async function swap() {
    if (!provider || !address || !sel) return;
    setStep("busy"); setHash(null);
    try {
      await switchToArc(provider);
      const wc = createWalletClient({ account: address as `0x${string}`, chain: arcMainnet, transport: custom(provider) });
      const me = address as `0x${string}`;

      // Build the exact transaction for the chosen source, and check it goes to that source's router.
      let txTo: string; let data: `0x${string}`; let value = 0n; let spender: string;
      if (sel.source === "FlowFi Route") {
        setMsg("Preparing FlowFi Route...");
        const st = await loadRouterState();
        if (st.paused) throw new Error("FlowFi Route is paused right now. Please pick another source.");
        const { legs } = sel.raw as FlowRaw;
        if (legs.some((l) => !st.ready.includes(l.src))) throw new Error("FlowFi Route changed. Nothing was sent. Please try again.");
        const built = await Promise.all(legs.map((l) => buildLeg(l, from, to, st.lifiDiamond)));
        const builtOut = built.reduce((s, b) => s + b.out, 0n);
        const minShown = (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
        if (builtOut < minShown) {
          setTick((t) => t + 1);
          throw new Error(`FlowFi Route's price changed to ${fmt(builtOut, to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);
        }
        // One transaction to FlowFi's router: it pulls the input once, runs each leg, and reverts unless
        // the total output reaches the minimum below. Output goes straight to the user.
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
        data = encodeFunctionData({
          abi: ROUTER_ABI, functionName: "swap",
          args: [from.address, to.address, amountIn, minShown,
            legs.map((l, i) => ({ target: built[i].target, spender: built[i].target, amountIn: l.amount, data: built[i].data, mode: 0 })),
            me, deadline],
        });
        txTo = FLOWFI_ROUTER;
        spender = FLOWFI_ROUTER;
      } else if (sel.source === "KyberSwap") {
        setMsg("Preparing the KyberSwap route...");
        const r = await fetch(`${KYBER_API}/route/build`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-client-id": "flowfi" },
          body: JSON.stringify({ routeSummary: sel.raw, sender: me, recipient: me, slippageTolerance: SLIPPAGE_BPS }),
        });
        const d = await r.json();
        if (!r.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build this route. Please try again.");
        txTo = String(d.data.routerAddress).toLowerCase();
        data = d.data.data;
        value = BigInt(d.data.transactionValue || 0);
        spender = txTo;
        if (txTo !== KYBER_ROUTER) throw new Error("Unexpected KyberSwap router address. Nothing was sent.");
        // The built route must still be as good as the price we showed (within slippage). If KyberSwap
        // re-priced it lower, stop before the wallet opens and refresh the quotes instead.
        const builtOut = BigInt(d.data.amountOut ?? 0);
        if (builtOut < (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n) {
          setTick((t) => t + 1);
          throw new Error(`KyberSwap's price changed to ${fmt(builtOut, to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);
        }
      } else if (sel.source === "De¹") {
        setMsg("Preparing the De¹ route...");
        const q = de1Params(from, to, amountIn, await de1Gas());
        q.set("account", me);
        const r = await fetch(`${DE1_API}/swap?${q}`);
        const d = await r.json();
        if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De¹ couldn't build this route. Please try again.");
        txTo = String(d.data.to).toLowerCase();
        data = d.data.data;
        value = BigInt(d.data.value || 0);
        spender = txTo;
        if (txTo !== DE1_ROUTER) throw new Error("Unexpected De¹ router address. Nothing was sent.");
        const builtOut = BigInt(d.data.outAmount ?? 0);
        if (builtOut < (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n) {
          setTick((t) => t + 1);
          throw new Error(`De¹'s price changed to ${fmt(builtOut, to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);
        }
      } else if (sel.source === "Uniswap") {
        setMsg("Getting a fresh Uniswap quote...");
        const q = await uniQuote(from, to, amountIn, me);
        const d = q?.raw as { quote?: { output?: { amount?: string } }; permitData?: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; values: Record<string, unknown> } | null; permitTransaction?: unknown } | undefined;
        if (!q || !d) throw new Error("Uniswap couldn't quote this route right now. Please try again.");
        if (q.out < (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n) {
          setTick((t) => t + 1);
          throw new Error(`Uniswap's price changed to ${fmt(q.out, to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);
        }
        // Uniswap spends tokens through Permit2: when the quote asks for it, the user signs a permit (a signature,
        // not a transaction) that lets the Universal Router take exactly this swap's tokens from Permit2.
        const { permitData, permitTransaction: _pt, ...quoteBody } = d;
        void _pt;
        let signature: string | undefined;
        if (permitData) {
          const v = permitData.values as { details?: { token?: string }; spender?: string };
          if (String(permitData.domain.verifyingContract ?? "").toLowerCase() !== PERMIT2
            || String(v.spender ?? "").toLowerCase() !== UNI_ROUTER
            || String(v.details?.token ?? "").toLowerCase() !== from.address.toLowerCase()) {
            throw new Error("Unexpected Uniswap permit. Nothing was signed.");
          }
          const domainTypes = ([["name", "string"], ["version", "string"], ["chainId", "uint256"], ["verifyingContract", "address"], ["salt", "bytes32"]] as const)
            .filter(([k]) => permitData.domain[k] !== undefined).map(([name, type]) => ({ name, type }));
          const primaryType = Object.keys(permitData.types).find((k) => k.startsWith("Permit") && !k.endsWith("Details")) ?? "PermitSingle";
          setMsg("Sign the Uniswap permit in your wallet (no gas)...");
          signature = await provider.request({
            method: "eth_signTypedData_v4",
            params: [me, JSON.stringify({ types: { EIP712Domain: domainTypes, ...permitData.types }, domain: permitData.domain, primaryType, message: permitData.values })],
          } as never) as string;
        }
        setMsg("Preparing the Uniswap route...");
        const r = await fetch("/api/uniswap/swap", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(permitData && signature ? { ...quoteBody, signature, permitData } : quoteBody),
        });
        const s = await r.json();
        if (!r.ok || !s?.swap?.data || s.swap.data === "0x") throw new Error("Uniswap couldn't build this route. Please try again.");
        txTo = String(s.swap.to).toLowerCase();
        data = s.swap.data;
        value = BigInt(s.swap.value || 0);
        spender = PERMIT2;
        if (txTo !== UNI_ROUTER) throw new Error("Unexpected Uniswap router address. Nothing was sent.");
      } else {
        setMsg("Getting a fresh LI.FI quote...");
        const q = await lifiQuote(from, to, amountIn, me);
        const tr = (q?.raw as { transactionRequest?: { to: string; data: `0x${string}`; value?: string }; estimate?: { approvalAddress?: string; toAmount?: string; toAmountMin?: string } } | undefined);
        if (!tr?.transactionRequest) throw new Error("LI.FI couldn't quote this route right now. Please try again.");
        const diamond = (await loadLifiDiamond())?.toLowerCase();
        txTo = tr.transactionRequest.to.toLowerCase();
        data = tr.transactionRequest.data;
        value = BigInt(tr.transactionRequest.value || 0);
        spender = String(tr.estimate?.approvalAddress ?? txTo).toLowerCase();
        if (!diamond || txTo !== diamond || spender !== diamond) throw new Error("Unexpected LI.FI router address. Nothing was sent.");
        // The fresh quote's guaranteed minimum must still meet the minimum we showed. If LI.FI
        // re-priced it lower, stop before the wallet opens and refresh the quotes instead.
        const freshMin = BigInt(tr.estimate?.toAmountMin ?? 0);
        if (freshMin < (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n) {
          setTick((t) => t + 1);
          throw new Error(`LI.FI's price changed to ${fmt(BigInt(tr.estimate?.toAmount ?? 0), to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);
        }
      }

      // Approve exactly the amount being swapped, only if needed.
      const allowance = await pc.readContract({ address: from.address, abi: erc20Abi, functionName: "allowance", args: [me, spender as `0x${string}`] });
      if (allowance < amountIn) {
        setMsg(`Approve ${from.symbol} in your wallet...`);
        const a = await wc.writeContract({ address: from.address, abi: erc20Abi, functionName: "approve", args: [spender as `0x${string}`, amountIn] });
        if ((await pc.waitForTransactionReceipt({ hash: a })).status === "reverted") throw new Error("The approval reverted. Nothing was swapped.");
      }

      // Aggregator numbers on Arc (even a router's return value) can be higher than what really arrives.
      // So dry-run the exact transaction and measure the user's real balance change of the token they receive.
      // If it is worse than the shown price (or can't be checked), stop, drop that source and use the next best one.
      if (sel.source !== "LI.FI") {
        setMsg("Checking the real output on-chain...");
        let realOut: bigint | null = null;
        try {
          const bal = { from: me, to: to.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [me] }) };
          const res = await pc.request({
            method: "eth_simulateV1" as never,
            params: [{ blockStateCalls: [{ calls: [bal, { from: me, to: txTo, data, value: toHex(value) }, bal] }] }, "latest"] as never,
          }) as { calls: { status: string; returnData: `0x${string}` }[] }[];
          const c = res?.[0]?.calls;
          if (c && c.length === 3 && c.every((x) => x.status === "0x1")) realOut = BigInt(c[2].returnData) - BigInt(c[0].returnData);
        } catch { realOut = null; }
        // Arc's RPC may not support eth_simulateV1. Fall back to a plain dry run of the same transaction and
        // read the router's own return value (first word = amount received). A revert here means a bad route.
        if (realOut === null) {
          try {
            const sim = await pc.call({ account: me, to: txTo as `0x${string}`, data, value });
            // Uniswap's Universal Router returns nothing, but its calldata carries the minimum output (0.5% slippage)
            // and the router reverts below it, so a dry run that doesn't revert already proves that minimum.
            if (sel.source === "Uniswap") realOut = (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
            else if (sim.data && sim.data.length >= 66) realOut = BigInt(sim.data.slice(0, 66));
          } catch { realOut = null; }
        }
        if (realOut === null || realOut < (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n) {
          const src = sel.source;
          setOff((o) => [...o, src]);
          setPicked(null);
          setTick((t) => t + 1);
          throw new Error(realOut === null
            ? `${src}'s route couldn't be verified on-chain, so we switched to the next best price. Nothing was sent. Check the new price and press Swap again.`
            : `${src} would really give ${fmt(realOut, to)} ${to.symbol}, less than shown, so we switched to the next best price. Nothing was sent. Check the new price and press Swap again.`);
        }
      }

      setMsg(`Confirm the swap in your wallet (via ${sel.source})...`);
      const h = await wc.sendTransaction({ to: txTo as `0x${string}`, data, value });
      setHash(h);
      if ((await receiptOrUnknown(pc, h)).status === "reverted") throw new Error("The swap reverted (price moved more than 0.5%). Nothing was swapped.");
      setStep("done"); setMsg(`Swapped ${amount} ${from.symbol} for ${to.symbol} via ${sel.source}.`); setAmount(""); setTick((t) => t + 1);
    } catch (e: unknown) {
      if (e instanceof TxOutcomeUnknown) { unconfirmed.set(e.hash); setStep("idle"); setMsg(null); return; }
      setStep("error"); setMsg(friendlyTxError(e, "Swap failed."));
    }
  }

  const can = !!provider && !!address && !!sel && amountIn > 0n && !insufficient && step !== "busy" && !unconfirmed.hash;
  const cta = !provider || !address ? "Connect wallet"
    : step === "busy" ? "Confirm in your wallet..."
    : !amount ? "Enter an amount"
    : insufficient ? `Not enough ${from.symbol}`
    : quoting ? "Finding the best price..."
    : !sel ? "No route for this pair right now"
    : `Swap via ${sel.source}`;

  // Choosing the token already on the other side swaps the two sides, like most swap apps.
  function pick(side: "from" | "to", i: number) {
    if (side === "from") { if (i === toIdx) setToIdx(fromIdx); setFromIdx(i); }
    else { if (i === fromIdx) setFromIdx(toIdx); setToIdx(i); }
    setPicker(null); setPq(""); setStep("idle"); setMsg(null);
  }

  // Token with the Arc badge, same look as FlowFi Swap / Bridge.
  const arcIcon = (symbol: string, size: number, ring: string) => (
    <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
      <TokenIcon symbol={symbol} size={size} />
      <span style={{ position: "absolute", right: -3, bottom: -3, border: `2px solid ${ring}`, borderRadius: 6, display: "inline-flex", background: ring }}>
        <img src="/logos/arc.jpg" alt="Arc" width={14} height={14} style={{ borderRadius: 4, objectFit: "cover", display: "block" }} />
      </span>
    </span>
  );

  const panel = (side: "from" | "to") => {
    const t = side === "from" ? from : to;
    const bal = side === "from" ? balance : (bals[to.symbol] ?? null);
    const value = side === "from" ? amountIn : (sel?.out ?? 0n);
    const usdText = value > 0n ? usdOf(value, t) : null;
    const chip = { border: "none", background: "#E3E8FD", color: BLUE, fontSize: 10.5, fontWeight: 800, padding: "2px 8px", borderRadius: 999, cursor: "pointer" } as const;
    return (
      <div style={{ background: "#F5F7FF", borderRadius: 20, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 8, position: "relative" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: MUTED, fontWeight: 600 }}>
          <span>{side === "from" ? "Sell" : "Receive"}</span>
          {bal !== null && (
            <span style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
              {fmt(bal, t)} {t.symbol}
              {side === "from" && bal > 0n && <>
                <button type="button" onClick={() => setAmount(formatUnits(bal / 4n, t.decimals))} style={chip}>25%</button>
                <button type="button" onClick={() => setAmount(formatUnits(bal / 2n, t.decimals))} style={chip}>50%</button>
                <button type="button" onClick={() => setAmount(formatUnits(bal, t.decimals))} style={chip}>MAX</button>
              </>}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <button type="button" disabled={step === "busy"} onClick={() => { setPq(""); setPicker(side); }}
            style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px 8px 8px", borderRadius: 999, border: "none", background: "#EAEDF8", color: INK, cursor: "pointer", flexShrink: 0, font: "inherit" }}>
            {arcIcon(t.symbol, 34, "#EAEDF8")}
            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", lineHeight: 1.2 }}>
              <span style={{ fontSize: 16, fontWeight: 700 }}>{t.symbol}</span>
              <span style={{ fontSize: 12, color: MUTED }}>Arc</span>
            </span>
            <ChevronRight size={16} color={MUTED} />
          </button>
          {side === "from" ? (
            <input className="ff-bps-amt" type="text" inputMode="decimal" placeholder="0.00" value={amount} disabled={step === "busy"} aria-label={`${from.symbol} amount`}
              onChange={(e) => { if (/^\d*\.?\d*$/.test(e.target.value)) { setAmount(e.target.value); setStep("idle"); setMsg(null); } }}
              style={{ fontSize: 30, fontWeight: 700, color: INK, padding: 0, minWidth: 0, width: "100%", textAlign: "right" }} />
          ) : (
            <div style={{ fontSize: 30, fontWeight: 700, color: sel ? INK : "#B5B3BE", textAlign: "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
              {sel ? fmt(sel.out, to) : quoting ? "…" : "0.00"}
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: MUTED, minHeight: 15, gap: 8 }}>
          <span>{side === "to" && sel && amountIn > 0n
            ? `1 ${to.symbol} = ${(Number(formatUnits(amountIn, from.decimals)) / Number(formatUnits(sel.out, to.decimals))).toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${from.symbol}`
            : ""}</span>
          <span>{usdText ?? ""}</span>
        </div>

      </div>
    );
  };

  // Token picker: same window as FlowFi Swap / Bridge, Arc tokens only (Best price swaps on Arc).
  const pickerModal = (() => {
    if (!picker) return null;
    const cur = picker === "from" ? fromIdx : toIdx;
    const s = pq.trim().toLowerCase();
    const rows = TOKENS.map((o, i) => ({ o, i })).filter(({ o }) => !s || o.symbol.toLowerCase().includes(s) || o.address.toLowerCase() === s);
    const held = rows.filter(({ o }) => (bals[o.symbol] ?? 0n) > 0n);
    const rest = rows.filter(({ o }) => !((bals[o.symbol] ?? 0n) > 0n));
    const row = ({ o, i }: { o: Tok; i: number }) => {
      const b = bals[o.symbol];
      const v = b && b > 0n ? usdOf(b, o) : null;
      return (
        <button key={o.symbol} type="button" onClick={() => pick(picker, i)} className="ff-bp-row"
          style={{ font: "inherit", width: "100%", display: "flex", alignItems: "center", gap: 14, padding: "10px 12px", borderRadius: 14, border: "none", cursor: "pointer", color: INK, textAlign: "left" }}>
          {arcIcon(o.symbol, 42, "#FFFFFF")}
          <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, lineHeight: 1.3 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 16, fontWeight: 700 }}>
              {o.symbol}
              {i === cur && <span style={{ width: 18, height: 18, borderRadius: 99, background: BLUE, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Check size={11} color="#FFFFFF" strokeWidth={3} /></span>}
            </span>
            <span style={{ fontSize: 12.5, color: MUTED }}>Arc</span>
          </span>
          {b !== undefined && b > 0n && (
            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, lineHeight: 1.3 }}>
              <span style={{ fontSize: 15, fontWeight: 700 }}>{fmt(b, o)} <span style={{ fontSize: 12.5, fontWeight: 600, color: MUTED }}>{o.symbol}</span></span>
              {v && <span style={{ fontSize: 12.5, color: MUTED }}>{v}</span>}
            </span>
          )}
        </button>
      );
    };
    const close = () => { setPicker(null); setPq(""); };
    return (
      <>
        <style>{`
          .ff-bp-row { background: transparent; transition: background 0.12s; }
          .ff-bp-row:hover { background: #F2F4FB; }
          .ff-bp-group { background: #FFFFFF; border: 1px solid #ECEEF6; border-radius: 16px; padding: 4px; margin-bottom: 6px; }
          .ff-bp-group > .ff-bp-row + .ff-bp-row { border-top: 1px solid #F0F1F7 !important; border-radius: 0 !important; }
          .ff-bp-search:focus-within { border-color: #3D5AF1 !important; box-shadow: 0 0 0 3px rgba(61,90,241,0.12); }
          @keyframes ff-bp-up { from { transform: translateY(30px); opacity: 0.6; } to { transform: translateY(0); opacity: 1; } }
          @keyframes ff-bp-in { from { opacity: 0; transform: translate(-50%,-48%) scale(0.98); } to { opacity: 1; transform: translate(-50%,-50%) scale(1); } }
        `}</style>
        <div onClick={close} style={{ position: "fixed", inset: 0, zIndex: 40, background: "rgba(22,21,28,0.4)", backdropFilter: "blur(2px)" }} />
        <div style={isMobile
          ? { position: "fixed", zIndex: 41, left: 0, right: 0, bottom: 0, height: "80vh", background: "#FFFFFF", borderRadius: "24px 24px 0 0", boxShadow: "0 -20px 60px -20px rgba(22,21,28,0.45)", display: "flex", flexDirection: "column", overflow: "hidden", animation: "ff-bp-up 0.2s ease-out" }
          : { position: "fixed", zIndex: 41, top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: "min(480px, 95vw)", height: "min(620px, 88vh)", background: "#FFFFFF", borderRadius: 26, boxShadow: "0 40px 100px -24px rgba(22,21,28,0.5)", display: "flex", flexDirection: "column", overflow: "hidden", animation: "ff-bp-in 0.18s ease-out" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: isMobile ? "16px 16px 12px" : "20px 24px 16px" }}>
            <span style={{ display: "flex", alignItems: "center", gap: isMobile ? 10 : 12 }}>
              <FlowFiMark size={isMobile ? 28 : 32} />
              <span style={{ fontSize: 19, fontWeight: 800, letterSpacing: "-0.01em" }}><span style={{ color: INK }}>Flow</span><span style={{ color: BLUE }}>Fi</span></span>
              <span style={{ width: 1, height: 22, background: LINE }} />
              <span style={{ fontSize: 18, fontWeight: 700, color: INK }}>Select token</span>
            </span>
            <button type="button" onClick={close} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", display: "flex", padding: 4 }}><X size={18} color={MUTED} /></button>
          </div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, gap: 8, margin: isMobile ? "0 12px 12px" : "0 20px 20px", background: "#F7F8FD", border: "1px solid #ECEEF6", borderRadius: 18, padding: 12 }}>
            <label className="ff-bp-search" style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 14, background: "#FFFFFF", border: `1px solid ${LINE}`, flexShrink: 0 }}>
              <Search size={17} color={MUTED} />
              <input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Search a token or paste address" aria-label="Search a token"
                style={{ font: "inherit", border: "none", outline: "none", background: "transparent", fontSize: 15, color: INK, width: "100%" }} />
            </label>
            <div style={{ overflowY: "auto", flex: 1 }}>
              {rows.length === 0 && <div style={{ padding: 14, fontSize: 13, color: MUTED }}>No tokens found.</div>}
              {held.length > 0 && <div style={{ fontSize: 15, fontWeight: 800, color: INK, padding: "6px 6px 8px" }}>Your tokens</div>}
              {held.length > 0 && <div className="ff-bp-group">{held.map(row)}</div>}
              {rest.length > 0 && <div style={{ fontSize: 15, fontWeight: 800, color: INK, padding: held.length > 0 ? "22px 6px 8px" : "6px 6px 8px", marginTop: held.length > 0 ? 6 : 0, borderTop: held.length > 0 ? `1px solid ${LINE}` : "none" }}>Tokens on Arc</div>}
              {rest.length > 0 && <div className="ff-bp-group">{rest.map(row)}</div>}
            </div>
          </div>
        </div>
      </>
    );
  })();

  // Quotes: beside the form on desktop (like LI.FI's routes panel), inside it on mobile.
  const quotesBox = quotes.length > 0 ? (
        <div style={{ border: "1px solid #C9D3FB", borderRadius: 18, padding: 8, background: "linear-gradient(135deg, #F3F6FF 0%, #E6ECFF 100%)", display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "2px 12px 4px", fontSize: 12, fontWeight: 700, color: INK }}>
            <span>Quotes</span>
            <span style={{ fontSize: 11, fontWeight: 600, color: BLUE, background: "#FFFFFF", padding: "2px 9px", borderRadius: 999, border: "1px solid #C9D3FB" }}>{quotes.length} {quotes.length === 1 ? "source" : "sources"}</span>
          </div>
          {quotes.map((q, i) => {
            const win = i === 0;
            const on = q.source === sel?.source;
            // FlowFi Route names no underlying source; it only says when it splits the swap.
            const split = q.source === "FlowFi Route" && (q.raw as FlowRaw).legs.length > 1 ? "Split route" : null;
            const sub = [split, usd(q.out)].filter(Boolean);
            return (
              <button key={q.source} type="button" role="radio" aria-checked={on} disabled={step === "busy"}
                onClick={() => { setPicked(win ? null : q.source); setStep("idle"); setMsg(null); }}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, width: "100%", padding: on ? "10px 12px" : "8px 12px", borderRadius: 12, fontSize: 12.5, cursor: "pointer", textAlign: "left", font: "inherit",
                  border: "none", background: on ? "#FFFFFF" : "transparent", borderLeft: on ? `4px solid ${BLUE}` : "4px solid transparent", boxShadow: on ? "0 6px 18px -8px rgba(61,90,241,0.45)" : "none" }}>
                <span style={{ color: on ? INK : "#6B6878", fontWeight: on ? 700 : 600, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
                  {q.source === "FlowFi Route"
                    ? <span style={{ display: "inline-flex", flexShrink: 0, opacity: on ? 1 : 0.8 }}><FlowFiMark size={22} /></span>
                    : <img src={LOGOS[q.source]} alt="" width={22} height={22} style={{ borderRadius: 999, flexShrink: 0, opacity: on ? 1 : 0.8 }} />}
                  {q.source}
                  {win && quotes.length > 1 && <span style={{ fontSize: 10.5, fontWeight: 700, color: "#FFFFFF", background: "#10B981", padding: "2px 8px", borderRadius: 999, whiteSpace: "nowrap" }}>Best price</span>}
                </span>
                <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.25, flexShrink: 0 }}>
                  <span style={{ color: on ? BLUE : "#6B6878", fontWeight: on ? 800 : 600, fontSize: on ? 14.5 : 12.5, whiteSpace: "nowrap" }}>{fmt(q.out, to)} {to.symbol}</span>
                  {sub.length > 0 && <span style={{ fontSize: 10.5, color: "#8A8798", fontWeight: 500, whiteSpace: "nowrap" }}>{sub.join(" · ")}</span>}
                </span>
              </button>
            );
          })}
          {quotes.length > 1 && <span style={{ padding: "2px 12px", fontSize: 11, color: MUTED }}>Tap a source to swap with it instead.</span>}
          <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px 4px", fontSize: 12, color: MUTED, borderTop: "1px solid #C9D3FB" }}>
            <span>Minimum received (0.5% slippage)</span>
            <span>{fmt(minOut, to)} {to.symbol}</span>
          </div>
        </div>
  ) : null;

  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "flex-start", gap: 16 }}>
    <div style={{ flex: "0 1 480px", width: "100%", maxWidth: 480, background: "#FFFFFF", border: `1px solid ${LINE}`, borderRadius: 28, padding: "1.1rem", boxShadow: "0 24px 60px -16px rgba(61,90,241,0.18)", display: "flex", flexDirection: "column", gap: 12 }}>
      <style>{`.ff-bps-amt, .ff-bps-amt:focus { outline: none !important; box-shadow: none !important; border: none !important; background: transparent !important; }`}</style>

      {panel("from")}

      <button type="button" onClick={flip} aria-label="Switch tokens" disabled={step === "busy"}
        style={{ alignSelf: "center", width: 38, height: 38, borderRadius: 12, border: "4px solid #FFFFFF", background: "#E3E8FD", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", margin: "-23px 0", zIndex: 2 }}>
        <ArrowDown size={16} color={BLUE} />
      </button>

      {panel("to")}

      {isMobile && quotesBox}

      {msg && (
        <div style={{ padding: "10px 12px", borderRadius: 12, fontSize: 12.5, lineHeight: 1.5, background: step === "done" ? "#E7F7EF" : step === "error" ? "#FDECEC" : "#FFF8EC", color: step === "done" ? "#0B7A53" : step === "error" ? "#B91C1C" : "#6A4308", display: "flex", gap: 8 }}>
          {step === "done" && <Check size={16} style={{ flexShrink: 0, marginTop: 2 }} />}
          <span>{msg}{hash && <> · <a href={`https://arc.etherscan.io/tx/${hash}`} target="_blank" rel="noopener noreferrer" style={{ color: BLUE, fontWeight: 600 }}>View tx ↗</a></>}</span>
        </div>
      )}

      {unconfirmed.hash && <UnconfirmedTxNotice client={pc} hash={unconfirmed.hash} explorer="https://arc.etherscan.io" onDismiss={() => unconfirmed.set(null)}
        onResolved={(status) => { unconfirmed.set(null); setStep(status === "reverted" ? "error" : "done"); setMsg(status === "reverted" ? "The swap reverted. Nothing was swapped." : "Your swap went through."); if (status !== "reverted") setAmount(""); setTick((t) => t + 1); }} />}

      <button type="button" onClick={!provider || !address ? onConnect : swap} disabled={(!provider || !address) ? !onConnect : !can}
        style={{ height: 52, borderRadius: 999, border: "none", background: (!provider || !address) || can ? BLUE : "#EEEDF5", color: (!provider || !address) || can ? "#FFFFFF" : "#8A8798", fontSize: 16, fontWeight: 700, cursor: (!provider || !address) || can ? "pointer" : "not-allowed" }}>
        {cta}
      </button>

      <p style={{ margin: 0, fontSize: 11.5, color: MUTED, textAlign: "center", lineHeight: 1.5 }}>
        Best price across FlowFi Route, KyberSwap, De¹, Uniswap and LI.FI on Arc. You sign every step in your own wallet.
      </p>
    </div>
    {pickerModal}
    {!isMobile && quotesBox && (
      <div style={{ flex: "0 1 380px", width: "100%", maxWidth: 380, background: "#FFFFFF", border: `1px solid ${LINE}`, borderRadius: 28, padding: "1.1rem", boxShadow: "0 24px 60px -16px rgba(61,90,241,0.18)" }}>
        {quotesBox}
      </div>
    )}
    </div>
  );
}
