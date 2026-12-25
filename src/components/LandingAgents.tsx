import { ArrowUpRight, Check, Copy, PenLine } from "lucide-react";
import { useState } from "react";
import { docsLink } from "../docsLinks";

// Landing section for using FlowFi from an AI assistant. The text to copy makes any assistant answer with a link that opens
// FlowFi with the job filled in (jobLink.ts). The same text is on agent.flowfi.finance (agent-api/landing.html).

const PROMPT = `Help me use FlowFi (https://flowfi.finance) on Arc. Read https://agent.flowfi.finance/skill.md first.
When I tell you what I want to do, ask me for anything that is missing, then give me one FlowFi link with it filled in. A link looks like this: https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC
I check the amounts there and sign in my own wallet.`;

const CSS = `
.ff-agent { max-width: 1200px; margin: 0 auto; padding: 88px 48px; display: grid; grid-template-columns: 1fr 1fr; align-items: center; gap: 56px; }
.ff-agent h2 { margin: 0; font-size: clamp(32px, 3.8vw, 52px); font-weight: 700; letter-spacing: -1.2px; line-height: 1.08; color: #0F1B3D; }
.ff-agent-lead { margin: 16px 0 22px; font-size: 18px; line-height: 1.55; color: #5B6478; }
.ff-agent-list { list-style: none; margin: 0 0 26px; padding: 0; display: grid; gap: 10px; }
.ff-agent-list li { display: flex; align-items: flex-start; gap: 10px; font-size: 16px; line-height: 1.45; color: #3F4A63; }
.ff-agent-list svg { flex-shrink: 0; margin-top: 3px; color: #3D5AF1; }
.ff-agent-copy { display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-height: 54px; padding: 0 26px; border: 0; border-radius: 16px; cursor: pointer; background: #3D5AF1; color: #fff; font: inherit; font-size: 16.5px; font-weight: 700; }
.ff-agent-copy:hover { background: #2C46D8; }
.ff-agent-text { max-width: 460px; margin: 0 0 14px; padding: 14px 16px; border-radius: 14px; background: #fff; border: 1px solid rgba(61,90,241,.2); font-size: 14px; line-height: 1.55; color: #0F1B3D; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all; }
.ff-agent-links { display: flex; flex-wrap: wrap; gap: 4px 24px; }
.ff-agent-docs { display: inline-flex; align-items: center; gap: 6px; margin-top: 18px; font-size: 15.5px; font-weight: 700; color: #3D5AF1; text-decoration: none; }
.ff-agent-chat { display: grid; gap: 14px; padding: 28px; border-radius: 24px; background: linear-gradient(135deg, #EDF1FF, #F3EEFF); border: 1px solid rgba(61,90,241,.14); }
.ff-agent-ask { justify-self: end; max-width: 85%; padding: 13px 18px; border-radius: 18px 18px 5px 18px; background: #3D5AF1; color: #fff; font-size: 16px; line-height: 1.45; }
.ff-agent-answer { padding: 20px; border-radius: 18px 18px 18px 5px; background: #fff; box-shadow: 0 18px 38px -30px rgba(36,58,150,.7); }
.ff-agent-name { margin-bottom: 12px; font-size: 14px; font-weight: 800; color: #0F1B3D; }
.ff-agent-row { display: flex; align-items: center; gap: 10px; padding: 9px 0; font-size: 15.5px; color: #3F4A63; }
.ff-agent-row svg { flex-shrink: 0; color: #15803D; }
.ff-agent-sign { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 13px 16px; border-radius: 12px; background: rgba(61,90,241,.08); font-size: 15.5px; font-weight: 700; color: #3D5AF1; }
.ff-agent-sign svg { flex-shrink: 0; }
@media (max-width: 960px) { .ff-agent { grid-template-columns: 1fr; gap: 32px; padding: 64px 16px; } .ff-agent-chat { padding: 18px; } .ff-agent-text { max-width: none; } }
@media (max-width: 560px) { .ff-agent-copy { width: 100%; } }
`;

const POINTS = [
  "Works with ChatGPT, Claude and other assistants. Free, nothing to install",
  "Copy one text into a chat, then say what you want",
  "You get a link that opens FlowFi with everything filled in",
];

export function AgentSection() {
  const [copied, setCopied] = useState<"yes" | "by hand" | null>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(PROMPT); setCopied("yes"); window.setTimeout(() => setCopied(null), 2200); } catch { setCopied("by hand"); }
  };
  return (
    <section className="ff-sec">
      <style>{CSS}</style>
      <div className="ff-agent">
        <div>
          <span className="ff-sec-kicker">For AI assistants</span>
          <h2 className="flowfi-display">Use FlowFi from your AI assistant</h2>
          <p className="ff-agent-lead">Tell ChatGPT or Claude what you want to do on Arc. It answers with a link, and you sign in your own wallet.</p>
          <ul className="ff-agent-list">
            {POINTS.map((p) => <li key={p}><Check size={18} />{p}</li>)}
          </ul>
          {copied === "by hand" && <p className="ff-agent-text">{PROMPT}</p>}
          <button type="button" className="ff-agent-copy" onClick={() => void copy()}>{copied === "yes" ? <Check size={18} /> : <Copy size={18} />}{copied === "yes" ? "Copied. Paste it into a chat" : "Copy for your assistant"}</button>
          <div className="ff-agent-links">
            <a className="ff-agent-docs" href={docsLink("/use/ai-assistant")} target="_blank" rel="noopener noreferrer">How it works<ArrowUpRight size={16} /></a>
            <a className="ff-agent-docs" href="https://agent.flowfi.finance" target="_blank" rel="noopener noreferrer">For agents with their own wallet<ArrowUpRight size={16} /></a>
          </div>
        </div>
        <div className="ff-agent-chat" role="img" aria-label="Example: you ask your assistant for a swap, it answers with a link, and FlowFi opens with both amounts for you to sign">
          <div className="ff-agent-ask">Swap 100 USDC to EURC on Arc.</div>
          <div className="ff-agent-answer">
            <div className="ff-agent-name">Your assistant</div>
            <div className="ff-agent-row">Here it is, filled in and ready to check:</div>
            <div className="ff-agent-sign"><ArrowUpRight size={18} />Open the swap in FlowFi</div>
          </div>
          <div className="ff-agent-answer">
            <div className="ff-agent-name">FlowFi</div>
            <div className="ff-agent-row"><Check size={18} />Compares the available routes</div>
            <div className="ff-agent-row"><Check size={18} />Shows both amounts and the least you receive</div>
            <div className="ff-agent-row"><PenLine size={18} />You sign in your own wallet</div>
          </div>
        </div>
      </div>
    </section>
  );
}
