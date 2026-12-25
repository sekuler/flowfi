// Reads a swap out of what the user typed ("swap 100 USDC to EURC", "100 USDC'yi EURC yap", "half my usdc into cirbtc"),
// in English and Turkish, without asking the AI: it answers at once, costs nothing, and can't invent a number.
// It only reads. Nothing is sent from here: the result fills a card (components/CopilotSwap.tsx) that shows both amounts,
// and the user presses the button and signs in their own wallet. Because one press is all it takes from there, a sentence
// that could mean something else is never guessed at: it is asked about, or left to the AI and the normal screens.

export const CHAT_TOKENS = ["USDC", "EURC", "cirBTC", "USYC"] as const;
export type ChatToken = (typeof CHAT_TOKENS)[number];

/** exact: as typed. part: of the balance, 1 is all of it. either: "1.000" is a thousand in Turkey and one in the US. */
export type Amount = { exact: string } | { part: number } | { either: [string, string] };
export interface SwapCommand { from: ChatToken; to: ChatToken; amount: Amount }
/** `amount` missing: the sentence was clear except for how much. "buy": it named what should arrive, not what is sold. */
export type Read = { swap: SwapCommand } | { ask: "amount" | "buy"; from: ChatToken; to: ChatToken } | null;

const NAMES: [string, ChatToken][] = [
  ["usdc", "USDC"], ["eurc", "EURC"], ["cirbtc", "cirBTC"], ["usyc", "USYC"],
  ["bitcoin", "cirBTC"], ["btc", "cirBTC"], ["dollars", "USDC"], ["dollar", "USDC"], ["dolar", "USDC"], ["usd", "USDC"],
  ["euros", "EURC"], ["euro", "EURC"], ["avro", "EURC"], ["eur", "EURC"], ["$", "USDC"], ["€", "EURC"],
];

const WORDS = NAMES.map(([n]) => n).filter((n) => /[a-z]/.test(n));

// Lower case without Turkish letters, so "Çevir" and "cevir" are the same. Every replacement keeps one character, so positions stay right.
const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", "’": "'", "‘": "'", "`": "'", "\u00a0": " ", "\n": " ", "\t": " " };
export const fold = (s: string) => [...s.normalize("NFC").replace(/İ/g, "i").toLowerCase().normalize("NFC")].map((c) => FOLD[c] ?? c).join("");

/** Many write a Turkish ending apart from the name: "Gateway den", "usdc yi", "Arc a". It is put back, so both read the same. */
export function glue(t: string, names: readonly string[]): string {
  return t.replace(new RegExp(`(?<=[ -])(${[...names].sort((a, b) => b.length - a.length).join("|")})(?:' | '| )(?=(?:n?[dt][ae]n|[dt][ae](?:ki\\w*)?|y?[ae]|y[iu]|n[iu]n) )`, "g"), "$1'");
}

// Left to the AI or the other screens: advice, orders for later, other chains, other people, "don't".
const NOT_A_SWAP_NOW = new RegExp(`(^|[^a-z])(${[
  "don'?t", "do not", "never", "not", "cancel", "stop", "undo", "iptal", "yapma", "cevirme", "satma", "alma", "vazgec\\w*", "degil", "sakin",
  "should", "shall", "safe", "worth", "why", "how to", "how do", "how can", "how does", "explain", "what is", "what's", "mantikli\\w*", "neden", "niye", "nasil", "nedir", "guvenli\\w*", "yapmali\\w*", "cevirmeli\\w*", "sence", "onerir\\w*",
  "when", "if", "once", "after", "before", "until", "unless", "tomorrow", "later", "every", "each", "daily", "weekly", "monthly", "limit", "order", "yarin", "sonra", "once", "gunluk", "haftalik", "aylik", "\\w*(?:irse|ursa|ince|unca)", "olunca", "zaman",
  "eth", "(?:ethereum|base|arb|optimism|polygon|avalanche|avax|solana|sui|robinhood|unichain|linea|codex|sonic|world|monad|sei|xdc|hyper|ink|plume|morph|bnb|bsc|tron)\\w*", "bridge", "kopru\\w*", "chain", "network", "agi", "aginda\\w*", "agindan",
  "send", "pay", "gonder\\w*", "yolla\\w*", "wallet", "address", "adres\\w*", "vault", "kasa\\w*", "earn", "deposit", "withdraw", "borrow", "lend", "yatir\\w*", "cek", "(?:gateway|getaway|getway|gatway|geteway)\\w*",
  "slippage", "kayma\\w*", "then", "ardindan",
].join("|")})(?=$|[^a-z])|0x[0-9a-f]{6,}|\\.eth\\b`);
// Other coins. A sentence that names one isn't a swap this card can do.
const OTHER_COIN = /(^|[^a-z])(usdt|tether|dai|weth|wbtc|sol|bnb|argus|astock|tolly|arcflow|nvda|usdg|tl|try|lira\w*|gbp|pound\w*|yen|eurs|eurt|usde|pyusd)(?=$|[^a-z])/;

const VERB = /(^|[^a-z])(swap|convert|exchange|change|turn|trade|sell|buy|get|switch|flip|make|cevir\w*|donustur\w*|degistir\w*|takas\w*|bozdur\w*|boz|yap\w*|sat|satar\w*|al|alir\w*|alayim|alalim|olsun|kac|ne kadar|how much|how many)(?=$|[^a-z])/;
const BUY = /(^|[^a-z])(buy|get)(?=$|[^a-z])/;

const ALL = /(^|[^a-z])(all|everything|entire|whole|max|full|hepsi\w*|tum\w*|butun\w*|tamami\w*|komple)(?=$|[^a-z])/;
const HALF = /(^|[^a-z])(half|yari(?:si\w*)?)(?=$|[^a-z])/;
// "Half a cirBTC" and "yarım cirBTC" are 0.5 of one, not half of what is in the wallet.
const HALF_OF_ONE = /(^|[^a-z])(half an?|yarim)(?=$|[^a-z])/;

export type Role = "sell" | "get";
interface Mention { token: ChatToken; at: number; end: number; suffix: string }

// What a Turkish ending says about the token it is on. null: not an ending, so this isn't the token's name.
export function roleOf(suffix: string): Role | "none" | null {
  if (suffix === "") return "none";
  if (/^y?[ae]$/.test(suffix)) return "get"; //                     EURC'ye
  if (/^(y?[iu]|n?[iu]n|m[iu]n?|im[iu]n?|l[ae]r(im|in)?[iu]?n?)$/.test(suffix)) return "sell"; // USDC'yi, USDC'nin, USDC'mi, dolarımı
  if (/^(i?m|in|l[ae]r(im|in)?)?[dt][ae]n$/.test(suffix)) return "sell"; // USDC'den
  if (/^l[iu]k$/.test(suffix)) return "sell"; //                    100 dolarlık
  if (/^yl[ae]$|^l[ae]$/.test(suffix)) return "sell"; //            USDC'yle
  return null;
}

function mentions(t: string): Mention[] | null {
  const out: Mention[] = [];
  for (let i = 0; i < t.length; i++) {
    const before = t[i - 1] ?? " ";
    const hit = NAMES.find(([n]) => t.startsWith(n, i) && (/[$€]/.test(n) || !/[a-z]/.test(before)));
    if (!hit) continue;
    let end = i + hit[0].length;
    const rest = /[$€]/.test(hit[0]) ? "" : (/^'?[a-z]+/.exec(t.slice(end))?.[0] ?? "");
    const suffix = rest.replace(/^'/, "");
    if (roleOf(suffix) === null) { if (hit[0].length < 4) continue; return null; } // "usdt" isn't "usd" with an ending
    end += rest.length;
    out.push({ token: hit[1], at: i, end, suffix });
    i = end - 1;
  }
  return out;
}

const plain = (int: string, dec = "") => { const n = int.replace(/^0+(?=\d)/, "") || "0", d = dec.replace(/0+$/, ""); return d ? `${n}.${d}` : n; };
/** "1.234,5" and "1,234.5" are the same number. "1.000" alone can be a thousand or one, so both are given back. */
export function readNumber(raw: string): Amount | null {
  const s = raw.replace(/(\d) (?=\d{3}(\D|$))/g, "$1");
  if (/^\d+$/.test(s)) return { exact: plain(s) };
  if (!/^\d+([.,]\d+)+$/.test(s)) return /^[.,]\d+$/.test(s) ? { exact: plain("0", s.slice(1)) } : null;
  const seps = s.replace(/\d/g, ""), last = seps[seps.length - 1], groups = s.split(/[.,]/);
  const thousands = (g: string[]) => g[0].length <= 3 && g[0] !== "0" && g.slice(1).every((x) => x.length === 3);
  if (seps.length === 1) {
    const [a, b] = groups;
    return b.length === 3 && thousands(groups) ? { either: [plain(a + b), plain(a, b)] } : { exact: plain(a, b) };
  }
  if (new Set(seps).size === 1) return thousands(groups) ? { exact: plain(groups.join("")) } : null; // 1.000.000
  if (seps.slice(0, -1).includes(last) || new Set(seps.slice(0, -1)).size !== 1) return null;
  const int = groups.slice(0, -1);
  return thousands(int) ? { exact: plain(int.join(""), groups[groups.length - 1]) } : null;
}
const thousandfold = (v: string) => { const [i, d = ""] = v.split("."); return plain(i + d.padEnd(3, "0").slice(0, 3), d.slice(3)); };

export interface Found { amount: Amount; at: number; end: number }
/** Every amount in a folded sentence, in no particular order. null: something that looks like one but can't be read. */
export function amounts(t: string): Found[] | null {
  const out: Found[] = [];
  const percent = /(?:%|yuzde )\s?(\d{1,3}(?:[.,]\d+)?)|(\d{1,3}(?:[.,]\d+)?)\s?(?:%|percent)/g;
  let rest = t;
  for (const m of t.matchAll(percent)) {
    const p = Number((m[1] ?? m[2]).replace(",", "."));
    if (!(p > 0 && p <= 100)) return null;
    out.push({ amount: { part: p / 100 }, at: m.index, end: m.index + m[0].length });
    rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
  }
  for (const m of rest.matchAll(/(?<![a-z\d])(\d{1,3}(?: \d{3})+(?:[.,]\d+)?(?!\d)|\d[\d.,]*\d|\d|[.,]\d+)(?:\s?(k|bin)(?![a-z]))?/g)) {
    const n = readNumber(m[1]);
    if (!n || "part" in n) return null;
    const amount: Amount = !m[2] ? n : { exact: thousandfold("exact" in n ? n.exact : n.either[1]) }; // "1.500 bin" would be odd: read as 1.5 thousand
    if ("exact" in amount && !/[1-9]/.test(amount.exact)) return null;
    out.push({ amount, at: m.index, end: m.index + m[0].length });
  }
  const one = HALF_OF_ONE.exec(t);
  if (one) out.push({ amount: { exact: "0.5" }, at: one.index + one[1].length, end: one.index + one[0].length });
  for (const [re, part] of [[ALL, 1], ...(one ? [] : [[HALF, 0.5] as const])] as const) {
    const m = re.exec(t);
    if (m) out.push({ amount: { part }, at: m.index + m[1].length, end: m.index + m[0].length });
  }
  return out;
}

export function readSwap(text: string, pending?: { from: ChatToken; to: ChatToken } | null): Read {
  if (text.length > 200) return null;
  const t = glue(` ${fold(text)} `.replace(/[!?;:"()]/g, " ").replace(/[.,](?=\s)/g, " "), WORDS);
  const found = amounts(t);
  if (!found) return null;

  // The answer to "How much USDC?": a number or "all", with at most the token's own name.
  if (pending && found.length === 1) {
    const m = mentions(t);
    if (m && m.every((x) => x.token === pending.from) && !NOT_A_SWAP_NOW.test(t) && !OTHER_COIN.test(t) && t.trim().split(/\s+/).length <= 4) return { swap: { ...pending, amount: found[0].amount } };
  }
  if (NOT_A_SWAP_NOW.test(t) || OTHER_COIN.test(t)) return null;

  const named = mentions(t);
  if (!named || named.length !== 2 || named[0].token === named[1].token || found.length > 1) return null;
  const [a, b] = named, arrow = /^\s*(->|→|=>|>|to|into|in|for|=)\s/.test(t.slice(a.end, b.at).replace(/^\s*'?/, " "));
  if (!VERB.test(t) && !arrow && !found.length) return null;

  // Which one is sold? Every hint has to agree.
  const hints = named.map((m) => {
    const has = new Set<Role>(), before = t.slice(0, m.at), after = t.slice(m.end);
    const counted = found.find((f) => !("part" in f.amount) && f.end <= m.at && /^\s*(my|of|of my|of the|adet|tane|the)?\s*$/.test(t.slice(f.end, m.at)));
    const lead = (counted ? t.slice(0, counted.at) : before).replace(/\b(my|the|of|some)\s*$/, "");
    const r = roleOf(m.suffix);
    if (r === "sell" || r === "get") has.add(r);
    if (/^\s*(ile|karsiligi|karsiliginda)\b/.test(after)) has.add("sell");
    if (/(^|\s)(with|using|from|sell|spend)\s*$/.test(lead)) has.add("sell");
    if (/(^|\s)(into|->|→|=>|>)\s*$/.test(lead) || /(^|\s)to\s*$/.test(lead)) has.add("get");
    if (/(^|\s)for\s*$/.test(lead)) has.add(BUY.test(before) || /(^|\s)(kac|how much|how many)\s/.test(before) ? "sell" : "get");
    if (/(^|\s)(buy|get)\s*(some)?\s*$/.test(lead)) has.add("get");
    if (r === "none" && /^\s*(yap|al|olsun|cevir|alayim|alalim|alir)/.test(after)) has.add("get");
    if (/(^|\s)(kac|ne kadar|how much|how many)\s*$/.test(lead)) has.add("get");
    return { m, has, counted: !!counted };
  });
  const sells = hints.filter((h) => h.has.has("sell")), gets = hints.filter((h) => h.has.has("get"));
  if (hints.some((h) => h.has.size > 1) || sells.length > 1 || gets.length > 1) return null;
  let sold: Mention | null = sells[0]?.m ?? (gets[0] ? (gets[0].m === a ? b : a) : null);
  if (!sold && hints[0].counted && !hints[1].counted) sold = a; // "100 usdc eurc"
  if (!sold) return null;
  const got = sold === a ? b : a, from = sold.token, to = got.token;
  if (hints.find((h) => h.m === got)?.counted) return { ask: "buy", from, to }; // "buy 100 EURC with USDC"
  return found.length ? { swap: { from, to, amount: found[0].amount } } : { ask: "amount", from, to };
}

/**
 * The AI's reading of a sentence this file couldn't read (any other language). It is only used for the card when the
 * number and both tokens are really in what the user typed, so the AI can't put anything there by itself.
 */
export function fromAi(text: string, ai: { action?: string; amount?: string | null; fromToken?: string | null; toToken?: string | null }): SwapCommand | null {
  if (ai.action !== "swap") return null;
  const t = ` ${fold(text)} `, find = (s?: string | null) => CHAT_TOKENS.find((c) => c.toLowerCase() === (s ?? "").toLowerCase());
  const from = find(ai.fromToken), to = find(ai.toToken);
  if (!from || !to || from === to || NOT_A_SWAP_NOW.test(t) || OTHER_COIN.test(t)) return null;
  const typed = (c: ChatToken) => NAMES.some(([n, k]) => k === c && t.includes(n));
  const found = amounts(t.replace(/[!?;:"()]/g, " ").replace(/[.,](?=\s)/g, " "));
  if (!typed(from) || !typed(to) || found?.length !== 1) return null;
  const amount = found[0].amount;
  if ("part" in amount) return null;
  const said = readNumber(String(ai.amount ?? ""));
  const same = said && "exact" in said && ("exact" in amount ? amount.exact === said.exact : amount.either.includes(said.exact));
  const alsoOk = said && "either" in said && "either" in amount && said.either[0] === amount.either[0];
  return same || alsoOk ? { from, to, amount } : null;
}

/** What the Copilot asks when a swap was clear except for the amount. */
export const askFor = (r: { ask: "amount" | "buy"; from: ChatToken; to: ChatToken }) =>
  r.ask === "buy" ? `I swap an exact amount of what you sell. How much ${r.from} do you want to spend on ${r.to}?` : `How much ${r.from} do you want to swap to ${r.to}?`;
