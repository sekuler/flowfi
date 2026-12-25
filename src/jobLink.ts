// Links that open FlowFi with something filled in, made by an AI assistant for its user (agent-mcp/link.mjs and
// agent.flowfi.finance/skill.md) or by anybody:
//   flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC
//   flowfi.finance/?do=bridge&amount=50&token=USDC&from=base&to=arc
//   flowfi.finance/?do=deposit&amount=20&place=galaxy        (from=base or from=gateway: straight from there)
//   flowfi.finance/?do=withdraw&amount=all&place=galaxy
// It ends in the same card as a sentence typed into the Copilot, with the same checks: the amounts are shown first and
// nothing is sent without the user's wallet. Anybody can make such a link, so only words from the lists below count, a link
// can't name another person's wallet, and the card says that it came from a link.
import { CHAT_TOKENS, type Amount, type ChatToken } from "./copilotCommand";
import { JOB_PARAMS, seeJobLink } from "./jobLinkStore";
import { netOf, NETS, settle, vaultOf, type Draft, type Read, type VaultKey } from "./copilotMoves";

const PLACES: Record<string, VaultKey | "gateway"> = {
  galaxy: "galaxy", keyrock: "keyrock", bitwise: "bitwise", aave: "aave-usdc", steakhouse: "steakhouse-eurc", gauntlet: "gauntlet-eurc", gateway: "gateway",
  "galaxy-usdc": "galaxy", "keyrock-usdc": "keyrock", "aave-usdc": "aave-usdc", // as the Agent API calls them
};
const AWAY: Record<string, string> = { solana: "Solana", sui: "Sui", bitcoin: "Bitcoin" };
const COINS = [...new Set([...CHAT_TOKENS, ...NETS.flatMap((n) => n.coins.map((c) => c.symbol))])];

export interface JobLink { /** The link in words, made from what was read, never copied from it. */ says: string; read: NonNullable<Read> }

const amountOf = (v: string): Amount | null => v === "all" ? { part: 1 } : v === "half" ? { part: 0.5 } : /^\d{1,12}(\.\d{1,18})?$/.test(v) && /[1-9]/.test(v) ? { exact: v } : null;

/** null: not such a link. "invalid": it is one, but something in it isn't known. */
export function readJob(q: URLSearchParams): JobLink | "invalid" | null {
  if (!q.has("do")) return null;
  const v = Object.fromEntries(JOB_PARAMS.map((n) => [n, (q.get(n) ?? "").trim()])) as Record<(typeof JOB_PARAMS)[number], string>;
  const low = (s: string) => s.toLowerCase(), known = (s: string) => NETS.some((n) => n.key === s);
  const act = low(v.do), from = low(v.from), to = low(v.to);
  if (!["swap", "bridge", "deposit", "withdraw"].includes(act)) return "invalid";
  const coin = (s: string) => COINS.find((c) => low(c) === low(s));
  const token = coin(v.token), buy = coin(v.buy), place = Object.hasOwn(PLACES, low(v.place)) ? PLACES[low(v.place)] : undefined;
  const amount = v.amount ? amountOf(low(v.amount)) : undefined;
  if ((v.token && !token) || (v.buy && !buy) || (v.place && !place) || amount === null) return "invalid";
  for (const k of [from, to]) if (k && !known(k) && !Object.hasOwn(AWAY, k) && !(k === "gateway" && act === "deposit" && k === from)) return "invalid";

  const much = !amount ? "" : "part" in amount ? (amount.part === 1 ? "all " : "half of the ") : "exact" in amount ? `${amount.exact} ` : "";
  const on = (k: string) => (k === "gateway" ? "Gateway" : AWAY[k] ?? netOf(k).name), away = [from, to].find((k) => Object.hasOwn(AWAY, k));
  const elsewhere = (says: string): JobLink => ({ says, read: { page: "mainnetbridge", prefill: null, tell: `${AWAY[away!]} needs a ${AWAY[away!]} wallet or address of its own, so that is done on the Bridge page.` } });
  const done = (says: string, d: Draft): JobLink => { const read = settle(d); return { says, read: read! }; };

  if (act === "swap" || act === "bridge") {
    if (place) return "invalid";
    const start = from || (act === "swap" ? "arc" : ""), end = to || (act === "swap" && !from ? "arc" : ""), as = act === "swap" ? buy : token;
    const says = `${act === "swap" ? "Swap" : "Move"} ${much}${token ?? "a coin"}${start && start !== end ? ` from ${on(start)}` : ""}${act === "swap" && buy ? ` to ${buy}` : ""}${end && start !== end ? ` ${act === "swap" && buy ? "on" : "to"} ${on(end)}` : end && end !== "arc" ? ` on ${on(end)}` : ""}`;
    if (away) return elsewhere(says);
    const own = (c?: string): c is ChatToken => CHAT_TOKENS.includes(c as ChatToken);
    if (start === "arc" && end === "arc" && own(token) && own(as) && token !== as && amount) return { says, read: { swap: { from: token, to: as, amount } } };
    return done(says, { do: "bridge", token, ...(act === "swap" ? { as } : {}), from: start || undefined, to: end || undefined, amount });
  }
  if (buy) return "invalid";
  const into = act === "deposit", vault = place && place !== "gateway" ? place : undefined, what = token ?? (vault ? vaultOf(vault).asset : undefined);
  const says = `${into ? "Deposit" : "Withdraw"} ${much}${what ?? "a coin"}${into && from && from !== "arc" ? ` from ${on(from)}` : ""}${place ? ` ${into ? "into" : "from"} ${vault ? vaultOf(vault).name : "Gateway"}` : ""}${!into && to ? ` to ${on(to)}` : ""}`;
  if (away) return elsewhere(says);
  if (vault && !into && ((from && from !== "arc") || (to && to !== "arc"))) return "invalid";
  if (into && to && to !== "arc") return "invalid";
  const base = { place: vault ? ("earn" as const) : place ? ("gateway" as const) : undefined, vault, token: what, amount };
  return done(says, into ? { do: "in", ...base, from: from || (vault ? "arc" : undefined) } : vault ? { do: "out", ...base } : { do: "out", ...base, to: to || undefined, balance: from || undefined });
}

/** The link this visit was opened with (kept by jobLinkStore.ts), read. */
export function linkedJob(): JobLink | null {
  const kept = seeJobLink(), job = kept && readJob(kept);
  return job === "invalid" ? null : job;
}
