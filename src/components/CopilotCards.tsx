import { lazy, Suspense } from "react";
import type { EIP1193Provider } from "viem";
import type { Reply } from "../copilotChat";
import type { Read } from "../copilotMoves";
import type { CopilotPrefill } from "../copilotPrefill";
import CopilotSwap, { COPILOT_CARD_CSS } from "./CopilotSwap";
import type { CopilotTab } from "./CopilotMove";
import { T } from "./mainnetTheme";

// One answer of the Copilot that is more than text, the same in both of its windows.

const CopilotMove = lazy(() => import("./CopilotMove"));
const CopilotAsk = lazy(() => import("./CopilotAsk"));
export type { CopilotTab };

export function CopilotCard({ reply: r, address, provider, live, onOpen, onNext }: {
  reply: Partial<Reply>; address: string; provider?: EIP1193Provider;
  /** Only the newest card can start something. */
  live: boolean;
  onOpen: (tab: CopilotTab, prefill: CopilotPrefill | null) => void;
  /** `said`: what the user tapped, null when it goes on by itself. */
  onNext: (r: Read, said: string | null) => void;
}) {
  const c = r.card;
  if (!c) return null;
  if ("swap" in c) return <CopilotSwap cmd={c.swap} address={address} provider={provider} live={live} onOpen={(p) => onOpen("mainnetswap", p)} onBridge={() => onOpen("mainnetbridge", null)} />;
  return (
    <Suspense fallback={<div className="ffc-card"><div className="ffc-busy"><i className="ffc-spin" /><span>One moment...</span></div></div>}>
      {"move" in c ? <CopilotMove move={c.move} address={address} provider={provider} live={live} onOpen={onOpen} onNext={onNext} /> : <CopilotAsk need={c.ask} draft={c.draft} address={address} live={live} onNext={onNext} />}
    </Suspense>
  );
}

const PAGE = { mainnetbridge: "Open Bridge", gatewaymainnet: "Open Gateway" };
/** The buttons under a text answer: sentences that do work, or the page where it is done. */
export function CopilotNext({ reply: r, onSay, onOpen }: { reply: Partial<Reply>; onSay: (text: string) => void; onOpen: (tab: CopilotTab, prefill: CopilotPrefill | null) => void }) {
  if (!r.tries?.length && !r.page) return null;
  return (
    <div className="ffc-chips ffc-next">
      {r.tries?.map((t) => <button key={t} type="button" onClick={() => onSay(t)}>{t}</button>)}
      {r.page && <button type="button" onClick={() => onOpen(r.page!.tab, r.page!.prefill)}>{PAGE[r.page.tab]}</button>}
    </div>
  );
}

export const COPILOT_CSS = `${COPILOT_CARD_CSS}
.ffc-coin { position: relative; display: block; flex: none; }
.ffc-coin i { position: absolute; right: -4px; bottom: -4px; border-radius: 50%; border: 2px solid #FFFFFF; background: #FFFFFF; }
.ffc-chips button { display: inline-flex; align-items: center; gap: 8px; }
.ffc-next { margin-top: 10px; }
.ffc-list { display: flex; flex-direction: column; gap: 8px; }
.ffc-pick { display: flex; align-items: center; gap: 11px; min-height: 50px; padding: 8px 14px; border-radius: 14px; border: 1px solid #DDE4FF; background: #F8F9FF; color: ${T.ink}; font: inherit; font-size: 14.5px; text-align: left; cursor: pointer; }
.ffc-pick:hover { background: #E7ECFF; border-color: #C9D3FB; }
.ffc-pick b { font-weight: 650; }
.ffc-pick > span { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; font-size: 13px; color: ${T.muted}; font-variant-numeric: tabular-nums; }
.ffc-pick em { font-style: normal; font-weight: 700; color: ${T.blueDeep}; }
.ffc-to { margin: 0; padding: 9px 12px; border-radius: 12px; background: #F4F6FF; color: ${T.ink}; font: 600 13px/1.5 "Geist Mono", ui-monospace, monospace; overflow-wrap: anywhere; }
.ffc-more { align-self: center; min-height: 32px; padding: 2px 8px; border: 0; background: none; color: ${T.blue}; font: inherit; font-size: 13.5px; font-weight: 650; cursor: pointer; }
.ffc-badge { display: flex; justify-content: center; padding: 4px 0 0; }
.ffc-card p.ffc-foot { margin: 0; }
`;
