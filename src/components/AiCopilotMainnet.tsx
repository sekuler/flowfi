import type { JSX } from 'react';
import { useEffect, useMemo, useRef, useState } from "react";
import type { EIP1193Provider } from "viem";
import { ArrowUp, Maximize2, Minimize2, X } from "lucide-react";
import { getFormattedMarketAnalysis } from "../marketData";
import { setCopilotPrefill, clearCopilotPrefill, wantSend, type CopilotPrefill } from "../copilotPrefill";
import { askAi, lost } from "../copilotAi";
import { act, newestCard, replyTo, type Reply } from "../copilotChat";
import { fromAi } from "../copilotCommand";
import type { Read } from "../copilotMoves";
import { COPILOT_CSS, CopilotCard, CopilotNext, type CopilotTab } from "./CopilotCards";
import FlowFiMark from "./FlowFiMark";
import { T } from "./mainnetTheme";
import { useAtEnd } from "./useAtEnd";

// The Copilot in the corner of every screen except Home (which has it as a card).
// It does things right here: swaps, moves between networks, vaults on Earn and the Gateway balance. copilotChat.ts reads the
// sentence without the AI and answers with a card that shows both amounts and one button, or asks for what is missing.
// Everything else is answered: market data first (getFormattedMarketAnalysis), then /api/claude. No financial advice, and
// nothing is sent without the user's own wallet.
const ANALYSIS_SECTION_HEADERS = new Set([
  "TIMEFRAME", "KEY LEVELS", "MULTI-TIMEFRAME INSIGHT", "WHAT TO WATCH",
  "Tokenomics", "Token Vesting & Unlocks", "PRICE STABILITY", "STABILITY NOTE", "Supply",
  "TOP PROTOCOLS", "STABLECOINS", "ECOSYSTEM INSIGHT",
]);

const isAnalysis = (text: string) => text.split("\n").some((l) => ANALYSIS_SECTION_HEADERS.has(l.trim()));

function renderMessageContent(content: string | undefined, expanded: boolean) {
  const lines = (content ?? "").split("\n");
  const nodes: JSX.Element[] = [];
  let i = 0;
  if (lines[0]) {
    nodes.push(<div key="title" style={{ fontSize: expanded ? 17 : 14, fontWeight: 800, color: "#111827", marginBottom: 2 }}>{lines[0]}</div>);
    i = 1;
  }
  if (lines[1] && lines[1].startsWith("$")) {
    nodes.push(<div key="price" style={{ fontSize: expanded ? 22 : 16, fontWeight: 800, color: "#3D5AF1", fontFamily: "ui-monospace, monospace", marginBottom: 2 }}>{lines[1]}</div>);
    i = 2;
  }
  for (; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (ANALYSIS_SECTION_HEADERS.has(trimmed)) {
      nodes.push(<div key={i} style={{ marginTop: 10, marginBottom: 2, paddingTop: 8, borderTop: "1px solid #D5DEFF", fontSize: expanded ? 12 : 11, fontWeight: 800, letterSpacing: 0.6, color: "#3D5AF1", textTransform: "uppercase" }}>{trimmed}</div>);
    } else if (trimmed.startsWith("⚠️")) {
      nodes.push(<div key={i} style={{ marginTop: 10, fontSize: expanded ? 12 : 10, color: "#9CA3AF", lineHeight: 1.4 }}>{line}</div>);
    } else if (trimmed.length > 0) {
      nodes.push(<div key={i} style={{ fontSize: expanded ? 14 : 12.5, color: "#374151", lineHeight: 1.55 }}>{line}</div>);
    } else {
      nodes.push(<div key={i} style={{ height: 2 }} />);
    }
  }
  return <>{nodes}</>;
}

interface Props {
  address: string;
  provider?: EIP1193Provider;
  onNavigate: (tab: CopilotTab) => void;
}

interface ParsedIntent {
  action: "bridge" | "swap" | "unknown";
  summary: string;
  amount?: string | null;
  fromToken?: string | null;
  toToken?: string | null;
  fromChain?: string | null;
}

const SWAP_TOKENS = ["USDC", "EURC", "cirBTC", "USYC"];
// Same keys as SOURCE_CHAINS in NativeCctpBridge (kept here so Copilot does not load the bridge code).
const BRIDGE_CHAINS = ["ethereum", "avalanche", "optimism", "arbitrum", "base", "polygon", "unichain", "linea", "codex", "sonic", "worldchain", "monad", "sei", "xdc", "hyperevm", "ink", "plume", "morph"];
const cleanAmount = (a?: string | null) => (a && /^\d+(\.\d+)?$/.test(a.trim()) && Number(a) > 0 ? a.trim() : null);
const matchToken = (t?: string | null) => SWAP_TOKENS.find((s) => s.toLowerCase() === (t ?? "").toLowerCase()) ?? null;

// Turns what the user typed into a form prefill, only when the parts are clear.
function prefillFor(intent: ParsedIntent): CopilotPrefill | null {
  const amount = cleanAmount(intent.amount);
  if (!amount) return null;
  if (intent.action === "swap") {
    const fromToken = matchToken(intent.fromToken) ?? "USDC";
    const toToken = matchToken(intent.toToken);
    if (!toToken || toToken === fromToken) return null;
    return { kind: "swap", fromToken, toToken, amount };
  }
  if (intent.action === "bridge") {
    const chain = (intent.fromChain ?? "").toLowerCase();
    const token = matchToken(intent.fromToken);
    if (!BRIDGE_CHAINS.includes(chain) || (token && token !== "USDC")) return null;
    return { kind: "bridge", fromChain: chain, amount };
  }
  return null;
}

interface Message extends Reply {
  role: "user" | "assistant";
  intent?: ParsedIntent;
  confirmed?: boolean;
}

const parseIntent = async (text: string): Promise<ParsedIntent> => JSON.parse((await askAi("mainnet-intent", text)).replace(/```json|```/g, "").trim());
const answerGeneralQuestion = async (text: string): Promise<string> => (await getFormattedMarketAnalysis(text)) || askAi("mainnet-general", text);

const TRY = ["Bring 50 USDC from Base to Arc", "Swap 10 USDC to EURC", "Deposit 20 USDC into Galaxy", "Withdraw 10 USDC from Gateway"];

export default function AiCopilotMainnet({ address, provider, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const { list, inner, onScroll } = useAtEnd(useMemo(() => ({ messages, loading }), [messages, loading]));
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  const newest = newestCard(messages);

  async function handleSend(said: string) {
    const text = said.trim();
    if (!text || loading) return;
    const say = (m: Omit<Message, "role">) => setMessages((prev) => [...prev, { role: "assistant", ...m }]);
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    const reply = act(text, messages[messages.length - 1]);
    if (reply) return say(reply);
    setLoading(true);
    try {
      const intent = await parseIntent(text);
      const swap = fromAi(text, intent);
      if (swap) say({ content: "", card: { swap } });
      else if (intent.action === "unknown") say({ content: await answerGeneralQuestion(text) });
      else say({ content: intent.summary, intent });
    } catch (err) {
      say(lost(text, err));
    } finally {
      setLoading(false);
    }
  }

  /** An answer on a card: the next question or card, under what was tapped or in place of a question that answered itself. */
  function next(at: number, read: Read, said: string | null) {
    if (!read) return;
    const reply: Message = { role: "assistant", ...replyTo(read) };
    setMessages((prev) => (said === null ? prev.map((m, i) => (i === at ? reply : m)) : [...prev, { role: "user", content: said }, reply]));
  }

  function goToPage(intent: ParsedIntent, msgIndex: number) {
    const targetTab: CopilotTab = intent.action === "bridge" ? "mainnetbridge" : "mainnetswap";
    const prefill = prefillFor(intent);
    // USDC from Sui has its own tab on the Bridge page (it needs a Sui wallet).
    if (intent.action === "bridge" && (intent.fromChain ?? "").toLowerCase() === "sui") { try { sessionStorage.setItem("flowfi-bridge-mode", "sui"); } catch { /* the page opens on its first tab */ } }
    openPage(targetTab, prefill);
    const pageLabel = intent.action === "bridge" ? "Bridge" : "Swap";
    const reply = prefill
      ? `I've filled in the ${pageLabel} form for you. Review it and confirm with your own wallet when you're ready.`
      : `I've taken you to the ${pageLabel} page. Enter the details there and confirm with your own wallet.`;
    setMessages((prev) => [...prev.map((m, i) => (i === msgIndex ? { ...m, confirmed: true } : m)), { role: "assistant", content: reply }]);
  }
  function openPage(tab: CopilotTab, prefill: CopilotPrefill | null) {
    if (prefill) setCopilotPrefill(prefill); else clearCopilotPrefill();
    if (tab === "home") wantSend();
    onNavigate(tab);
  }

  return (
    <>
      <style>{CSS}{COPILOT_CSS}</style>
      {expanded && open && <div className="ffcp-veil" onClick={() => setExpanded(false)} />}
      {/* Hidden, not removed, while closed: something that is under way keeps its card. */}
      <section className={`ffcp${expanded ? " wide" : ""}`} aria-label="FlowFi Copilot" hidden={!open}>
        <header>
          <FlowFiMark size={34} />
          <div><strong>FlowFi Copilot</strong><span>Tell it what to do</span></div>
          <button type="button" onClick={() => setExpanded(!expanded)} aria-label={expanded ? "Shrink" : "Expand"}>{expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
          <button type="button" onClick={() => { setOpen(false); setExpanded(false); }} aria-label="Close"><X size={19} /></button>
        </header>
        <div className="ffcp-list" ref={list} onScroll={onScroll}>
          <div className="ffcp-in" ref={inner}>
          {messages.length === 0 && (
            <div className="ffcp-try">
              <p>Write it like you would say it. You see both amounts first, then confirm in your own wallet.</p>
              {TRY.map((t) => <button key={t} type="button" onClick={() => void handleSend(t)}>{t}</button>)}
            </div>
          )}
          {messages.map((m, i) => (
            m.card ? <CopilotCard key={i} reply={m} address={address} provider={provider} live={i === newest} onOpen={openPage} onNext={(r, said) => next(i, r, said)} />
            : <div key={i} className={m.role === "user" ? "ffcp-me" : "ffcp-it"}>
                {m.role === "assistant" && isAnalysis(m.content) ? renderMessageContent(m.content, expanded) : m.content}
                {m.intent && !m.confirmed && <button type="button" className="ffcp-take" onClick={() => goToPage(m.intent!, i)}>{m.intent.action === "bridge" ? "Open Bridge" : "Open Swap"}</button>}
                <CopilotNext reply={m} onSay={(t) => void handleSend(t)} onOpen={openPage} />
              </div>
          ))}
          {loading && <div className="ffcp-it ffcp-dots" role="status" aria-label="Thinking"><i /><i /><i /></div>}
          </div>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void handleSend(input); }}>
          <input ref={box} type="text" placeholder="Bring 50 USDC from Base" aria-label="Message to the Copilot" value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} />
          <button type="submit" disabled={loading || !input.trim()} aria-label="Send"><ArrowUp size={20} strokeWidth={2.6} /></button>
        </form>
      </section>
      {!expanded && (
        <button type="button" className="ffcp-open" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Close the Copilot" : "Open the Copilot"}>
          {open ? <X size={22} /> : <><FlowFiMark size={34} /><span>Copilot</span></>}
        </button>
      )}
    </>
  );
}

const CSS = `
.ffcp { position: fixed; right: 24px; bottom: 96px; z-index: 999; box-sizing: border-box; width: min(410px, calc(100vw - 24px)); max-height: min(660px, calc(100vh - 120px)); display: flex; flex-direction: column; border-radius: 26px; overflow: hidden; background: #FAFBFF; border: 1px solid #DDE4FF; box-shadow: 0 40px 90px -40px rgba(20,36,110,0.65); color: ${T.ink}; }
.ffcp[hidden] { display: none; }
.ffcp.wide { top: 16px; right: 16px; bottom: 16px; width: min(560px, calc(100vw - 32px)); max-height: none; }
.ffcp-veil { position: fixed; inset: 0; z-index: 998; background: rgba(15,27,61,0.38); }
.ffcp header { display: flex; align-items: center; gap: 11px; padding: 15px 14px 13px 17px; border-bottom: 1px solid #E7EBFB; }
.ffcp header div { display: flex; flex-direction: column; margin-right: auto; line-height: 1.25; }
.ffcp header strong { font-size: 16px; font-weight: 700; }
.ffcp header span { font-size: 12.5px; color: ${T.muted}; }
.ffcp header button { width: 38px; height: 38px; display: grid; place-items: center; border: 0; border-radius: 11px; background: transparent; color: ${T.muted}; cursor: pointer; }
.ffcp header button:hover { background: #EDF1FF; color: ${T.blue}; }
.ffcp-list { flex: 1; min-height: 0; overflow-y: auto; }
.ffcp-in { display: flex; flex-direction: column; gap: 11px; padding: 16px; }
.ffcp-try { display: flex; flex-direction: column; gap: 8px; }
.ffcp-try p { margin: 0 0 4px; font-size: 14px; line-height: 1.5; color: ${T.muted}; }
.ffcp-try button { min-height: 46px; padding: 10px 15px; text-align: left; border-radius: 14px; border: 1px solid #DDE4FF; background: #FFFFFF; color: ${T.ink}; font: inherit; font-size: 14.5px; font-weight: 600; cursor: pointer; }
.ffcp-try button:hover { border-color: ${T.blue}; color: ${T.blueDeep}; }
.ffcp-me { align-self: flex-end; max-width: 86%; padding: 10px 15px; border-radius: 18px 18px 5px 18px; background: ${T.blue}; color: #FFFFFF; font-size: 14.5px; line-height: 1.45; overflow-wrap: anywhere; }
.ffcp-it { align-self: flex-start; max-width: 94%; padding: 11px 15px; border-radius: 18px 18px 18px 5px; background: #EEF2FF; font-size: 14.5px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.ffcp-take { display: block; width: 100%; min-height: 42px; margin-top: 10px; border: 0; border-radius: 12px; background: ${T.blue}; color: #FFFFFF; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
.ffcp-dots { display: flex; gap: 5px; padding: 15px; }
.ffcp-dots i { width: 7px; height: 7px; border-radius: 50%; background: ${T.blue}; animation: ffcp-dot 1s ease-in-out infinite; }
.ffcp-dots i:nth-child(2) { animation-delay: 0.15s; } .ffcp-dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes ffcp-dot { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }
.ffcp form { display: flex; gap: 8px; margin: 0 14px 14px; padding: 6px 6px 6px 16px; border-radius: 17px; border: 1px solid #C9D3FB; background: #FFFFFF; }
.ffcp form:focus-within { border-color: ${T.blue}; box-shadow: 0 0 0 3px rgba(61,90,241,0.14); }
.ffcp form input { flex: 1; min-width: 0; border: 0; outline: none; box-shadow: none; background: transparent; font: inherit; font-size: 16px; color: ${T.ink}; }
.ffcp form button { width: 42px; height: 42px; flex-shrink: 0; display: grid; place-items: center; border: 0; border-radius: 12px; background: ${T.blue}; color: #FFFFFF; cursor: pointer; }
.ffcp form button:disabled { background: #E1E6F8; color: #7C87A6; cursor: default; }
.ffcp-open { position: fixed; right: 24px; bottom: 24px; z-index: 999; min-width: 56px; height: 56px; display: inline-flex; align-items: center; justify-content: center; gap: 10px; padding: 0 20px 0 11px; border: 1px solid #DDE4FF; border-radius: 19px; background: #FFFFFF; color: ${T.ink}; font: inherit; font-size: 15.5px; font-weight: 700; cursor: pointer; box-shadow: 0 18px 40px -18px rgba(31,64,210,0.7); }
.ffcp-open[aria-expanded="true"] { padding: 0; color: ${T.muted}; }
@media (max-width: 600px) { .ffcp { right: 12px; bottom: 84px; max-height: calc(100dvh - 100px); } .ffcp.wide { inset: 0; width: auto; border-radius: 0; } .ffcp-open { right: 14px; bottom: 16px; height: 52px; } }
@media (prefers-reduced-motion: reduce) { .ffcp-dots i { animation: none; } }
`;
