import type { JSX } from 'react';
import { useState } from "react";
import { getFormattedMarketAnalysis } from "../marketData";
import { setCopilotPrefill, clearCopilotPrefill, type CopilotPrefill } from "../copilotPrefill";

// Mainnet counterpart to AiCopilot.tsx. Deliberately much thinner:
// testnet's Copilot directly EXECUTES swap/strategy/cross-chain-send by
// signing writeContract calls against FlowFi's own testnet pool
// (POOL_ADDRESS/SWAP_ABI) and CCTP TokenMessenger -- none of which exist
// on mainnet (Pools was never ported; mainnet Bridge/Swap go through
// LI.FI's aggregated routing instead of a fixed contract call this
// component could safely construct on its own). So this version never
// signs anything itself -- for any bridge/swap intent, it just routes the
// user to the matching mainnet tab (mainnetbridge / mainnetswap), same
// "I can't do this myself, here's the page" pattern the testnet Copilot
// already uses for its own "bridge" action. Everything else (general
// questions, market analysis) reuses the exact same approach as
// AiCopilot/AiNarrator: getFormattedMarketAnalysis first, /api/claude
// fallback, no financial advice.
const ANALYSIS_SECTION_HEADERS = new Set([
  "TIMEFRAME", "KEY LEVELS", "MULTI-TIMEFRAME INSIGHT", "WHAT TO WATCH",
  "Tokenomics", "Token Vesting & Unlocks", "PRICE STABILITY", "STABILITY NOTE", "Supply",
  "TOP PROTOCOLS", "STABLECOINS", "ECOSYSTEM INSIGHT",
]);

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
      nodes.push(<div key={i} style={{ marginTop: 10, marginBottom: 2, paddingTop: 8, borderTop: "1px solid #FDE68A", fontSize: expanded ? 12 : 11, fontWeight: 800, letterSpacing: 0.6, color: "#3D5AF1", textTransform: "uppercase" }}>{trimmed}</div>);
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

type MainnetTab = "mainnetbridge" | "mainnetswap";

interface Props {
  onNavigate: (tab: MainnetTab) => void;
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

interface Message {
  role: "user" | "assistant";
  content: string;
  intent?: ParsedIntent;
  confirmed?: boolean;
}

async function parseIntent(text: string): Promise<ParsedIntent> {
  const response = await fetch("/api/claude", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task: "mainnet-intent", text }),
  });
  const data = await response.json();
  if (!data.content) throw new Error(data?.error?.message ?? data?.error ?? "The AI service did not answer. Please try again.");
  const raw = data.content?.[0]?.text ?? "{}";
  return JSON.parse(raw.replace(/```json|```/g, "").trim());
}

async function answerGeneralQuestion(text: string): Promise<string> {
  const marketAnswer = await getFormattedMarketAnalysis(text);
  if (marketAnswer) return marketAnswer;
  const response = await fetch("/api/claude", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task: "mainnet-general", text }),
  });
  const data = await response.json();
  if (!data.content) return data?.error?.message ?? data?.error ?? "The AI service did not answer. Please try again.";
  return data.content?.[0]?.text ?? "I couldn't find an answer to that.";
}

export default function AiCopilotMainnet({ onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);

  async function handleSend() {
    if (!input.trim() || loading) return;
    const text = input.trim();
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    setLoading(true);
    try {
      const intent = await parseIntent(text);
      if (intent.action === "unknown") {
        const answer = await answerGeneralQuestion(text);
        setMessages((prev) => [...prev, { role: "assistant", content: answer }]);
      } else {
        setMessages((prev) => [...prev, { role: "assistant", content: intent.summary, intent }]);
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : JSON.stringify(err);
      setMessages((prev) => [...prev, { role: "assistant", content: `I couldn't complete that: ${detail}` }]);
    } finally {
      setLoading(false);
    }
  }

  function goToPage(intent: ParsedIntent, msgIndex: number) {
    const targetTab: MainnetTab = intent.action === "bridge" ? "mainnetbridge" : "mainnetswap";
    const prefill = prefillFor(intent);
    // USDC from Sui has its own tab on the Bridge page (it needs a Sui wallet).
    if (intent.action === "bridge" && (intent.fromChain ?? "").toLowerCase() === "sui") { try { sessionStorage.setItem("flowfi-bridge-mode", "sui"); } catch { /* the page opens on its first tab */ } }
    if (prefill) setCopilotPrefill(prefill); else clearCopilotPrefill();
    onNavigate(targetTab);
    const pageLabel = intent.action === "bridge" ? "Bridge" : "Swap";
    const reply = prefill
      ? `I've filled in the ${pageLabel} form for you. Review it and confirm with your own wallet when you're ready.`
      : `I've taken you to the ${pageLabel} page. Enter the details there and confirm with your own wallet.`;
    setMessages((prev) => [
      ...prev.map((m, i) => (i === msgIndex ? { ...m, confirmed: true } : m)),
      { role: "assistant", content: reply },
    ]);
    setOpen(true);
  }

  return (
    <>
      {expanded && open && (
        <div onClick={() => setExpanded(false)} style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.35)", zIndex: 998 }} />
      )}
      <div style={expanded
        ? { position: "fixed", top: 16, right: 16, bottom: 16, zIndex: 999 }
        : { position: "fixed", bottom: 24, right: 24, zIndex: 999 }}>
      {open && (
        <div style={expanded
          ? { width: "min(560px, calc(100vw - 32px))", height: "100%", background: "#ffffff", border: "1px solid #D4C9FA", borderRadius: 20, boxShadow: "-16px 0 48px rgba(61,90,241,0.16)", display: "flex", flexDirection: "column", overflow: "hidden" }
          : { width: 360, maxHeight: 480, background: "#ffffff", border: "1px solid #D4C9FA", borderRadius: 20, boxShadow: "0 16px 48px rgba(217,119,6,0.2)", display: "flex", flexDirection: "column", marginBottom: 12, overflow: "hidden" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: expanded ? "1.1rem 1.4rem" : "0.9rem 1.1rem", background: "linear-gradient(135deg, #E3E8FD, #FDE68A)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ width: expanded ? 30 : 24, height: expanded ? 30 : 24, borderRadius: 8, background: "#3D5AF1", display: "flex", alignItems: "center", justifyContent: "center", fontSize: expanded ? 15 : 12, color: "#fff" }}>⚡</div>
              <span style={{ fontSize: expanded ? 16 : 13, fontWeight: 800, color: "#111827" }}>FlowFi Copilot — Mainnet</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button onClick={() => setExpanded(!expanded)} title={expanded ? "Shrink" : "Expand"}
                style={{ background: "rgba(61,90,241,0.1)", border: "none", borderRadius: 8, color: "#3D5AF1", cursor: "pointer", fontSize: 13, width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center" }}>
                {expanded ? "⤡" : "⤢"}
              </button>
              <button onClick={() => { setOpen(false); setExpanded(false); }} style={{ background: "none", border: "none", color: "#6B7280", cursor: "pointer", fontSize: 16 }}>✕</button>
            </div>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: expanded ? "1.4rem" : "1rem", display: "flex", flexDirection: "column", gap: expanded ? 14 : 10, minHeight: expanded ? undefined : 200, maxHeight: expanded ? undefined : 320 }}>
            {messages.length === 0 && (
              <div style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.6 }}>
                Try: "Bring my USDC from Base to Arc" or "Swap USDC for ETH on Arc". Real funds — I'll take you to the right page to confirm with your own wallet.
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: m.role === "user" ? "90%" : "100%" }}>
                <div style={{
                  background: m.role === "user" ? "#3D5AF1" : "#EEF2FF",
                  borderRadius: 12, padding: expanded ? "0.9rem 1.1rem" : "0.6rem 0.8rem", color: m.role === "user" ? "#ffffff" : "#374151",
                }}>
                  {m.role === "assistant" ? renderMessageContent(m.content, expanded) : <span style={{ fontSize: expanded ? 15 : 13 }}>{m.content}</span>}
                </div>
                {m.intent && m.intent.action !== "unknown" && !m.confirmed && (
                  <div style={{ marginTop: 6, background: "#EEF2FF", borderRadius: 12, padding: "0.7rem 0.8rem" }}>
                    <button onClick={() => goToPage(m.intent!, i)}
                      style={{ width: "100%", padding: "0.55rem", borderRadius: 10, border: "none", background: "#3D5AF1", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                      Take me there
                    </button>
                  </div>
                )}
                {m.confirmed && (
                  <div style={{ marginTop: 6, fontSize: 11, color: "#16A34A", fontWeight: 700 }}>✓ Redirected</div>
                )}
              </div>
            ))}
            {loading && <div style={{ fontSize: 12, color: "#6B7280" }}>Thinking...</div>}
          </div>

          <div style={{ display: "flex", gap: 8, padding: expanded ? "1.2rem 1.4rem" : "0.9rem", borderTop: "1px solid #D4C9FA" }}>
            <input type="text" placeholder="Tell me what to do..." value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleSend(); }}
              disabled={loading}
              style={{ flex: 1, background: "#EEF2FF", border: "none", borderRadius: 12, padding: expanded ? "0.9rem 1.1rem" : "0.6rem 0.8rem", fontSize: expanded ? 15 : 13, color: "#111827", outline: "none" }} />
            <button onClick={handleSend} disabled={loading || !input.trim()}
              style={{ padding: expanded ? "0.9rem 1.4rem" : "0.6rem 1rem", borderRadius: 12, border: "none", background: "#3D5AF1", color: "#fff", fontSize: expanded ? 15 : 13, fontWeight: 700, cursor: loading || !input.trim() ? "not-allowed" : "pointer", opacity: loading || !input.trim() ? 0.6 : 1 }}>
              Send
            </button>
          </div>
        </div>
      )}

      {!expanded && (
        <button onClick={() => setOpen(!open)}
          style={{
            width: 58, height: 58, borderRadius: "50%", border: "none",
            background: "#3D5AF1", color: "#fff", fontSize: 22, cursor: "pointer",
            boxShadow: "0 8px 24px rgba(61,90,241,0.45)", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
          {open ? "✕" : "⚡"}
        </button>
      )}
      </div>
    </>
  );
}
