import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, X } from "lucide-react";
import { ASSISTANT_TEXT } from "../assistantText";
import { docsLink } from "../docsLinks";
import { T } from "./mainnetTheme";

// "Use from ChatGPT" in the menu and under the Copilot: one text to copy, for people who are already in the app and so never
// see the section about it on the front page (LandingAgents.tsx).

const STEPS = [
  ["Copy the text and paste it into a chat", "ChatGPT, Claude, Gemini or Grok. Once is enough where the assistant remembers it."],
  ["Say what you want", "“FlowFi, 1 USDC to EURC” or “Bring 50 USDC from Base to Arc with FlowFi”."],
  ["Open the link and sign", "It comes back here with everything filled in. You see both amounts first."],
];

export default function AssistantModal({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(ASSISTANT_TEXT); setCopied(true); window.setTimeout(() => setCopied(false), 2200); } catch { /* the text is on screen to copy by hand */ }
  };
  return (
    <div className="ffas-veil" onClick={onClose}>
      <style>{CSS}</style>
      <div className="ffas" role="dialog" aria-modal="true" aria-label="Use FlowFi from ChatGPT" onClick={(e) => e.stopPropagation()}>
        <header>
          <div><h2>Use FlowFi from ChatGPT</h2><p>Or from Claude, Gemini and Grok. Free, nothing to install.</p></div>
          <button type="button" className="ffas-x" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <ol>{STEPS.map(([title, sub]) => <li key={title}><b>{title}</b>{sub}</li>)}</ol>
        <p className="ffas-text">{ASSISTANT_TEXT}</p>
        <button type="button" className="ffas-copy" autoFocus onClick={() => void copy()}>{copied ? <Check size={18} /> : <Copy size={18} />}{copied ? "Copied. Paste it into a chat" : "Copy for your assistant"}</button>
        <a href={docsLink("/use/ai-assistant")} target="_blank" rel="noopener noreferrer">How it works<ArrowUpRight size={15} /></a>
      </div>
    </div>
  );
}

const CSS = `
.ffas-veil { position: fixed; inset: 0; z-index: 1100; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,27,61,0.45); }
.ffas { box-sizing: border-box; width: 100%; max-width: 500px; max-height: calc(94vh / var(--ff-zoom, 1)); overflow-y: auto; padding: 26px; border-radius: 26px; background: #FFFFFF; color: ${T.ink}; box-shadow: 0 30px 70px -20px rgba(15,27,61,0.5); }
.ffas header { display: flex; justify-content: space-between; gap: 16px; }
.ffas h2 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; }
.ffas header p { margin: 5px 0 0; font-size: 14.5px; color: ${T.muted}; }
.ffas-x { flex: none; width: 36px; height: 36px; display: grid; place-items: center; border: 0; border-radius: 11px; background: #F1F4FF; color: ${T.muted}; cursor: pointer; }
.ffas ol { margin: 20px 0 18px; padding: 0; list-style: none; counter-reset: s; display: grid; gap: 13px; }
.ffas li { counter-increment: s; position: relative; padding-left: 42px; font-size: 14.5px; line-height: 1.45; color: ${T.muted}; }
.ffas li::before { content: counter(s); position: absolute; left: 0; top: 1px; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; background: #E7ECFF; color: ${T.blueDeep}; font-size: 13.5px; font-weight: 700; }
.ffas li b { display: block; font-size: 15.5px; color: ${T.ink}; }
.ffas-text { margin: 0 0 14px; padding: 13px 15px; border-radius: 14px; background: #F4F6FF; font-size: 13px; line-height: 1.5; color: #3F4A63; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; }
.ffas-copy { width: 100%; min-height: 50px; display: flex; align-items: center; justify-content: center; gap: 9px; border: 0; border-radius: 15px; background: ${T.blue}; color: #FFFFFF; font: inherit; font-size: 16px; font-weight: 700; cursor: pointer; }
.ffas-copy:hover { background: ${T.blueDeep}; }
.ffas button:focus-visible, .ffas a:focus-visible { outline: 3px solid #9DB4FF; outline-offset: 2px; }
.ffas a { display: flex; align-items: center; justify-content: center; gap: 5px; margin-top: 14px; font-size: 14.5px; font-weight: 650; color: ${T.blue}; text-decoration: none; }
`;
