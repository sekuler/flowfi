import { askFor, readSwap, type ChatToken, type SwapCommand } from "./copilotCommand";
import { readAnswer, readMove, type Draft, type Move, type Need, type Read } from "./copilotMoves";
import type { CopilotPrefill } from "./copilotPrefill";

// What the Copilot says back to a sentence it can act on, for both of its windows (the card on Home and the one in the
// corner of the other pages). null: it isn't such a sentence, so the AI answers it.

export type Card = { swap: SwapCommand } | { move: Move } | { ask: Need; draft: Draft };
export interface Reply {
  content: string;
  card?: Card;
  /** Sentences that do work, one tap each. */
  tries?: string[];
  /** Done on its own page. */
  page?: { tab: "mainnetbridge" | "gatewaymainnet"; prefill: CopilotPrefill | null };
  /** It asked how much of this swap. */
  pending?: { from: ChatToken; to: ChatToken };
}

export function replyTo(r: NonNullable<Read>): Reply {
  if ("ask" in r) return { content: "", card: r };
  if ("page" in r) return { content: r.tell, page: { tab: r.page, prefill: r.prefill } };
  if ("tell" in r) return { content: r.tell, tries: r.tries };
  return { content: "", card: r };
}

/** `last`: what the Copilot said last. When that was a question, a short answer to it is enough. */
export function act(text: string, last?: Reply): Reply | null {
  const open = last?.card && "ask" in last.card ? last.card : null;
  if ((open || last?.pending) && /^\s*(cancel|never ?mind|no|iptal|vazge[cç]\w*|bo[sş]ver|hay[ıi]r)\s*[.!]?\s*$/i.test(text)) return { content: "OK, nothing was sent." };
  const answer = open && readAnswer(text, open.ask, open.draft);
  if (answer) return replyTo(answer);
  const move = readMove(text);
  if (move) return replyTo(move);
  const swap = readSwap(text, last?.pending);
  if (!swap) return null;
  return "swap" in swap ? { content: "", card: swap } : { content: askFor(swap), pending: { from: swap.from, to: swap.to } };
}

/** The newest card or question: the only one that can still be used. */
export const newestCard = (messages: Partial<Reply>[]) => messages.reduce((n, m, i) => (m.card ? i : n), -1);
