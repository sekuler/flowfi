import { useState, useEffect } from "react";
import type { EIP1193Provider } from "viem";
import { TokenIcon } from "./TokenIcon";
import NetworkGuard from "./NetworkGuard";
import { useIsMobile } from "../useIsMobile";
import { getFormattedMarketAnalysis } from "../marketData";
import { ArrowRight, Send, CheckCircle2, XCircle, Clock, Sparkles, Check, Maximize2, Minimize2, X, Eye, EyeOff, Layers, MessageSquareText } from "lucide-react";
import SendOnArc from "./SendOnArc";
import BatchSendOnArc from "./BatchSendOnArc";
import RequestPayment from "./RequestPayment";
import { takePayLink, type PayLink } from "../payLink";
import { linkedJob } from "../jobLink";
import { dropJobLink } from "../jobLinkStore";
import CircleAllianceCard from "./CircleAllianceCard";
import HomeMap from "./flowmap/HomeMap";
import { everyWhileUsed } from "./whileUsed";
import { clockTime, listOf, usePortfolio, type MainnetBalances, type Part } from "./usePortfolio";
import { otherChainName, type OtherChain } from "./otherChains";
import { USDC_LOGO, EURC_LOGO } from "./tokenLogos";
import { loadLifiDiamond, describeTx, metaFor, counterpartOf, fetchAllActivity, txLink, type Tx } from "./txUtils";
import { T, glass } from "./mainnetTheme";
import { clearCopilotPrefill, sendOpened, sendWanted, setCopilotPrefill } from "../copilotPrefill";
import { askAi, lost } from "../copilotAi";
import { act, newestCard, replyTo, type Reply } from "../copilotChat";
import type { Read } from "../copilotMoves";
import type { CopilotPrefill } from "../copilotPrefill";
import { COPILOT_CSS, CopilotCard, CopilotNext, type CopilotTab } from "./CopilotCards";
import { useAtEnd } from "./useAtEnd";

// Mainnet counterpart to CopilotHome.tsx (which stays as-is, Arc Testnet
// only). Two states:
//   - First visit / empty wallet: dark welcome hero with Add funds + Bridge,
//     a 3-step "Get started" checklist, and the Copilot with new-user
//     questions. Recent activity is hidden while there is none.
//   - Funded wallet: headline + the asset map (flowmap/HomeMap.tsx), then assets and recent activity, Trending, Copilot.
// "Ask your wallet" does real token/market analysis via
// getFormattedMarketAnalysis() and falls back to a question answered from
// Arc MAINNET's own recent activity (arcscan-proxy `network=mainnet`).

interface Props {
  address: string;
  balances: MainnetBalances;
  /** Reads the wallet balances again. */
  onRetry: () => void;
  onNavigate: (tab: CopilotTab | "mainnethistory" | "dashboardmainnet" | "print") => void;
  /** Opens "Use from ChatGPT". */
  onAssistant: () => void;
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

// Colors of the parts of the total (partsOf in usePortfolio.ts).
const PART_COLORS: Record<Part["key"], string> = { wallet: "#7CC0FF", earn: "#7CF2B4", collateral: "#FFB98A", gateway: "#C4B5FD", other: "#FFE08A", debt: "#FFB4B4" };

interface ChatMessage extends Reply { role: "user" | "assistant" }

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

const QUESTIONS_NEW = [
  "How do I get USDC on Arc?",
  "What can I do with FlowFi?",
  "How does bridging work?",
];

const QUESTIONS_FUNDED = [
  "Bring 50 USDC from Base to Arc",
  "Swap 10 USDC to EURC",
  "How much USDC do I have?",
];

export default function CopilotHomeMainnet({ address, balances, onRetry, onNavigate, onAssistant, provider }: Props) {
  const isMobile = useIsMobile();
  const [txs, setTxs] = useState<Tx[]>([]);
  const [loading, setLoading] = useState(true);
  const [swapped, setSwapped] = useState(false);
  const [diamond, setDiamond] = useState<string | null>(null);

  // Opened from a link with something to do (?do=swap…): the Copilot is open with that card, and says where it came from.
  const [linked] = useState(linkedJob);
  useEffect(dropJobLink, []);
  const [messages, setMessages] = useState<ChatMessage[]>(() => (linked ? [{ role: "assistant", content: `From your link: ${linked.says}. Check it before you confirm in your wallet.` }, { role: "assistant", ...replyTo(linked.read) }] : []));
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  // Copilot card can be opened full-size (button in its header; Esc or the backdrop closes it).
  const [expanded, setExpanded] = useState(!!linked);
  // A payment request link (?pay=…) opens Send with the form filled in.
  const [payLink] = useState<PayLink | null>(() => takePayLink());
  const [sendOpen, setSendOpen] = useState(() => !!payLink || sendWanted());
  useEffect(sendOpened, []);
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

  const { list: chatList, inner: chatInner, onScroll: onChatScroll } = useAtEnd(messages.length > 0 && messages);
  const newest = newestCard(messages);
  function next(at: number, read: Read, said: string | null) {
    if (!read) return;
    const reply: ChatMessage = { role: "assistant", ...replyTo(read) };
    setMessages((prev) => (said === null ? prev.map((m, i) => (i === at ? reply : m)) : [...prev, { role: "user", content: said }, reply]));
  }
  function openPage(tab: CopilotTab, prefill: CopilotPrefill | null) {
    if (tab === "home") return setSendOpen(true);
    if (prefill) setCopilotPrefill(prefill); else clearCopilotPrefill();
    onNavigate(tab);
  }
  async function ask(question: string) {
    if (!question.trim() || asking) return;
    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setInput("");
    // Swaps, moves between networks, vaults and Gateway are done right here, without the AI.
    const reply = act(question, messages[messages.length - 1]);
    if (reply) return setMessages((prev) => [...prev, { role: "assistant", ...reply }]);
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
      const answer = await askAi("wallet-assistant", question, { usdc: balances.usdc, txs });
      setMessages((prev) => [...prev, { role: "assistant", content: answer }]);
    } catch (e) {
      setMessages((prev) => [...prev, { role: "assistant", ...lost(question, e) }]);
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

  const { total, parts, debt, holdings, change, settled, ready, otherChains, otherLoading, unknown, missing, retry } = usePortfolio(address, balances);
  const oldAt = otherChains?.asOf ?? null; // the other chains are the last known ones, from then
  const [hidden, setHidden] = useState(false);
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

  // The headline, and next to it Send: paying someone else has nothing to do with the map, which moves one's own assets.
  const headline = (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "16px 24px" }}>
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
    <button type="button" className="ffh-send" data-send aria-haspopup="dialog" onClick={() => setSendOpen(true)}>
      <i aria-hidden="true"><Send size={21} /></i>
      <span><b>Send</b><small>To any address on Arc</small></span>
      <ArrowRight size={18} aria-hidden="true" />
    </button>
    </div>
  );

  // Total value, where it all is (the parts add up to it) and what's missing from it, at the top of the map.
  const where = (label: string, value: string, color: string, minus = false) => (
    <span key={label} style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, whiteSpace: "nowrap" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13.5, color: "#C9D3FF" }}><i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />{label}</span>
      <b style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: "tabular-nums", color: minus ? "#FFB4B4" : "#FFFFFF" }}>{value}</b>
    </span>
  );
  const mapHeader = (<>
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: "none" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14.5, color: "#C9D3FF" }}>
        Total value
        <button type="button" onClick={() => setHidden((v) => !v)} aria-label={hidden ? "Show balances" : "Hide balances"} title={hidden ? "Show balances" : "Hide balances"}
          style={{ background: "none", border: "none", padding: 4, color: "#C9D3FF", cursor: "pointer", display: "flex" }}>
          {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
        {change && Math.abs(change.abs) >= 0.01 && !hidden && (
          <span style={{ marginLeft: 4, fontSize: 13.5, fontWeight: 600, whiteSpace: "nowrap", color: change.abs >= 0 ? "#7CF2B4" : "#FFB4B4" }}>
            {change.abs >= 0 ? "↑ +" : "↓ −"}{fmtUsd(Math.abs(change.abs))} <span style={{ fontWeight: 500, opacity: 0.75 }} title="Change of what you have on Arc and in Gateway">on Arc, 7 days</span>
          </span>
        )}
      </div>
      <div>
        <span className="ffh-display" style={{ fontSize: isMobile ? 42 : 50, fontWeight: 700, lineHeight: 1, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums" }}>
          {!ready ? "…" : hidden ? "••••" : walletUnknown ? "—" : fmtUsd(total)}
        </span>
      </div>
    </div>
    {ready && !walletUnknown && (parts.length > 0 || otherLoading) && (
      <div className="fm-parts">
        {parts.map((p) => where(p.label, hidden ? "••" : p.value < 0 ? `−${fmtUsd(-p.value)}` : fmtUsd(p.value), PART_COLORS[p.key], p.value < 0))}
        {otherLoading && !parts.some((p) => p.key === "other") && where("Other chains", "…", PART_COLORS.other)}
      </div>
    )}
    {ready && (missing.length > 0 || oldAt) && (
      <span role="status" className="fm-side">
        {walletUnknown ? "Arc didn't answer, so your balances can't be shown right now. Your assets are where you left them." : [missing.length > 0 && `Not included right now: ${listOf(missing)}.`, oldAt && `Other chains didn't answer. Showing their balances from ${clockTime(oldAt)}.`].filter(Boolean).join(" ")}
        <button type="button" onClick={readAgain} style={{ padding: "4px 12px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.45)", background: "rgba(255,255,255,0.12)", color: "#FFFFFF", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Try again</button>
      </span>
    )}
  </>);

  const hero = (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem", minWidth: 0 }}>
      {headline}
      <HomeMap key={address} address={address} provider={provider} header={mapHeader} holdings={holdings} otherChains={otherChains} otherLoading={otherLoading} hidden={hidden}
        arcState={walletUnknown ? "unknown" : settled ? "known" : "reading"}
        onBridge={() => onNavigate("mainnetbridge")} onReload={readAgain} />
    </div>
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
    ? { position: "fixed" as const, zIndex: 1001, left: 0, right: 0, // As tall as what is in it, up to nearly the whole window. The app is zoomed out on laptops (--ff-zoom), and vh with it.
        top: isMobile ? 0 : "calc(4vh / var(--ff-zoom, 1))", margin: "0 auto", width: isMobile ? "100%" : "min(760px, 94vw)", height: isMobile ? "100%" : undefined, minHeight: isMobile ? undefined : "min(520px, calc(92vh / var(--ff-zoom, 1)))", maxHeight: isMobile ? undefined : "calc(92vh / var(--ff-zoom, 1))", ...(isMobile ? {} : { padding: "clamp(16px, 4vh, 32px)" }), borderRadius: isMobile ? 0 : 24, background: "#F5F7FF", boxSizing: "border-box" as const }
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
          <span style={{ fontSize: 13, color: MUTED }}>{isNew ? "New to DeFi? Just ask." : "Tell it what to do, or ask about your wallet."}</span>
        </div>
        <button onClick={() => setExpanded((v) => !v)} aria-label={expanded ? "Shrink" : "Expand"} title={expanded ? "Shrink" : "Expand"}
          style={{ marginLeft: "auto", width: 36, height: 36, borderRadius: 10, border: "1px solid rgba(255,255,255,0.95)", background: "rgba(255,255,255,0.85)", color: INK, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>

      {messages.length > 0 && (
        <div ref={chatList} onScroll={onChatScroll} style={{ maxHeight: expanded ? "none" : newest >= 0 ? 520 : 240, flex: expanded ? "1 1 auto" : undefined, minHeight: 0, overflowY: "auto" }}>
          <style>{COPILOT_CSS}</style>
          <div ref={chatInner} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {messages.map((m, i) => (m.card
            ? <CopilotCard key={i} reply={m} address={address} provider={provider} live={i === newest} onOpen={openPage} onNext={(r, said) => next(i, r, said)} />
            : <div key={i} style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: m.role === "user" ? "92%" : "100%",
              background: m.role === "user" ? INK : SOFT_BG,
              border: m.role === "user" ? "none" : `1px solid ${LINE}`,
              borderRadius: 12, padding: "0.6rem 0.8rem",
              color: m.role === "user" ? "#FFFFFF" : "#3F3D48",
              whiteSpace: "pre-wrap", overflowWrap: "break-word",
            }}>
              {m.role === "assistant" && isAnalysisMessage(m.content) ? renderAnalysis(m.content) : <span style={{ fontSize: 13, lineHeight: 1.5 }}>{m.content}</span>}
              <CopilotNext reply={m} onSay={(t) => void ask(t)} onOpen={openPage} />
            </div>
          ))}
          {asking && <div style={{ fontSize: 12, color: MUTED }}>Thinking…</div>}
          </div>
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
        <input id="ffh-ask" type="text" placeholder="Bring 50 USDC from Base" value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") ask(input); }}
          disabled={asking}
          style={{ flex: 1, minWidth: 0, height: 36, border: "none", outline: "none", boxShadow: "none", fontSize: 14, background: "transparent", color: INK }} />
        <button onClick={() => ask(input)} disabled={asking || !input.trim()} aria-label="Send"
          style={{ width: 44, height: 44, border: "none", borderRadius: 11, background: "#5B6478", color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: asking || !input.trim() ? "not-allowed" : "pointer", opacity: asking || !input.trim() ? 0.5 : 1 }}>
          <Send size={18} />
        </button>
      </div>
      <button type="button" className="ffh-gpt" onClick={onAssistant}><MessageSquareText size={16} />Use it from ChatGPT or Claude too</button>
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
        .ffh .ffh-display, .ffh .ffh-display * { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; }
        .ffh .ffh-mono { font-family: 'Geist Mono', ui-monospace, monospace; }
        .ffh .ffh-send { display: flex; align-items: center; gap: 14px; width: 292px; box-sizing: border-box; padding: 13px 20px 13px 14px; border: none; border-radius: 22px; cursor: pointer; font-family: inherit; text-align: left; color: #fff; background: linear-gradient(120deg, #2F4BE0, #5B78FF); box-shadow: 0 18px 34px -18px rgba(47,75,224,0.95); transition: transform 0.18s, box-shadow 0.18s; }
        .ffh .ffh-send:hover { transform: translateY(-2px); box-shadow: 0 24px 38px -18px rgba(47,75,224,1); }
        .ffh .ffh-send:focus-visible { outline: 3px solid #9DB4FF; outline-offset: 3px; }
        .ffh .ffh-send i { display: flex; align-items: center; justify-content: center; flex: none; width: 48px; height: 48px; border-radius: 15px; background: rgba(255,255,255,0.18); }
        .ffh .ffh-send span { flex: 1; min-width: 0; }
        .ffh .ffh-send b { display: block; font-size: 20px; font-weight: 700; line-height: 1.2; }
        .ffh .ffh-send small { display: block; margin-top: 2px; font-size: 13.5px; color: #DCE4FF; }
        @media (max-width: 640px) { .ffh .ffh-send { width: 100%; padding: 9px 18px 9px 10px; } .ffh .ffh-send i { width: 42px; height: 42px; } }
        @media (prefers-reduced-motion: reduce) { .ffh .ffh-send { transition: none; } .ffh .ffh-send:hover { transform: none; } }
        .ffh .ffh-step:hover { background: ${ACCENT_SOFT} !important; transform: none !important; }
        .ffh .ffh-suggest:hover { background: #FFFFFF !important; }
        .ffh .ffh-gpt { align-self: center; display: inline-flex; align-items: center; gap: 8px; min-height: 32px; margin: -6px 0 -8px; padding: 4px 12px; border: 0; border-radius: 10px; background: none; color: ${ACCENT}; font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
        .ffh .ffh-gpt:hover { background: ${ACCENT_SOFT}; }
        .ffh .ffh-row:hover { background: rgba(255,255,255,0.55); }
        .ffh .ffh-ask-wrap:focus-within { border-color: ${ACCENT} !important; box-shadow: 0 0 0 3px rgba(61,90,241,0.14); }
        .ffh #ffh-ask:focus { box-shadow: none; }
      `}</style>

      {hero}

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
