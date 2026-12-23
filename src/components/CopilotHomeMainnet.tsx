import { useState, useEffect } from "react";
import type { EIP1193Provider } from "viem";
import { TokenIcon } from "./TokenIcon";
import NetworkGuard from "./NetworkGuard";
import { useIsMobile } from "../useIsMobile";
import { getFormattedMarketAnalysis } from "../marketData";
import { ArrowRight, Zap, Repeat, Plus, Send, CheckCircle2, XCircle, Clock, Sparkles, Check, Maximize2, Minimize2, X, Droplet, Eye, EyeOff, Layers } from "lucide-react";
import SendOnArc from "./SendOnArc";
import BatchSendOnArc from "./BatchSendOnArc";
import RequestPayment from "./RequestPayment";
import { takePayLink, type PayLink } from "../payLink";
import CircleAllianceCard from "./CircleAllianceCard";
import Sparkline from "./Sparkline";
import { everyWhileUsed } from "./whileUsed";
import { listOf, usePortfolio, type MainnetBalances, type Part } from "./usePortfolio";
import { otherChainName, type OtherChain } from "./otherChains";
import { USDC_LOGO, EURC_LOGO } from "./tokenLogos";
import { loadLifiDiamond, describeTx, metaFor, counterpartOf, fetchAllActivity, txLink, type Tx } from "./txUtils";
import { T, glass, heroBlue } from "./mainnetTheme";
import { setCopilotPrefill } from "../copilotPrefill";

// Mainnet counterpart to CopilotHome.tsx (which stays as-is, Arc Testnet
// only). Two states:
//   - First visit / empty wallet: dark welcome hero with Add funds + Bridge,
//     a 3-step "Get started" checklist, and the Copilot with new-user
//     questions. Recent activity is hidden while there is none.
//   - Funded wallet: headline + net worth card + Bridge/Swap/Send with a Sui
//     card beside it, then assets and recent activity, Trending, Copilot.
// The net-worth chart is drawn from daily snapshots this browser records
// (see usePortfolio.ts), never from made-up data.
// "Ask your wallet" does real token/market analysis via
// getFormattedMarketAnalysis() and falls back to a question answered from
// Arc MAINNET's own recent activity (arcscan-proxy `network=mainnet`).

interface Props {
  address: string;
  balances: MainnetBalances;
  /** Reads the wallet balances again. */
  onRetry: () => void;
  onNavigate: (tab: "mainnetbridge" | "mainnetswap" | "mainnethistory" | "dashboardmainnet" | "print") => void;
  provider?: EIP1193Provider;
}

// One row of the "Trending on Arc" card, from /api/market-analysis?topic=trending (DexScreener, 60s cache).
interface TrendingToken {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number;
  change24h: number;
  volume24h: number;
  liquidityUsd: number;
  tradesPerHour: number;
  spark: number[];
}

// Small prices ($0.000161) keep their significant digits instead of rounding to $0.00.
const fmtPrice = (n: number) => "$" + (n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : n.toLocaleString("en-US", { maximumSignificantDigits: 3 }));
const fmtUsdShort = (n: number) => "$" + (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(2) + "K" : n.toFixed(0));

// Dollar amounts without forced trailing zeros ("$0.2", "$100"); cirBTC, WETH and very small amounts at most 6 decimals.
const fmtUsd = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtAmount = (amount: string, symbol: string) => {
  const n = Number(amount);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: symbol === "cirBTC" || symbol === "WETH" || Math.abs(n) < 0.01 ? 6 : 2 }) : amount;
};

const chainsLine = (chains: OtherChain[]) => {
  const names = chains.filter((c) => c.value > 0).map((c) => otherChainName(c.chain));
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
};

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const ANALYSIS_SECTION_HEADERS = new Set([
  "TIMEFRAME", "KEY LEVELS", "MULTI-TIMEFRAME INSIGHT", "WHAT TO WATCH",
  "Tokenomics", "Token Vesting & Unlocks", "PRICE STABILITY", "STABILITY NOTE", "Supply",
  "TOP PROTOCOLS", "STABLECOINS", "ECOSYSTEM INSIGHT",
]);

// Design tokens (home only)
const INK = T.ink;
const ACCENT = "#3D5AF1";
const ACCENT_SOFT = "#EEF1FE";
const LINE = "rgba(15,27,61,0.08)";
const MUTED = T.muted;
const SOFT_BG = "rgba(255,255,255,0.75)";

function isAnalysisMessage(text: string): boolean {
  const firstLine = text.split("\n")[0] ?? "";
  return /TIMEFRAME|PRICE STABILITY|TOP PROTOCOLS/.test(text) && !firstLine.startsWith("Elimdeki");
}

function renderAnalysis(content: string) {
  const lines = content.split("\n");
  return (
    <div style={{ textAlign: "left" }}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (i === 0) return <div key={i} style={{ fontSize: 14, fontWeight: 700, color: INK }}>{line}</div>;
        if (i === 1 && line.startsWith("$")) return <div key={i} className="ffh-mono" style={{ fontSize: 16, fontWeight: 600, color: ACCENT, marginBottom: 4 }}>{line}</div>;
        if (ANALYSIS_SECTION_HEADERS.has(trimmed)) return <div key={i} style={{ marginTop: 8, fontSize: 10, fontWeight: 700, color: ACCENT, textTransform: "uppercase", letterSpacing: 0.5 }}>{trimmed}</div>;
        if (trimmed.startsWith("⚠️")) return <div key={i} style={{ marginTop: 6, fontSize: 10, color: "#6B6876" }}>{line}</div>;
        if (!trimmed) return <div key={i} style={{ height: 2 }} />;
        return <div key={i} style={{ fontSize: 12.5, color: "#3F3D48", lineHeight: 1.5 }}>{line}</div>;
      })}
    </div>
  );
}

const PART_COLORS: Record<Part["key"], string> = { wallet: "#7CC0FF", earn: "#7CF2B4", collateral: "#FFB98A", gateway: "#C4B5FD", other: "#FFE08A", debt: "#FFB4B4" };

const QUESTIONS_NEW = [
  "How do I get USDC on Arc?",
  "What can I do with FlowFi?",
  "How does bridging work?",
];

const QUESTIONS_FUNDED = [
  "How much USDC do I have?",
  "Find my last transaction",
  "How much have I sent in total?",
];

// The Sui card's orb: the coin keeps turning while two lights orbit it, passing behind and in front.
// Stands still for people who asked their system to reduce motion.
function SuiOrb() {
  const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const ring = "M 8 80 a 102 36 0 1 0 204 0 a 102 36 0 1 0 -204 0";
  const orbit = (half: "back" | "front") => (
    <svg viewBox="0 0 220 160" width={220} height={160} style={{ position: "absolute", inset: 0, zIndex: half === "back" ? 0 : 2, overflow: "visible" }}>
      <defs>
        <clipPath id={`ffh-orbit-${half}`}><rect x="-30" y={half === "back" ? -40 : 80} width="280" height="120" /></clipPath>
      </defs>
      <g transform="rotate(-18 110 80)" clipPath={`url(#ffh-orbit-${half})`}>
        <path d={ring} fill="none" stroke="rgba(150,190,255,0.55)" strokeWidth="1.5" />
        {!still && [0, 1].map((i) => (
          <g key={i}>
            <circle r="9" fill="rgba(124,192,255,0.3)" />
            <circle r="4" fill="#E6F3FF" />
            <animateMotion dur="5s" begin={`${-2.5 * i}s`} repeatCount="indefinite" path={ring} />
          </g>
        ))}
      </g>
    </svg>
  );
  return (
    <span aria-hidden="true" style={{ position: "relative", width: 220, height: 160, alignSelf: "flex-end", marginRight: -40, marginTop: -14, display: "block" }}>
      {orbit("back")}
      <span className="ffh-sui-float" style={{ position: "absolute", left: 62, top: 32, width: 96, height: 96, zIndex: 1, display: "block", perspective: 500 }}>
        <span className="ffh-sui-coin" style={{ width: "100%", height: "100%", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(145deg, #8FCBFF 0%, #2F7BF0 100%)", border: "2px solid rgba(255,255,255,0.45)", boxSizing: "border-box", boxShadow: "inset 0 3px 0 rgba(255,255,255,0.5), inset 0 -8px 18px rgba(10,50,150,0.45)" }}>
          <Droplet size={46} color="#FFFFFF" />
        </span>
      </span>
      {orbit("front")}
    </span>
  );
}

export default function CopilotHomeMainnet({ address, balances, onRetry, onNavigate, provider }: Props) {
  const isMobile = useIsMobile();
  const [txs, setTxs] = useState<Tx[]>([]);
  const [loading, setLoading] = useState(true);
  const [swapped, setSwapped] = useState(false);
  const [diamond, setDiamond] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  // Copilot card can be opened full-size (button in its header; Esc or the backdrop closes it).
  const [expanded, setExpanded] = useState(false);
  // A payment request link (?pay=…) opens Send with the form filled in.
  const [payLink] = useState<PayLink | null>(() => takePayLink());
  const [sendOpen, setSendOpen] = useState(!!payLink);
  const [sendMode, setSendMode] = useState<"single" | "batch" | "request">("single");
  const [trending, setTrending] = useState<TrendingToken[] | null>(null);
  const [trendingFailed, setTrendingFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const load = () => fetch("/api/market-analysis?topic=trending")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => { if (!cancelled && Array.isArray(d.tokens)) { setTrending(d.tokens); setTrendingFailed(false); } })
      .catch(() => { if (!cancelled) setTrendingFailed(true); });
    load();
    const stop = everyWhileUsed(load, 60_000);
    return () => { cancelled = true; stop(); };
  }, []);
  // Trade opens Swap with USDC -> this token already picked (same hand-off the Copilot uses).
  const trade = (symbol: string) => {
    setCopilotPrefill({ kind: "swap", fromToken: "USDC", toToken: symbol, amount: "" });
    onNavigate("mainnetswap");
  };
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  async function ask(question: string) {
    if (!question.trim() || asking) return;
    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setInput("");
    setAsking(true);
    try {
      const marketAnswer = await getFormattedMarketAnalysis(question);
      if (marketAnswer) {
        setMessages((prev) => [...prev, { role: "assistant", content: marketAnswer }]);
        return;
      }
      const res = await fetch(`/api/arcscan-proxy?network=mainnet&module=account&action=txlist&address=${address}&sort=desc&page=1&offset=30`);
      const data = await res.json();
      const txs = (data.result ?? []).slice(0, 30).map((tx: any) => ({
        hash: tx.hash,
        method: tx.methodId,
        timestamp: tx.timeStamp,
        value: tx.value,
      }));
      const response = await fetch("/api/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: "wallet-assistant", text: question, context: { usdc: balances.usdc, txs } }),
      });
      const dataRes = await response.json();
      const answer = dataRes.content?.[0]?.text ?? dataRes.error ?? "Could not generate a response.";
      setMessages((prev) => [...prev, { role: "assistant", content: answer }]);
    } catch {
      setMessages((prev) => [...prev, { role: "assistant", content: "Something went wrong. Try again." }]);
    } finally {
      setAsking(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    loadLifiDiamond().then((d) => { if (!cancelled) setDiamond(d); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const all = await fetchAllActivity(address, 10);
        setSwapped(all.some((tx) => metaFor(tx, address, null).label === "Swap"));
        setTxs(all.slice(0, 4));
      } catch {
        /* leave defaults */
      } finally {
        setLoading(false);
      }
    }
    if (address) load();
  }, [address]);

  const { total, parts, debt, holdings, chartPoints, hasChart, change, settled, ready, otherChains, otherLoading, unknown, missing, retry } = usePortfolio(address, balances);
  const [hidden, setHidden] = useState(false);
  const openSui = () => {
    try { sessionStorage.setItem("flowfi-bridge-mode", "sui"); } catch { /* ignore */ }
    onNavigate("mainnetbridge");
  };
  const owned = holdings.filter((d) => d.n > 0);
  // "New" only when everything was read and there really is nothing. A read that failed says so instead.
  const balancesLoading = !settled;
  const walletUnknown = settled && balances.usdc === null;
  const isNew = settled && owned.length === 0 && unknown.length === 0;
  const readAgain = () => { onRetry(); retry(); };

  const card = glass;
  const statusIcon = (s: string) =>
    <span style={{ width: 40, height: 40, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: s === "ok" ? "#E3F6EA" : s === "error" ? "#FDECEC" : "#FFF4E0", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.9)" }}>
      {s === "ok" ? <CheckCircle2 size={22} color="#16A34A" /> : s === "error" ? <XCircle size={22} color="#DC2626" /> : <Clock size={22} color="#B45309" />}
    </span>;

  const steps = [
    { title: "Add USDC to your wallet", sub: "Bridge USDC onto Arc from Ethereum, Base, Arbitrum and more.", done: owned.length > 0, action: () => onNavigate("mainnetbridge") },
    { title: "Make your first swap", sub: "Trade USDC for EURC, cirBTC or other tokens on Arc.", done: swapped, action: () => onNavigate("mainnetswap") },
    { title: "Ask the Copilot", sub: "Get plain-language answers about your wallet and the market.", done: messages.length > 0, action: () => document.getElementById("ffh-ask")?.focus() },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const currentStep = steps.findIndex((s) => !s.done);

  // Bridge, Swap and Send light up one after another (styles: .ffh-act below).
  const actionBtn = {
    flex: 1, minWidth: isMobile ? 90 : 130, display: "flex", alignItems: "center", justifyContent: "center", gap: 9, height: 56, borderRadius: 16, fontSize: 16, fontWeight: 600, cursor: "pointer",
    border: "1px solid rgba(255,255,255,0.95)", color: INK,
  } as const;

  const headline = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 14px 6px 7px", borderRadius: 999, background: "rgba(255,255,255,0.75)", border: "1px solid rgba(255,255,255,0.95)", boxShadow: "0 6px 16px -12px rgba(36,58,150,0.5)", fontSize: 13.5, fontWeight: 600, color: INK }}>
          <img src="/logos/arc.jpg" alt="" width={24} height={24} style={{ borderRadius: "50%", objectFit: "cover" }} /> Built on Arc
        </span>
        <a href="/logos/circle-alliance-certified.jpg" target="_blank" rel="noopener noreferrer" title="FlowFi is a certified member of Circle's Alliance Program. View certificate"
          style={{ display: "inline-flex", alignItems: "center", height: 38, padding: "0 14px", borderRadius: 999, background: "rgba(255,255,255,0.75)", border: "1px solid rgba(255,255,255,0.95)", boxShadow: "0 6px 16px -12px rgba(36,58,150,0.5)" }}>
          <img src="/logos/circle-alliance-light.svg" alt="Circle Alliance Program member" style={{ height: 36, width: "auto", display: "block" }} />
        </a>
      </div>
      <h2 className="ffh-display" style={{ margin: 0, fontSize: isMobile ? 38 : 58, lineHeight: 1.02, fontWeight: 700, letterSpacing: "-0.035em", color: INK }}>
        Move. Swap. <span style={{ background: "linear-gradient(120deg, #3D5AF1, #7C5CF6)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>Grow.</span>
      </h2>
      <p style={{ margin: 0, fontSize: isMobile ? 15 : 17, color: MUTED }}>Bridge, swap and earn on Arc. Self-custody: you sign every transaction.</p>
    </div>
  );

  const balanceCard = (
    <section style={{ ...heroBlue, background: "radial-gradient(120% 140% at 100% 0%, #6C63F5 0%, rgba(108,99,245,0) 55%), linear-gradient(135deg, #16277A 0%, #1F3BC4 60%, #2B50E3 100%)", padding: isMobile ? "1.4rem" : "1.75rem 2rem", display: "flex", gap: 28, alignItems: "stretch" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, color: "rgba(255,255,255,0.85)" }}>
          Total value
          <button onClick={() => setHidden((v) => !v)} aria-label={hidden ? "Show balances" : "Hide balances"} title={hidden ? "Show balances" : "Hide balances"}
            style={{ background: "none", border: "none", padding: 4, color: "rgba(255,255,255,0.85)", cursor: "pointer", display: "flex" }}>
            {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: 14 }}>
          <span style={{ fontSize: isMobile ? 46 : 62, fontWeight: 700, lineHeight: 1, letterSpacing: "-0.035em", fontVariantNumeric: "tabular-nums" }}>
            {!ready ? "…" : hidden ? "••••" : walletUnknown ? "—" : fmtUsd(total)}
          </span>
          {change && Math.abs(change.abs) >= 0.01 && !hidden && (
            <span style={{ fontSize: 15, fontWeight: 600, color: change.abs >= 0 ? "#7CF2B4" : "#FFB4B4" }}>
              {change.abs >= 0 ? "↑ +" : "↓ −"}{fmtUsd(Math.abs(change.abs))} <span style={{ fontWeight: 500, opacity: 0.75 }} title="Change of what you have on Arc and in Gateway">on Arc, 7 days</span>
            </span>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 22px", marginTop: "auto" }}>
          {/* Where it all is. The parts add up to the number above. */}
          {ready && !walletUnknown && !isNew && parts.map((p) => (
            <span key={p.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "rgba(255,255,255,0.75)" }}>
              <i aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", background: PART_COLORS[p.key] }} />
              {p.label} <b style={{ color: p.value < 0 ? "#FFB4B4" : "#FFFFFF", fontWeight: 600 }}>{hidden ? "••" : p.value < 0 ? `−${fmtUsd(-p.value)}` : fmtUsd(p.value)}</b>
            </span>
          ))}
          {ready && !walletUnknown && otherLoading && <span style={{ fontSize: 14, color: "rgba(255,255,255,0.6)" }}>Other chains …</span>}
          {isNew && <span style={{ fontSize: 14, color: "rgba(255,255,255,0.8)" }}>{!hidden && otherChains && otherChains.other >= 1 ? `You have ${fmtUsd(otherChains.other)} on other chains. Bring some to Arc to get started.` : "Bring USDC onto Arc to get started."}</span>}
          {ready && missing.length > 0 && (
            <span role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", fontSize: 13.5, color: "#FFE2A8", width: "100%" }}>
              {walletUnknown ? "Arc didn't answer, so your balances can't be shown right now. Your assets are where you left them." : `Not included right now: ${listOf(missing)}.`}
              <button type="button" onClick={readAgain} style={{ padding: "4px 12px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.45)", background: "rgba(255,255,255,0.12)", color: "#FFFFFF", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Try again</button>
            </span>
          )}
        </div>
      </div>
      {!isMobile && hasChart && !hidden && (
        <div style={{ width: "34%", alignSelf: "flex-end" }}>
          <Sparkline points={chartPoints} height={110} color="#FFFFFF" />
        </div>
      )}
    </section>
  );

  const actions = (
    <div className="ffh-acts" style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
      <button className="ffh-act" onClick={() => onNavigate("mainnetbridge")} style={actionBtn}>
        {isNew ? <><Plus size={18} /> Add funds</> : <><Zap size={18} /> Bridge</>}
      </button>
      <button className="ffh-act" onClick={() => onNavigate("mainnetswap")} style={actionBtn}><Repeat size={18} /> Swap</button>
      <button className="ffh-act" onClick={() => setSendOpen(true)} style={actionBtn}><Send size={17} /> Send</button>
    </div>
  );

  const side = (
    <button onClick={openSui}
      style={{ position: "relative", overflow: "hidden", textAlign: "left", cursor: "pointer", display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start", padding: "1.75rem", minHeight: isMobile ? 220 : 0, borderRadius: 28, border: "1px solid rgba(255,255,255,0.25)", color: "#FFFFFF", background: "radial-gradient(90% 70% at 85% 20%, rgba(77,162,255,0.55) 0%, rgba(77,162,255,0) 70%), linear-gradient(160deg, #0B1440 0%, #1B2C8F 100%)", boxShadow: "0 28px 60px -30px rgba(20,35,120,0.8)" }}>
      <SuiOrb />
      <span className="ffh-display" style={{ marginTop: "auto", fontSize: 27, lineHeight: 1.15, fontWeight: 600 }}>Bridge USDC from Sui to Arc</span>
      <span style={{ fontSize: 14, lineHeight: 1.5, color: "rgba(255,255,255,0.78)" }}>Native USDC over Circle CCTP. No wrapped tokens.</span>
      <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 600, color: "#9CC7FF" }}>Try it <ArrowRight size={16} /></span>
    </button>
  );

  const hero = (
    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 2.2fr) minmax(0, 1fr)", gap: "1.5rem", alignItems: "stretch" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem", minWidth: 0 }}>
        {headline}
        {balanceCard}
        {actions}
      </div>
      {side}
    </div>
  );

  const printCard = (
    <button type="button" className="ffh-print" onClick={() => onNavigate("print")}>
      <svg viewBox="0 0 64 64" width={52} height={52} aria-hidden="true">
        {[10, 14, 18, 22, 26].map((r, i) => (
          <path key={r} d={`M32 ${32 - r} C ${32 + r * 1.05} ${32 - r * 0.9}, ${32 + r * 1.12} ${32 + r * 0.5}, ${32 + r * 0.35} ${32 + r * 0.94} S ${32 - r * 1.2} ${32 + r * 0.55}, ${32 - r * 0.98} ${32 - r * 0.2} S ${32 - r * 0.55} ${32 - r}, 32 ${32 - r}`}
            fill="none" stroke={["#7AAAFF", "#8FA6FF", "#B18CFF", "#5ED6FF", "#48E2A0"][i]} strokeWidth={1.4} opacity={0.55 + i * 0.1} />
        ))}
      </svg>
      <span>
        <b>Your Flow Print</b>
        <small>Arc's first 100 days, drawn from your wallet's own transactions.</small>
      </span>
      <em>See it <ArrowRight size={16} /></em>
    </button>
  );

  const checklist = (
    <section style={{ ...card, padding: isMobile ? "1.25rem" : 32, display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <h3 className="ffh-display" style={{ margin: 0, fontSize: 25, fontWeight: 600, color: INK, letterSpacing: "-0.01em" }}>Get started in 3 steps</h3>
        <span style={{ fontSize: 13, color: MUTED }}>{doneCount} of 3 done</span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: "#EFEDE8" }}>
        <div style={{ width: `${Math.max(4, (doneCount / 3) * 100)}%`, height: 6, borderRadius: 3, background: ACCENT, transition: "width 0.3s ease" }} />
      </div>
      <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
        {steps.map((s, i) => {
          const current = i === currentStep;
          return (
            <li key={s.title}>
              <button onClick={s.action} className="ffh-step"
                style={{ width: "100%", display: "flex", alignItems: "center", gap: 16, padding: "14px 16px", borderRadius: 14, border: "none", background: current ? ACCENT_SOFT : "transparent", textAlign: "left", cursor: "pointer" }}>
                <span style={{
                  width: 32, height: 32, flexShrink: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 600, boxSizing: "border-box",
                  background: s.done ? "#0E9F6E" : current ? ACCENT : "transparent",
                  border: s.done || current ? "none" : "1.5px solid #D6D3CC",
                  color: s.done || current ? "#FFFFFF" : "#6B6876",
                }}>
                  {s.done ? <Check size={16} /> : i + 1}
                </span>
                <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 15, fontWeight: 600, color: s.done ? MUTED : INK, textDecoration: s.done ? "line-through" : "none" }}>{s.title}</span>
                  <span style={{ fontSize: 13, color: MUTED }}>{s.sub}</span>
                </span>
                {current && <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 14, fontWeight: 600, color: ACCENT, flexShrink: 0 }}>Start <ArrowRight size={14} /></span>}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );

  const assets = (
    <section style={{ ...card, padding: isMobile ? "1.25rem" : 32, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <h3 className="ffh-display" style={{ margin: 0, fontSize: 25, fontWeight: 600, color: INK, letterSpacing: "-0.01em" }}>Your assets</h3>
        <button onClick={() => onNavigate("dashboardmainnet")} style={{ background: "none", border: "none", color: ACCENT, fontSize: 15, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
          View all <ArrowRight size={16} />
        </button>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {balancesLoading && owned.length === 0 && <div style={{ padding: "0.75rem 0", fontSize: 13, color: MUTED }}>Loading…</div>}
        {settled && owned.length === 0 && unknown.length > 0 && <div style={{ padding: "0.75rem 0", fontSize: 13, color: MUTED }}>Not available right now.</div>}
        {owned.map((d, i) => (
          <div key={d.label + (d.note ?? "")} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.9rem 0", borderTop: i > 0 ? `1px solid ${LINE}` : "none" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {d.label === "USDC" || d.label === "EURC"
                ? <img src={d.label === "USDC" ? USDC_LOGO : EURC_LOGO} alt="" width={46} height={46} style={{ width: 46, height: 46, borderRadius: "50%", boxShadow: "0 4px 10px -4px rgba(39,117,202,0.5)" }} />
                : <TokenIcon symbol={d.label} size={46} />}
              <div>
                <div style={{ fontSize: 17, fontWeight: 600, color: INK, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "2px 8px" }}>
                  {d.label}
                  {d.note && <span style={{ fontSize: 11, fontWeight: 700, color: d.note === "Borrow collateral" ? "#9A3412" : "#2C46D8", background: d.note === "Borrow collateral" ? "#FDEDE4" : ACCENT_SOFT, padding: "2px 8px", borderRadius: 999, whiteSpace: "nowrap" }}>{d.note}</span>}
                </div>
                <div className="ffh-mono" style={{ fontSize: 13, color: MUTED, fontVariantNumeric: "tabular-nums", marginTop: 2 }}>{hidden ? "••••" : fmtAmount(d.amount, d.label)} {d.label}</div>
              </div>
            </div>
            <div className="ffh-mono" style={{ fontSize: 18, fontWeight: 600, color: INK, fontVariantNumeric: "tabular-nums" }}>{hidden ? "••••" : d.value !== null ? fmtUsd(d.value) : "—"}</div>
          </div>
        ))}
        {otherChains && otherChains.other >= 0.005 && (
          <button type="button" onClick={() => onNavigate("dashboardmainnet")} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "0.9rem 0", border: "none", borderTop: `1px solid ${LINE}`, background: "none", textAlign: "left", cursor: "pointer" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
              <span style={{ width: 46, height: 46, flexShrink: 0, borderRadius: "50%", background: ACCENT_SOFT, color: ACCENT, display: "flex", alignItems: "center", justifyContent: "center" }}><Layers size={20} /></span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 17, fontWeight: 600, color: INK }}>Other chains</span>
                <span style={{ display: "block", fontSize: 13, color: MUTED, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{chainsLine(otherChains.chains)}</span>
              </span>
            </span>
            <span className="ffh-mono" style={{ fontSize: 18, fontWeight: 600, color: INK, fontVariantNumeric: "tabular-nums" }}>{hidden ? "••••" : fmtUsd(otherChains.other)}</span>
          </button>
        )}
        {debt > 0 && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.9rem 0", borderTop: `1px solid ${LINE}`, fontSize: 17, fontWeight: 600, color: "#B91C1C" }}>
            Borrowed
            <span className="ffh-mono" style={{ fontSize: 18, fontVariantNumeric: "tabular-nums" }}>{hidden ? "••••" : `−${fmtUsd(debt)}`}</span>
          </div>
        )}
      </div>
    </section>
  );

  // Compact table right under the hero: one thin row per token so Your assets / Copilot stay close.
  const trendingCols = isMobile ? "minmax(0,1.3fr) minmax(0,1fr) auto" : "minmax(0,1.6fr) minmax(0,1fr) minmax(0,0.8fr) minmax(0,1fr) minmax(0,1fr) 76px";
  const num = { textAlign: "right" as const, fontVariantNumeric: "tabular-nums" as const, fontSize: 14.5, fontWeight: 600, color: INK };
  const trendingCard = (trending?.length || trendingFailed) ? (
    <section style={{ ...card, padding: isMobile ? "1rem 1.1rem" : "1.1rem 1.75rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6, gap: 12 }}>
        <h3 className="ffh-display" style={{ margin: 0, fontSize: 21, fontWeight: 600, color: INK, letterSpacing: "-0.01em" }}>Trending on Arc</h3>
        <span style={{ fontSize: 12, color: MUTED }}>Last 24h</span>
      </div>
      {trendingFailed && !trending?.length ? (
        <div style={{ padding: "0.5rem 0", fontSize: 13, color: MUTED }}>Trending data is unavailable right now.</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: trendingCols, gap: 12, padding: "4px 0 6px", fontSize: 12, color: MUTED, fontWeight: 600 }}>
            <span>Token</span>
            <span style={{ textAlign: "right" }}>Price</span>
            {!isMobile && <span style={{ textAlign: "right" }}>24h %</span>}
            {!isMobile && <span style={{ textAlign: "right" }}>Volume (24h)</span>}
            {!isMobile && <span style={{ textAlign: "right" }}>Liquidity</span>}
            <span style={{ textAlign: "center" }}>{isMobile ? "" : "Action"}</span>
          </div>
          {trending!.map((t) => {
            const up = t.change24h >= 0;
            const pct = <span style={{ color: up ? "#16A34A" : "#DC2626", fontWeight: 600 }}>{up ? "+" : ""}{t.change24h.toFixed(2)}%</span>;
            return (
              <div key={t.address} className="ffh-row" style={{ display: "grid", gridTemplateColumns: trendingCols, gap: 12, alignItems: "center", padding: "0.45rem 0", borderTop: `1px solid ${LINE}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <TokenIcon symbol={t.symbol} size={30} />
                  <div style={{ minWidth: 0, lineHeight: 1.2 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 600, color: INK }}>{t.symbol}</div>
                    <div style={{ fontSize: 12, color: MUTED, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.name}</div>
                  </div>
                </div>
                <div className="ffh-mono" style={num}>
                  {fmtPrice(t.priceUsd)}
                  {isMobile && <div style={{ fontSize: 12 }}>{pct}</div>}
                </div>
                {!isMobile && <div className="ffh-mono" style={{ ...num, fontSize: 13.5 }}>{pct}</div>}
                {!isMobile && <div className="ffh-mono" style={num}>{fmtUsdShort(t.volume24h)}</div>}
                {!isMobile && <div className="ffh-mono" style={num}>{fmtUsdShort(t.liquidityUsd)}</div>}
                <button onClick={() => trade(t.symbol)}
                  style={{ width: 70, justifySelf: "center", padding: "0.35rem 0", borderRadius: 8, border: "none", background: ACCENT_SOFT, color: ACCENT, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                  Trade
                </button>
              </div>
            );
          })}
          <div style={{ marginTop: 8, fontSize: 11.5, color: MUTED }}>Market data from DexScreener. Always do your own research before trading.</div>
        </>
      )}
    </section>
  ) : null;

  const suggestions = isNew ? QUESTIONS_NEW : QUESTIONS_FUNDED;

  const expandedStyle = expanded
    ? { position: "fixed" as const, zIndex: 1001, left: 0, right: 0, top: isMobile ? 0 : "6vh", margin: "0 auto", width: isMobile ? "100%" : "min(760px, 94vw)", height: isMobile ? "100%" : "88vh", borderRadius: isMobile ? 0 : 24, background: "#F5F7FF", boxSizing: "border-box" as const }
    : {};
  const copilot = (
    <>
    {expanded && <div onClick={() => setExpanded(false)} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,23,42,0.45)" }} />}
    <section style={{ ...card, padding: isMobile ? "1.25rem" : 32, display: "flex", flexDirection: "column", gap: 16, ...expandedStyle }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.95)", boxShadow: "0 4px 12px -6px rgba(36,58,150,0.35)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Sparkles size={20} color={ACCENT} />
        </span>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <label htmlFor="ffh-ask" className="ffh-display" style={{ fontSize: 22, fontWeight: 600, color: INK }}>FlowFi Copilot</label>
          <span style={{ fontSize: 13, color: MUTED }}>{isNew ? "New to DeFi? Just ask." : "Ask anything about your wallet."}</span>
        </div>
        <button onClick={() => setExpanded((v) => !v)} aria-label={expanded ? "Shrink" : "Expand"} title={expanded ? "Shrink" : "Expand"}
          style={{ marginLeft: "auto", width: 36, height: 36, borderRadius: 10, border: "1px solid rgba(255,255,255,0.95)", background: "rgba(255,255,255,0.85)", color: INK, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>

      {messages.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: expanded ? "none" : 240, flex: expanded ? 1 : undefined, minHeight: 0, overflowY: "auto" }}>
          {messages.map((m, i) => (
            <div key={i} style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: m.role === "user" ? "92%" : "100%",
              background: m.role === "user" ? INK : SOFT_BG,
              border: m.role === "user" ? "none" : `1px solid ${LINE}`,
              borderRadius: 12, padding: "0.6rem 0.8rem",
              color: m.role === "user" ? "#FFFFFF" : "#3F3D48",
              whiteSpace: "pre-wrap", overflowWrap: "break-word",
            }}>
              {m.role === "assistant" && isAnalysisMessage(m.content) ? renderAnalysis(m.content) : <span style={{ fontSize: 13, lineHeight: 1.5 }}>{m.content}</span>}
            </div>
          ))}
          {asking && <div style={{ fontSize: 12, color: MUTED }}>Thinking…</div>}
        </div>
      )}

      {messages.length === 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {suggestions.map((q) => (
            <button key={q} onClick={() => ask(q)} disabled={asking} className="ffh-suggest"
              style={{ textAlign: "left", minHeight: 50, padding: "12px 18px", borderRadius: 12, border: "1px solid rgba(255,255,255,0.95)", background: "rgba(255,255,255,0.8)", boxShadow: "0 3px 10px -6px rgba(36,58,150,0.3)", fontSize: 15, color: INK, cursor: "pointer" }}>
              {q}
            </button>
          ))}
        </div>
      )}

      <div className="ffh-ask-wrap" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: "auto", padding: "6px 6px 6px 14px", borderRadius: 14, border: "1px solid rgba(255,255,255,0.95)", background: "rgba(255,255,255,0.85)", boxShadow: "0 3px 10px -6px rgba(36,58,150,0.3)" }}>
        <input id="ffh-ask" type="text" placeholder="Ask anything…" value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") ask(input); }}
          disabled={asking}
          style={{ flex: 1, minWidth: 0, height: 36, border: "none", outline: "none", boxShadow: "none", fontSize: 14, background: "transparent", color: INK }} />
        <button onClick={() => ask(input)} disabled={asking || !input.trim()} aria-label="Send"
          style={{ width: 44, height: 44, border: "none", borderRadius: 11, background: "#5B6478", color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: asking || !input.trim() ? "not-allowed" : "pointer", opacity: asking || !input.trim() ? 0.5 : 1 }}>
          <Send size={18} />
        </button>
      </div>
    </section>
    </>
  );

  const activity = (
    <section style={{ ...card, padding: isMobile ? "1.25rem" : 32 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <h3 className="ffh-display" style={{ margin: 0, fontSize: 25, fontWeight: 600, color: INK, letterSpacing: "-0.01em" }}>Recent activity</h3>
        <button onClick={() => onNavigate("mainnethistory")} style={{ display: "flex", alignItems: "center", gap: 5, background: "none", border: "none", color: ACCENT, fontSize: 15, fontWeight: 600, cursor: "pointer" }}>
          View all <ArrowRight size={16} />
        </button>
      </div>
      {loading && <div style={{ fontSize: 13, color: MUTED, padding: "0.5rem 0" }}>Loading…</div>}
      {!loading && txs.length === 0 && <div style={{ fontSize: 13, color: MUTED, padding: "0.5rem 0" }}>No transactions yet.</div>}
      <div style={{ display: "flex", flexDirection: "column" }}>
        {txs.map((tx, i) => (
          <a key={`${tx.chain ?? "arc"}:${tx.hash}`} href={txLink(tx) ?? undefined} target="_blank" rel="noopener noreferrer" className="ffh-row"
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "0.9rem 0.5rem", textDecoration: "none", borderTop: i > 0 ? `1px solid ${LINE}` : "none", borderRadius: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
              {statusIcon(tx.status)}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, color: INK, fontWeight: 600 }}>{describeTx(tx, address, "mainnet", diamond, true)}</div>
                <div className="ffh-mono" style={{ fontSize: 13, color: MUTED, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{tx.chainName ? `${tx.chainName} · ${counterpartOf(tx, address)}` : counterpartOf(tx, address)}</div>
              </div>
            </div>
            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 5, flexShrink: 0 }}>
              <span style={{ fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999, color: tx.status === "ok" ? "#15803D" : tx.status === "error" ? "#B91C1C" : "#92600A", background: tx.status === "ok" ? "#E3F6EA" : tx.status === "error" ? "#FDECEC" : "#FFF4E0" }}>
                {tx.status === "ok" ? "Success" : tx.status === "error" ? "Failed" : "Pending"}
              </span>
              <span style={{ fontSize: 12.5, color: MUTED }}>{tx.age}</span>
            </span>
          </a>
        ))}
      </div>
    </section>
  );

  const twoCol = { display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) minmax(0, 1fr)", gap: "1.5rem", alignItems: "stretch" } as const;

  return (
    <div className="ffh" style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <NetworkGuard provider={provider} />
      <style>{`
        .ffh, .ffh * { font-family: 'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif; }
        .ffh .ffh-display { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; }
        .ffh .ffh-mono { font-family: 'Geist Mono', ui-monospace, monospace; }
        .ffh .ffh-step:hover { background: ${ACCENT_SOFT} !important; transform: none !important; }
        @keyframes ffh-sui-spin { to { transform: rotateY(360deg); } }
        @keyframes ffh-sui-float { 0%, 100% { transform: translateY(-5px); filter: drop-shadow(0 14px 16px rgba(47,123,240,0.55)); } 50% { transform: translateY(5px); filter: drop-shadow(0 8px 26px rgba(124,192,255,0.9)); } }
        .ffh .ffh-sui-coin { animation: ffh-sui-spin 6s linear infinite; }
        .ffh .ffh-sui-float { animation: ffh-sui-float 3.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .ffh .ffh-sui-coin, .ffh .ffh-sui-float { animation: none; } }
        .ffh .ffh-act { position: relative; isolation: isolate; overflow: hidden; background: rgba(255,255,255,0.75); box-shadow: 0 8px 20px -14px rgba(36,58,150,0.45); animation: ffh-act-text 6s infinite; }
        .ffh .ffh-act::before { content: ""; position: absolute; inset: -1px; z-index: -1; background: linear-gradient(135deg, #4A6DF5 0%, #2F52E6 100%); opacity: 0; animation: ffh-act-fill 6s infinite; }
        .ffh .ffh-act:nth-child(2), .ffh .ffh-act:nth-child(2)::before { animation-delay: 2s; }
        .ffh .ffh-act:nth-child(3), .ffh .ffh-act:nth-child(3)::before { animation-delay: 4s; }
        @keyframes ffh-act-fill { 0% { opacity: 0; } 5%, 33% { opacity: 1; } 38%, 100% { opacity: 0; } }
        @keyframes ffh-act-text { 0% { color: ${INK}; box-shadow: 0 8px 20px -14px rgba(36,58,150,0.45); } 5%, 33% { color: #FFFFFF; box-shadow: 0 16px 30px -12px rgba(47,82,230,0.85); } 38%, 100% { color: ${INK}; box-shadow: 0 8px 20px -14px rgba(36,58,150,0.45); } }
        /* While the pointer or keyboard is on the buttons, the cycle stops and only the chosen one is lit. */
        .ffh .ffh-acts:hover .ffh-act, .ffh .ffh-acts:focus-within .ffh-act, .ffh .ffh-acts:hover .ffh-act::before, .ffh .ffh-acts:focus-within .ffh-act::before { animation: none; }
        .ffh .ffh-act:hover, .ffh .ffh-act:focus-visible { color: #FFFFFF !important; }
        .ffh .ffh-act:hover::before, .ffh .ffh-act:focus-visible::before { opacity: 1; }
        @media (prefers-reduced-motion: reduce) {
          .ffh .ffh-act, .ffh .ffh-act::before { animation: none; }
          .ffh .ffh-act:first-child { color: #FFFFFF !important; }
          .ffh .ffh-act:first-child::before { opacity: 1; }
        }
        .ffh .ffh-print { display: flex; align-items: center; gap: 18px; width: 100%; padding: 16px 24px 16px 18px; border: none; border-radius: 22px; text-align: left; color: #fff; cursor: pointer; background: radial-gradient(60% 200% at 4% 50%, #1A2A7A 0%, #0B1238 60%, #070B26 100%); box-shadow: 0 18px 36px -26px rgba(13,22,74,.9); }
        .ffh .ffh-print svg { flex: none; }
        .ffh .ffh-print > span { flex: 1; min-width: 0; }
        .ffh .ffh-print b { display: block; font-size: 17px; font-weight: 600; }
        .ffh .ffh-print small { display: block; margin-top: 2px; font-size: 13.5px; line-height: 1.45; color: #B9C5F7; }
        .ffh .ffh-print em { flex: none; display: inline-flex; align-items: center; gap: 6px; font-style: normal; font-size: 15px; font-weight: 600; color: #9DB4FF; }
        .ffh .ffh-suggest:hover { background: #FFFFFF !important; }
        .ffh .ffh-row:hover { background: rgba(255,255,255,0.55); }
        .ffh .ffh-ask-wrap:focus-within { border-color: ${ACCENT} !important; box-shadow: 0 0 0 3px rgba(61,90,241,0.14); }
        .ffh #ffh-ask:focus { box-shadow: none; }
      `}</style>

      {hero}
      {printCard}

      {isNew ? (
        <>
          <div style={twoCol}>
            {checklist}
            {copilot}
          </div>
          {trendingCard}
        </>
      ) : (
        <>
          <div style={twoCol}>
            {assets}
            {activity}
          </div>
          {trendingCard}
          {copilot}
        </>
      )}

      <CircleAllianceCard isMobile={isMobile} />

      {sendOpen && (
        <div role="dialog" aria-modal="true" onClick={() => setSendOpen(false)}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(10,15,40,0.45)", backdropFilter: "blur(4px)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: isMobile ? "4rem 16px 16px" : "8vh 16px 16px", overflowY: "auto" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ position: "relative", width: "100%", maxWidth: 480 }}>
            <button aria-label="Close" onClick={() => setSendOpen(false)}
              style={{ position: "absolute", top: 14, right: 14, zIndex: 2, width: 32, height: 32, borderRadius: 999, border: "1px solid #E7E4DD", background: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={16} color="#374151" />
            </button>
            <div style={{ display: "flex", gap: 6, background: "rgba(255,255,255,0.92)", border: "1px solid #E7E4DD", borderRadius: 999, padding: 4, width: "fit-content", margin: "0 auto 10px" }}>
              {(["single", "batch", "request"] as const).map((m) => (
                <button key={m} onClick={() => setSendMode(m)}
                  style={{ padding: "0.45rem 1rem", borderRadius: 999, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 13,
                    background: sendMode === m ? "#3D5AF1" : "transparent", color: sendMode === m ? "#fff" : "#374151" }}>
                  {m === "single" ? "Send" : m === "batch" ? "Batch payment" : "Request"}
                </button>
              ))}
            </div>
            {sendMode === "single" ? <SendOnArc address={address} provider={provider} prefill={payLink} />
              : sendMode === "batch" ? <BatchSendOnArc address={address} provider={provider} />
              : <RequestPayment address={address} />}
          </div>
        </div>
      )}
    </div>
  );
}
