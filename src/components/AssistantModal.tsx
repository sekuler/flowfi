import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, X } from "lucide-react";
import { AGENT_TEXT, ASSISTANT_TEXT } from "../assistantText";
import { docsLink } from "../docsLinks";
import { T } from "./mainnetTheme";

// "Use with your AI" in the menu and under the Copilot: one text to copy, for people who are already in the app and so never
// see the section about it on the front page (LandingAgents.tsx). Two ways: a chat answers with a link that opens FlowFi, an
// agent with a wallet of its own finishes the job in the chat.

const WAYS = [
  {
    key: "link", tab: "Get a link", who: "ChatGPT, Claude, Gemini, Grok", text: ASSISTANT_TEXT, button: "Copy for your assistant", docs: "/use/ai-assistant", sub: "Free, nothing to install. You sign in your own wallet.",
    steps: [
      ["Copy the text and paste it into a chat", "Once is enough where the assistant remembers it."],
      ["Say what you want", "“FlowFi, 1 USDC to EURC” or “Bring 50 USDC from Base to Arc with FlowFi”."],
      ["Open the link and sign", "It comes back here with everything filled in. You see both amounts first."],
    ],
  },
  {
    key: "agent", tab: "Let it do the job", who: "Codex, Claude Code, Cursor", text: AGENT_TEXT, button: "Copy for your agent", docs: "/use/ai-agent", sub: "From a Circle wallet of its own, 0.001 USDC per request. No page opens.",
    steps: [
      ["Open Codex, Claude Code or Cursor", "The app on your computer. Paste the text there. A normal chat can only give you a link."],
      ["Answer its questions, once", "It sets up a Circle wallet with your email. Send it some USDC: only what the agent may use."],
      ["Say what you want", "“FlowFi, 1 USDC to EURC”. It shows the amounts, you say yes, and the result comes back into the chat."],
    ],
  },
] as const;

export default function AssistantModal({ onClose }: { onClose: () => void }) {
  const [at, setAt] = useState(0), [copied, setCopied] = useState(false);
  const way = WAYS[at];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(way.text); setCopied(true); window.setTimeout(() => setCopied(false), 2200); } catch { /* the text is on screen to copy by hand */ }
  };
  const turn = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    setAt(1 - at); setCopied(false); document.getElementById(`ffas-t${1 - at}`)?.focus();
  };
  return (
    <div className="ffas-veil" onClick={onClose}>
      <style>{CSS}</style>
      <div className="ffas" role="dialog" aria-modal="true" aria-label="Use FlowFi with your AI" onClick={(e) => e.stopPropagation()}>
        <header>
          <div><h2>Use FlowFi with your AI</h2><p>{way.sub}</p></div>
          <button type="button" className="ffas-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="ffas-tabs" role="tablist" aria-label="Which AI do you use?" onKeyDown={turn}>
          {WAYS.map((w, i) => (
            <button key={w.key} id={`ffas-t${i}`} type="button" role="tab" aria-selected={i === at} aria-controls="ffas-way" tabIndex={i === at ? 0 : -1} onClick={() => { setAt(i); setCopied(false); }}><b>{w.tab}</b>{w.who}</button>
          ))}
        </div>
        <div id="ffas-way" role="tabpanel" aria-labelledby={`ffas-t${at}`}>
          <ol>{way.steps.map(([title, sub]) => <li key={title}><b>{title}</b>{sub}</li>)}</ol>
          <p className="ffas-text">{way.text}</p>
          <button type="button" className="ffas-copy" autoFocus onClick={() => void copy()}>{copied ? <Check size={18} /> : <Copy size={18} />}{copied ? (at ? "Copied. Paste it into your agent" : "Copied. Paste it into a chat") : way.button}</button>
          <a href={docsLink(way.docs)} target="_blank" rel="noopener noreferrer">How it works<ArrowUpRight size={15} /></a>
        </div>
      </div>
    </div>
  );
}

const CSS = `
.ffas-veil { position: fixed; inset: 0; z-index: 1100; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,27,61,0.45); }
.ffas { box-sizing: border-box; width: 100%; max-width: 500px; max-height: calc(94vh / var(--ff-zoom, 1)); overflow-y: auto; padding: 26px; border-radius: 26px; background: #FFFFFF; color: ${T.ink}; box-shadow: 0 30px 70px -20px rgba(15,27,61,0.5); }
.ffas header { display: flex; justify-content: space-between; gap: 16px; }
.ffas h2 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; }
.ffas header p { margin: 5px 0 0; font-size: 14.5px; line-height: 1.45; color: ${T.muted}; }
.ffas-x { flex: none; width: 36px; height: 36px; display: grid; place-items: center; border: 0; border-radius: 11px; background: #F1F4FF; color: ${T.muted}; cursor: pointer; }
.ffas-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-top: 18px; padding: 5px; border-radius: 17px; background: #EEF2FF; }
.ffas-tabs button { padding: 9px 10px; border: 0; border-radius: 13px; background: transparent; color: ${T.muted}; font: inherit; font-size: 12.5px; line-height: 1.35; text-align: center; cursor: pointer; }
.ffas-tabs b { display: block; font-size: 15px; color: ${T.ink}; }
.ffas-tabs button[aria-selected="true"] { background: #FFFFFF; box-shadow: 0 2px 8px rgba(15,27,61,0.1); }
.ffas-tabs button[aria-selected="true"] b { color: ${T.blueDeep}; }
.ffas ol { margin: 18px 0 18px; padding: 0; list-style: none; counter-reset: s; display: grid; gap: 13px; }
.ffas li { counter-increment: s; position: relative; padding-left: 42px; font-size: 14.5px; line-height: 1.45; color: ${T.muted}; }
.ffas li::before { content: counter(s); position: absolute; left: 0; top: 1px; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; background: #E7ECFF; color: ${T.blueDeep}; font-size: 13.5px; font-weight: 700; }
.ffas li b { display: block; font-size: 15.5px; color: ${T.ink}; }
.ffas-text { margin: 0 0 14px; padding: 13px 15px; border-radius: 14px; background: #F4F6FF; font-size: 13px; line-height: 1.5; color: #3F4A63; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; }
.ffas-copy { width: 100%; min-height: 50px; display: flex; align-items: center; justify-content: center; gap: 9px; border: 0; border-radius: 15px; background: ${T.blue}; color: #FFFFFF; font: inherit; font-size: 16px; font-weight: 700; cursor: pointer; }
.ffas-copy:hover { background: ${T.blueDeep}; }
.ffas button:focus-visible, .ffas a:focus-visible { outline: 3px solid #9DB4FF; outline-offset: 2px; }
.ffas a { display: flex; align-items: center; justify-content: center; gap: 5px; margin-top: 14px; font-size: 14.5px; font-weight: 650; color: ${T.blue}; text-decoration: none; }
`;
