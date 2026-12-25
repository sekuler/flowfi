import type { Reply } from "./copilotChat";

// The AI behind the Copilot's questions. What a visitor reads when it doesn't answer is written here: never the server's own
// words, which can name a setting or a service.

const SILENT = "I can't answer questions right now.";
/** Its message can be shown as it is. */
export class AiSilent extends Error {}

export async function askAi(task: string, text: string, context?: object): Promise<string> {
  const r = await fetch("/api/claude", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, text, ...(context ? { context } : {}) }) }).catch(() => null);
  const d = await r?.json().catch(() => null) as { content?: { text?: string }[]; error?: unknown } | null;
  const said = d?.content?.[0]?.text;
  if (r?.ok && said) return said;
  // 429 is about how much was asked, in words meant for the visitor (api/claude.js).
  throw new AiSilent(r?.status === 429 && typeof d?.error === "string" ? d.error : SILENT);
}

const EXAMPLES: [RegExp, string[]][] = [
  [/g[ea]te?a?way/, ["Withdraw 1 USDC from Gateway", "Deposit 5 USDC from Base to Gateway"]],
  [/galaxy|keyrock|bitwise|aave|steakhouse|gauntlet|vault|kasa|earn/, ["Deposit 5 USDC into Galaxy", "Withdraw all from Galaxy"]],
  [/send|pay|g[oö]nder|yolla|\.eth|0x/, ["Send 5 USDC", "Bring 5 USDC from Base to Arc"]],
];
const ALWAYS = ["Bring 5 USDC from Base to Arc", "Swap 5 USDC to EURC"];
const ASKS = /\?|(^|\s)(what|which|who|why|when|where|how|is|are|can|should|does|do|will|ne|neden|niye|nas[ıi]l|hangi|kim|ka[cç]|m[ıiuü](y[ıiuü]m)?)(\s|$)/;
/** After a sentence nobody could read: what does work, close to what was typed. Tapping one only opens a card or a question. */
export function lost(text: string, e?: unknown): Reply {
  const t = text.toLowerCase(), near = EXAMPLES.find(([re]) => re.test(t))?.[1];
  // An order that wasn't understood. A question ("is Galaxy safe?") is never answered with a deposit.
  if (!ASKS.test(t) && (near || /\d/.test(t))) return { content: "I didn't get that one. Write it like this:", tries: near ?? ALWAYS };
  return { content: `${e instanceof AiSilent ? e.message : SILENT} These always work:`, tries: ALWAYS };
}
