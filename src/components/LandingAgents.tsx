import { ArrowUpRight, Check, Copy, PenLine } from "lucide-react";
import { useState } from "react";
import { docsLink } from "../docsLinks";

// Landing section for the Agent API and its MCP server (agent.flowfi.finance).

const MCP_URL = "https://agent.flowfi.finance/mcp";

const CSS = `
.ff-agent { max-width: 1200px; margin: 0 auto; padding: 88px 48px; display: grid; grid-template-columns: 1fr 1fr; align-items: center; gap: 56px; }
.ff-agent h2 { margin: 0; font-size: clamp(32px, 3.8vw, 52px); font-weight: 700; letter-spacing: -1.2px; line-height: 1.08; color: #0F1B3D; }
.ff-agent-lead { margin: 16px 0 22px; font-size: 18px; line-height: 1.55; color: #5B6478; }
.ff-agent-list { list-style: none; margin: 0 0 26px; padding: 0; display: grid; gap: 10px; }
.ff-agent-list li { display: flex; align-items: flex-start; gap: 10px; font-size: 16px; line-height: 1.45; color: #3F4A63; }
.ff-agent-list svg { flex-shrink: 0; margin-top: 3px; color: #3D5AF1; }
.ff-agent-url { display: flex; align-items: center; gap: 10px; max-width: 420px; padding: 6px 6px 6px 16px; border-radius: 14px; background: #fff; border: 1px solid rgba(61,90,241,.2); box-sizing: border-box; }
.ff-agent-url code { flex: 1; min-width: 0; overflow-wrap: anywhere; font-family: 'Geist Mono', ui-monospace, Menlo, Consolas, monospace; font-size: 14px; color: #0F1B3D; }
.ff-agent-url button { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; padding: 10px 14px; border: 0; border-radius: 10px; cursor: pointer; background: #3D5AF1; color: #fff; font: inherit; font-size: 14px; font-weight: 700; }
.ff-agent-docs { display: inline-flex; align-items: center; gap: 6px; margin-top: 18px; font-size: 15.5px; font-weight: 700; color: #3D5AF1; text-decoration: none; }
.ff-agent-chat { display: grid; gap: 14px; padding: 28px; border-radius: 24px; background: linear-gradient(135deg, #EDF1FF, #F3EEFF); border: 1px solid rgba(61,90,241,.14); }
.ff-agent-ask { justify-self: end; max-width: 85%; padding: 13px 18px; border-radius: 18px 18px 5px 18px; background: #3D5AF1; color: #fff; font-size: 16px; line-height: 1.45; }
.ff-agent-answer { padding: 20px; border-radius: 18px 18px 18px 5px; background: #fff; box-shadow: 0 18px 38px -30px rgba(36,58,150,.7); }
.ff-agent-name { margin-bottom: 12px; font-size: 14px; font-weight: 800; color: #0F1B3D; }
.ff-agent-row { display: flex; align-items: center; gap: 10px; padding: 9px 0; font-size: 15.5px; color: #3F4A63; }
.ff-agent-row svg { flex-shrink: 0; color: #15803D; }
.ff-agent-sign { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 13px 16px; border-radius: 12px; background: rgba(61,90,241,.08); font-size: 15.5px; font-weight: 700; color: #3D5AF1; }
.ff-agent-sign svg { flex-shrink: 0; }
@media (max-width: 960px) { .ff-agent { grid-template-columns: 1fr; gap: 32px; padding: 64px 16px; } .ff-agent-chat { padding: 18px; } .ff-agent-url { max-width: none; } }
@media (max-width: 560px) { .ff-agent-url { padding-left: 12px; gap: 6px; } .ff-agent-url code { font-size: 12px; } .ff-agent-url button { padding: 10px 12px; } }
`;

const POINTS = [
  "Works with Claude and other assistants that support MCP",
  "Price estimates and transfer tracking are free",
  "A prepared transaction costs 0.01 USDC, paid from the agent's wallet. No answer, no charge",
];

export function AgentSection() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(MCP_URL); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { /* the address is on screen to copy by hand */ }
  };
  return (
    <section className="ff-sec">
      <style>{CSS}</style>
      <div className="ff-agent">
        <div>
          <span className="ff-sec-kicker">For AI agents</span>
          <h2 className="flowfi-display">Use FlowFi from your AI assistant</h2>
          <p className="ff-agent-lead">Ask for a price on Arc, or have it prepare a swap, a transfer or a vault deposit. Only your own wallet can sign it.</p>
          <ul className="ff-agent-list">
            {POINTS.map((p) => <li key={p}><Check size={18} />{p}</li>)}
          </ul>
          <div className="ff-agent-url">
            <code>{MCP_URL}</code>
            <button type="button" onClick={() => void copy()} aria-label="Copy the MCP server address">{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? "Copied" : "Copy"}</button>
          </div>
          <a className="ff-agent-docs" href={docsLink("/developers/mcp")} target="_blank" rel="noopener noreferrer">How to connect<ArrowUpRight size={16} /></a>
        </div>
        <div className="ff-agent-chat" role="img" aria-label="Example: you ask for a swap, FlowFi checks it and prepares it, and you sign it in your own wallet">
          <div className="ff-agent-ask">Swap 100 USDC to EURC on Arc.</div>
          <div className="ff-agent-answer">
            <div className="ff-agent-name">FlowFi</div>
            <div className="ff-agent-row"><Check size={18} />Compared the available routes</div>
            <div className="ff-agent-row"><Check size={18} />Tested the swap onchain</div>
            <div className="ff-agent-row"><Check size={18} />Set the minimum you receive</div>
            <div className="ff-agent-sign"><PenLine size={18} />Ready to sign in your wallet</div>
          </div>
        </div>
      </div>
    </section>
  );
}
