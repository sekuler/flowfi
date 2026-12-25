import { useState, useEffect, useRef } from "react";
import { takeCopilotPrefill, clearCopilotPrefill, COPILOT_PREFILL_EVENT, type CopilotPrefill } from "../copilotPrefill";
import { createPublicClient, http, erc20Abi, formatUnits, parseUnits } from "viem";
import type { EIP1193Provider } from "viem";
import { ArrowDown, Check, ChevronRight, Search, X } from "lucide-react";
import FlowFiMark from "./FlowFiMark";
import OnTop from "./OnTop";
import { noteArcTx, shortAmount } from "../activity";
import { TxOutcomeUnknown, useUnconfirmedTx, UnconfirmedTxNotice, friendlyTxError } from "./UnconfirmedTx";
import { arcMainnet } from "../chains";
import { TokenIcon } from "./TokenIcon";
import { useIsMobile } from "../useIsMobile";
import { flowfiRouteQuote, type FlowfiRouteQuote, type KnownQuote, type LegSource } from "./flowfiRoute";
import { kyberQuote, de1Quote, lifiQuote, uniQuote, fairOut, byOut, runBestPriceSwap, PriceChanged, SourceDropped, SLIPPAGE_BPS, QUOTE_ADDRESS, type KeptRates, type Quote, type Source } from "./bestPriceExec";
import { priceImpact, IMPACT_WARN, IMPACT_STOP } from "./swapSafety";
import { useMoveNews, type OnMove } from "./flowmap/watchSends";

// Same-chain swaps on Arc Mainnet, routed to whichever source gives the most output.
// Each source is asked for a quote in parallel (KyberSwap, De¹, Uniswap and LI.FI); the best one is
// shown and used. FlowFi (the source) is FlowFi's own onchain router: it can split one swap across several
// sources in a single transaction. The swap is signed by the user's own connected wallet; FlowFi holds nothing.
// Quotes, safety checks and sending are in bestPriceExec.ts and swapSafety.ts; this file is the screen.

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

const BLUE = "#3D5AF1";
const INK = "#16151C";
const MUTED = "#5E5B6B";
const LINE = "#E7E4DD";

const pc = createPublicClient({ chain: arcMainnet, transport: http() });

// FlowFi shows the FlowFi mark instead of an image file.
const LOGOS: Record<Exclude<Source, "FlowFi">, string> = { "KyberSwap": "/logos/kyberswap.svg", "De¹": "/logos/de1.png", "Uniswap": "/logos/uniswap.svg", "LI.FI": "/logos/lifi.svg" };

const fmt = (v: bigint, t: Tok) => Number(formatUnits(v, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: t.decimals === 8 ? 8 : 4 });

// `prefill` and `onMove`: see NativeCctpBridge.tsx.
export default function BestPriceSwap({ address, provider, onConnect, prefill, onMove }: { address?: string; provider?: EIP1193Provider; onConnect?: () => void; prefill?: { from: string; to: string; amount: string }; onMove?: OnMove }) {
  const isMobile = useIsMobile();
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(1);
  const [amount, setAmount] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  // The source the user picked in the Quotes list (null = the best price). If it drops out, the best one is used.
  const [picked, setPicked] = useState<string | null>(null);
  // What this amount would bring without price impact, asked together with the quotes (null = unknown).
  const [fair, setFair] = useState<bigint | null>(null);
  const rates = useRef<KeptRates>(new Map());
  const [quoting, setQuoting] = useState(false);
  const [step, setStep] = useState<"idle" | "busy" | "done" | "error">("idle");
  useMoveNews(onMove, step);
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
    if (prefill) apply({ fromToken: prefill.from, toToken: prefill.to, amount: prefill.amount });
    else if (stored) apply(stored);
    const onFill = (e: Event) => {
      const p = (e as CustomEvent<CopilotPrefill>).detail;
      if (p?.kind !== "swap") return;
      clearCopilotPrefill();
      apply(p);
    };
    window.addEventListener(COPILOT_PREFILL_EVENT, onFill);
    return () => window.removeEventListener(COPILOT_PREFILL_EVENT, onFill);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    setQuotes([]); setFair(null);
    if (amountIn <= 0n || fromIdx === toIdx || step === "busy") return;
    let cancelled = false;
    setQuoting(true);
    const t = setTimeout(async () => {
      const fairP = fairOut(from, to, amountIn, dexPx[from.address.toLowerCase()], rates.current);
      const res = await Promise.all([
        off.includes("KyberSwap") ? Promise.resolve(null) : kyberQuote(from, to, amountIn),
        off.includes("De¹") ? Promise.resolve(null) : de1Quote(from, to, amountIn),
        off.includes("Uniswap") ? Promise.resolve(null) : uniQuote(from, to, amountIn, address ?? QUOTE_ADDRESS),
        off.includes("LI.FI") ? Promise.resolve(null) : lifiQuote(from, to, amountIn, address ?? QUOTE_ADDRESS),
      ]);
      if (cancelled) return;
      const singles = res.filter((q): q is Quote => !!q).sort(byOut);
      const d1 = res[1]?.raw as { inToken?: { address?: string; usd?: string }; outToken?: { address?: string; usd?: string } } | undefined;
      if (d1) setPx((m) => {
        const n = { ...m };
        for (const t of [d1.inToken, d1.outToken]) if (t?.address && Number(t.usd) > 0) n[t.address.toLowerCase()] = Number(t.usd);
        return n;
      });
      // FlowFi builds on the single-source quotes. The list is shown once, with FlowFi already in it,
      // so it doesn't jump. FlowFi runs its route onchain before showing it (see flowfiRoute.ts), which takes a few seconds;
      // if it takes longer than 8s the list is shown without it.
      // Full-amount quotes already in hand are reused by the FlowFi route instead of asking those sources again.
      const known: Partial<Record<LegSource, KnownQuote>> = {};
      for (const q of singles) if (q.source === "KyberSwap" || q.source === "De¹" || q.source === "Uniswap") known[q.source] = { out: q.out, raw: q.raw };
      const ff = off.includes("FlowFi") ? null : await Promise.race([
        flowfiRouteQuote(from, to, amountIn, known, () => !cancelled).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), 8000)),
      ]);
      if (cancelled) return;
      if (ff) {
        // A source whose quote is higher than what it really paid onchain (e.g. a token with a transfer tax) is shown
        // at the real amount, so no row promises more than arrives.
        for (const q of singles) {
          const real = ff.verified?.[q.source as LegSource];
          if (real !== undefined && real < q.out) q.out = real;
        }
        singles.sort(byOut);
        // When FlowFi runs on a single source, that source's own row would show the same route twice, so it is left out.
        const rest = ff.legs.length === 1 ? singles.filter((q) => q.source !== ff.legs[0].src) : singles;
        setQuotes([...rest, { source: "FlowFi" as const, out: ff.out, raw: ff }].sort(byOut));
      } else {
        setQuotes(singles);
      }
      const f = await fairP;
      if (cancelled) return;
      setFair(f && f !== "small" ? f.out : null);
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
  // What the swap loses because of its size (a thin pool, or an extra zero in the amount). From IMPACT_STOP on, the
  // user has to say yes to that loss first; the yes only counts for this pair and amount.
  const impact = sel && !quoting ? priceImpact(sel.out, fair) : null;
  const lossKey = `${from.symbol}>${to.symbol}:${amount}`;
  const [lossOk, setLossOk] = useState<string | null>(null);
  const bigLoss = impact !== null && impact >= IMPACT_STOP;
  const insufficient = balance !== null && amountIn > balance;
  const minOut = sel ? (sel.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n : 0n;

  function flip() { setFromIdx(toIdx); setToIdx(fromIdx); setAmount(""); setStep("idle"); setMsg(null); }

  async function swap() {
    if (!provider || !address || !sel) return;
    setStep("busy"); setHash(null);
    try {
      await runBestPriceSwap({ sel, from, to, amountIn, me: address as `0x${string}`, provider, onStatus: setMsg, onSent: (h) => {
        setHash(h);
        noteArcTx(address, h, { kind: "swap", title: `Swap ${shortAmount(amount)} ${from.symbol} to ${to.symbol}`, symbol: from.symbol, via: sel.source, open: { tab: "mainnetswap" } });
      } });
      setStep("done"); setMsg(`Swapped ${amount} ${from.symbol} for ${to.symbol} via ${sel.source}.`); setAmount(""); setTick((t) => t + 1);
    } catch (e: unknown) {
      if (e instanceof TxOutcomeUnknown) { unconfirmed.set(e.hash); setStep("idle"); setMsg(null); return; }
      if (e instanceof SourceDropped) { const src = e.source; setOff((o) => [...o, src]); setPicked(null); }
      if (e instanceof SourceDropped || e instanceof PriceChanged) setTick((t) => t + 1);
      setStep("error"); setMsg(e instanceof SourceDropped || e instanceof PriceChanged ? e.message : friendlyTxError(e, "Swap failed."));
    }
  }

  const can = !!provider && !!address && !!sel && amountIn > 0n && !insufficient && step !== "busy" && !unconfirmed.hash && (!bigLoss || lossOk === lossKey);
  const cta = !provider || !address ? "Connect wallet"
    : step === "busy" ? "Confirm in your wallet..."
    : !amount ? "Enter an amount"
    : insufficient ? `Not enough ${from.symbol}`
    : quoting ? "Finding the best price..."
    : !sel ? "No route for this pair right now"
    : bigLoss && lossOk !== lossKey ? "Confirm the loss to continue"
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
      <OnTop>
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
                style={{ font: "inherit", border: "none", outline: "none", boxShadow: "none", background: "transparent", fontSize: 15, color: INK, width: "100%" }} />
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
      </OnTop>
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
            // FlowFi names no underlying source; it only says when it splits the swap.
            const split = q.source === "FlowFi" && (q.raw as FlowfiRouteQuote).legs.length > 1 ? "Split route" : null;
            const sub = [split, usd(q.out)].filter(Boolean);
            return (
              <button key={q.source} type="button" role="radio" aria-checked={on} disabled={step === "busy"}
                onClick={() => { setPicked(win ? null : q.source); setStep("idle"); setMsg(null); }}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, width: "100%", padding: on ? "10px 12px" : "8px 12px", borderRadius: 12, fontSize: 12.5, cursor: "pointer", textAlign: "left", font: "inherit",
                  border: "none", background: on ? "#FFFFFF" : "transparent", borderLeft: on ? `4px solid ${BLUE}` : "4px solid transparent", boxShadow: on ? "0 6px 18px -8px rgba(61,90,241,0.45)" : "none" }}>
                <span style={{ color: on ? INK : "#6B6878", fontWeight: on ? 700 : 600, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
                  {q.source === "FlowFi"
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

      {impact !== null && impact >= IMPACT_WARN && step !== "done" && (
        <div role="alert" style={{ padding: "10px 12px", borderRadius: 12, fontSize: 12.5, lineHeight: 1.5, background: bigLoss ? "#FDECEC" : "#FFF8EC", color: bigLoss ? "#B91C1C" : "#6A4308" }}>
          <strong>You would lose about {impact >= 10 ? Math.round(impact) : Number(impact.toFixed(1))}% on this swap.</strong> There isn't enough liquidity for this amount. Try a smaller one.
          {bigLoss && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontWeight: 600, cursor: "pointer" }}>
              <input type="checkbox" checked={lossOk === lossKey} disabled={step === "busy"} onChange={(e) => setLossOk(e.target.checked ? lossKey : null)} style={{ width: 16, height: 16, accentColor: "#B91C1C" }} />
              I understand and want to swap anyway
            </label>
          )}
        </div>
      )}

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
        Best price across FlowFi, KyberSwap, De¹, Uniswap and LI.FI on Arc. You sign every step in your own wallet.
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
