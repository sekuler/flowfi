import { isAddress } from "viem";
import { amounts, fold, glue, roleOf, type Amount, type SwapCommand } from "./copilotCommand";
import type { CopilotPrefill } from "./copilotPrefill";
import { allNetworks, type Coin } from "./components/flowmap/mapModel";
import { chainsFor, CHAINS as GATEWAY_CHAINS, type GToken } from "./components/gatewayChains";
import { VAULTS } from "./components/morpho";
import { TOKENS } from "./components/swapTokens";

// Reads everything but a swap on Arc out of what the user typed: "Base'den Arc'a 50 USDC getir", "swap 0.01 ETH on Base to
// USDC on Arc", "Galaxy'ye 50 USDC yatır", "withdraw 20 USDC from Gateway to Base". English and Turkish, without the AI.
//
// It knows a fixed list of words. One word it doesn't know and it reads nothing at all: "don't bridge", "if ETH falls",
// "bring 50 USDT" all end there, so nothing has to be guessed. To someone else it sends only to a wallet name (ali.eth, see
// walletName.ts) or an address the user typed. "Send 20 USDC to Ali" gets a question. What is missing is asked, one at a time.
// Like copilotCommand.ts it only reads: the result fills a card with both amounts, and the user signs in the wallet.

// ---------- what can be named ----------

export interface Net { key: string; name: string; chainId: number; icon: string | null; coins: Coin[]; gasCoin: string }
export const ARC: Net = {
  key: "arc", name: "Arc", chainId: 5042, icon: "/logos/arc.jpg", gasCoin: "USDC",
  coins: (["USDC", "EURC", "cirBTC"] as const).map((s) => ({ symbol: s, address: TOKENS.find((t) => t.symbol === s)!.address, about: "", logo: null })),
};
/** The networks and coins of the map on Home (mapModel.ts): only addresses FlowFi has written down, never a name looked up somewhere. */
export const NETS: Net[] = [ARC, ...allNetworks([]).map((p) => ({ key: p.key, name: p.name, chainId: p.chainId, icon: p.icon, coins: p.coins, gasCoin: p.gasCoin ?? "ETH" }))];
export const netOf = (key: string) => NETS.find((n) => n.key === key)!;
export const coinOn = (key: string, symbol: string) => netOf(key).coins.find((c) => c.symbol === symbol);
/** The networks of the Send screen (SendOnArc.tsx). */
export const SEND_ON = ["arc", "ethereum", "base", "arbitrum", "avalanche", "worldchain", "ink"];
/** A coin a wallet can hold there: the ones above, on Arc every token FlowFi swaps, and Circle's own where Gateway has them. */
export const coinIn = (key: string, symbol: string): { address: string | null } | undefined => {
  const circle = GATEWAY_CHAINS.find((c) => c.key === key)?.tokens[symbol as GToken];
  return coinOn(key, symbol) ?? (key === "arc" ? TOKENS.find((t) => t.symbol === symbol) : undefined) ?? (circle ? { address: circle } : undefined);
};
export type VaultKey = (typeof VAULTS)[number]["key"];
export const vaultOf = (key: VaultKey) => VAULTS.find((v) => v.key === key)!;
/** Codex and XDC: Circle's own bridge takes USDC from there to Arc, and nothing else reaches them. */
const circleOnly = (key: string) => netOf(key).coins.length === 0;
/** Networks a vault on Arc takes USDC from directly (CrossChainEarnDeposit.tsx). Robinhood Chain has no USDC. */
const straightIn = (key: string) => key !== "robinhood";

export type Move =
  | { do: "bridge"; token: string; as: string; from: string; to: string; amount: Amount }
  | { do: "in"; place: "earn"; vault: VaultKey; /** A network, or the Gateway balance held on `balance`. */ from: string; balance?: string; amount: Amount }
  | { do: "in"; place: "gateway"; token: GToken; from: string; amount: Amount }
  | { do: "out"; place: "earn"; vault: VaultKey; amount: Amount }
  | { do: "out"; place: "gateway"; token: GToken; to: string; /** No network was named: it arrives on the one it leaves from. */ here?: boolean; balance: string; amount: Amount }
  /** To someone else, who gets it on the network `on`. `who`: ali.eth or an address. `balance`: it leaves the Gateway balance held there, not the wallet. */
  | { do: "send"; token: string; on: string; who: string; balance?: string; here?: boolean; amount: Amount };

export type Need = "token" | "as" | "from" | "to" | "place" | "vault" | "amount" | "balance" | "who";
/** What is known so far. */
export interface Draft { do: "bridge" | "in" | "out" | "send"; who?: string; /** A name that is neither a wallet name nor an address. */ stranger?: string; /** What was wrong with the address. */ oops?: string; via?: "gateway"; place?: "earn" | "gateway"; token?: string; as?: string; from?: string; to?: string; vault?: VaultKey; balance?: string; amount?: Amount; /** It named what should arrive, not what is spent. */ buy?: boolean }
export type Read =
  | { move: Move }
  | { swap: SwapCommand }
  | { ask: Need; draft: Draft }
  /** Clear, but it can't be done like that. `tries`: sentences that can, one tap each. */
  | { tell: string; tries?: string[] }
  /** Clear, and done on its own page, because it needs something the chat doesn't have. */
  | { page: "mainnetbridge" | "gatewaymainnet"; tell: string; prefill: CopilotPrefill | null }
  | null;

// ---------- words ----------

type Role2 = "from" | "to" | "at" | "";
type Place = { k: "net"; key: string } | { k: "away"; name: string } | { k: "vault"; key: VaultKey } | { k: "gw" } | { k: "earn" } | { k: "wallet" };
type Who = { k: "who"; who?: string; stranger?: string };
type Item = { role: Role2; /** From an English "on": it belongs to the word before it. */ back?: boolean } & (Place | Who
  | { k: "tok"; sym: string; side?: "sell" | "get" }
  | { k: "num"; amount: Amount }
  | { k: "verb"; v: "move" | "send" | "bring" | "swap" | "in" | "out" | "take" | "buy" }
  | { k: "prep"; p: string }
  | { k: "sep" } | { k: "and" } | { k: "as" } | { k: "fill" });

const NET_NAMES: [string, string][] = [
  ["arc", "arc"], ["ethereum", "ethereum"], ["base", "base"], ["arbitrum", "arbitrum"], ["arb", "arbitrum"], ["optimism", "optimism"], ["polygon", "polygon"], ["avalanche", "avalanche"],
  ["unichain", "unichain"], ["linea", "linea"], ["codex", "codex"], ["sonic", "sonic"], ["worldchain", "worldchain"], ["monad", "monad"], ["sei", "sei"], ["xdc", "xdc"], ["hyperevm", "hyperevm"],
  ["ink", "ink"], ["plume", "plume"], ["morph", "morph"], ["robinhood", "robinhood"],
];
// They need a wallet of their own, which the Bridge and Gateway pages connect.
const AWAY: [string, string][] = [["solana", "Solana"], ["bitcoin", "Bitcoin"], ["sui", "Sui"]];
const VAULT_NAMES: [string, VaultKey, string[]][] = [
  ["galaxy", "galaxy", ["usdc"]], ["keyrock", "keyrock", ["prime", "usdc"]], ["bitwise", "bitwise", ["premium", "rwa", "usdc"]], ["aave", "aave-usdc", ["usdc"]],
  ["steakhouse", "steakhouse-eurc", ["prime", "eurc"]], ["gauntlet", "gauntlet-eurc", ["eurc", "prime"]],
];
const TOKEN_NAMES: [string, string][] = [
  ["usdc", "USDC"], ["eurc", "EURC"], ["cirbtc", "cirBTC"], ["usdg", "USDG"], ["nvda", "NVDA"], ["nvidia", "NVDA"], ["btc", "cirBTC"], ["ether", "ETH"], ["eth", "ETH"], ["avax", "AVAX"], ["pol", "POL"], ["mon", "MON"], ["hype", "HYPE"], ["usyc", "USYC"],
  ["dollars", "USDC"], ["dollar", "USDC"], ["dolar", "USDC"], ["usd", "USDC"], ["euros", "EURC"], ["euro", "EURC"], ["avro", "EURC"], ["$", "USDC"], ["€", "EURC"],
];
export const COIN_NAMES = TOKEN_NAMES.map(([, s]) => s);

// The endings a Turkish verb can have and still be a request: çek, çekelim, çekeyim, çeker, çekmek, çekip, çekiyorum. A
// "don't" (çekme) isn't among them, so it stays an unknown word.
const T = "(?:y?[ea]lim|y?[ea]yim|[eaiu]r|r|m[ea]k|y?[iu]n|y?ip|y?up|y?[ei]c[ea]m|y?[au]c[ea]m|[iu]yorum|s[ea]n[ea])?";
const VERBS: [RegExp, Extract<Item, { k: "verb" }>["v"]][] = [
  [new RegExp(`^(bridge|move|kopru(yle|le|su)?|tasi${T}|gecir${T}|koprule${T})$`), "move"],
  [new RegExp(`^(send|transfer|pay|give|gonder${T}|yolla${T}|aktar${T}|ver${T}|ode(y?[ea]lim|y?[ea]yim|r|mek|yip)?)$`), "send"],
  [new RegExp(`^(bring|getir${T})$`), "bring"],
  [new RegExp(`^(swap|convert|exchange|trade|turn|change|sell|swapla${T}|cevir${T}|donustur${T}|degistir${T}|takas|bozdur${T}|yap${T}|sat${T})$`), "swap"],
  [new RegExp(`^(deposit|put|add|stake|supply|yatir${T}|koy${T}|ekle${T}|stakele${T}|yukle${T}|depozito?)$`), "in"],
  [new RegExp(`^(withdraw|remove|redeem|unstake|out|cek${T}|cikar(t)?${T})$`), "out"],
  [/^(take|get|pull|al|al[ai]yim|alalim|alir|almak|alip)$/, "take"],
  [/^buy$/, "buy"],
];
const FILL = /^(my|the|some|of|please|now|can|could|you|i|want|would|like|need|let|lets|let's|me|just|over|across|back|directly|straight|worth|all|coin|coins|token|tokens|adet|tane|lutfen|hadi|hemen|simdi|bana|benim|istiyorum|misin|misiniz|et|eder|edelim|edeyim|etmek|edip|olan|kendi|direkt|direk)$/;
const PREPS: Record<string, string> = { from: "from", to: "to", into: "to", onto: "to", on: "at", in: "at", inside: "at", at: "at", as: "as", for: "for", with: "with", using: "with" };
const AFTER: Record<string, Role2> = { uzerinden: "from", uzerindeki: "at", uzerinde: "at", uzerine: "to", icinden: "from", icindeki: "at", icinde: "at", icine: "to" };

/** What a Turkish ending says about a place: Base'den, Base'e, Base'deki. null: it isn't an ending. */
function placeRole(raw: string): Role2 | null {
  const s = raw.replace(/^'/, "");
  if (s === "") return "";
  if (/^(l[ae]r)?(i?m|i?n|s?i|l[ae]r[iu](m|n)?)?n?[dt][ae]n$/.test(s)) return "from";
  if (/^(i?m|i?n|s?i)?[yn]?[ae]$/.test(s)) return "to";
  if (/^(i?m|i?n|s?i)?n?[dt][ae](ki)?(l[ae]r)?([iu]?m)?(n?[iu])?$/.test(s)) return "at";
  if (/^(y?[iu]|n?[iu]n|[iu]?m[iu]?|s[iu])$/.test(s)) return "";
  return null;
}
/** "ağı, ağından, chain'e, kasasına, bakiyemden": a word that carries the ending for the name before it. */
const NOUN = /^(ag|zincir|network|chain|kasa|vault|bakiye|balance|hesab|hesap|cuzdan|wallet|adres|address)(.*)$/;

const starts = (w: string, names: [string, ...unknown[]][], ending: (s: string) => unknown) => names.find(([n]) => w.startsWith(n as string) && ending(w.slice((n as string).length)) !== null);

// Someone else's wallet, taken out of the sentence before any word is read. A Turkish ending may follow: ali.eth'e, 0x…'e.
const HEX = /0x[0-9a-z]*(?:(?:['’](?:y?[ea]|n?[iıuü]n)|['’]?\s(?:y?[ea]|n[iıuü]n))(?=[\s,;:!?.]|$))?/gi;
const NAME = /[^\s@/:,;()'’"]+\.eth(?=$|[\s,;:!?)'’]|\.(?:\s|$)|(?:y?[ea])(?:\s|$))(?:(?:['’]?(?:y?[ea]|n?[iıuü]n)|['’]?\s(?:y?[ea]|n[iıuü]n))(?=[\s,;:!?.]|$))?/gi;
const bare = (x: string) => x.replace(/^(0x[0-9a-z]*|.+?\.eth).*$/i, "$1");
export const BAD_ADDRESS = "That address isn't complete or has a typing error. Copy it again and paste it.";

const ALL_NAMES = ["gateway", "earn", "\ue001", ...NET_NAMES.map(([n]) => n), ...AWAY.map(([n]) => n), ...VAULT_NAMES.map(([n]) => n), ...TOKEN_NAMES.map(([n]) => n).filter((n) => /[a-z]/.test(n))];

/** The word as the user wrote it: "Ayşe", not "ayse". */
const asTyped = (text: string, folded: string) => { const w = text.normalize("NFC").split(/[\s,;:!?()"'’]+/).find((x) => fold(x) === folded); return w ?? folded; };

/** The sentence as a list of things it knows, or null when there is a word it doesn't. */
export function wordsOf(text: string): Item[] | null {
  if (text.length > 200) return null;
  const people = [...(text.match(HEX) ?? []), ...(text.match(NAME) ?? [])].map(bare);
  if (people.length > 1) return null;
  let t = ` ${fold(text.replace(HEX, " \ue001 ").replace(NAME, " \ue001 "))} `.replace(/[!?;:"()]/g, " ").replace(/[.,](?=\s)/g, " ")
    .replace(/her sey(i|imi|ini)?(?=\s)/g, "hepsini").replace(/world chain/g, "worldchain").replace(/hyper evm/g, "hyperevm").replace(/robinhood chain|(?<= )rh(?=[ '])/g, "robinhood")
    .replace(/arbitrum one/g, "arbitrum").replace(/top up/g, "deposit").replace(/geri al(?=\s)/g, "cek").replace(/usd coin/g, "usdc")
    .replace(/(?<= )(getaway|getway|gatway|geteway)/g, "gateway").replace(/(?<= )(etherium|etheryum)/g, "ethereum").replace(/(?<= )arbitrium/g, "arbitrum"); // often typed like this
  t = glue(t, ALL_NAMES);
  if (/ (can|could|may|should) (i|we) /.test(t) || / [-–—]\d/.test(t)) return null; // a question, or a minus
  const found = amounts(t);
  if (!found || found.length > 1) return null;
  if (found[0]) t = t.slice(0, found[0].at) + "\ue000".padEnd(found[0].end - found[0].at) + t.slice(found[0].end);

  const words = t.match(/->|→|=>|[>\-–—]|[\ue000\ue001]|[$€]|[a-z][a-z']*|[^\s]/g) ?? [];
  const out: Item[] = [];
  const last = () => out[out.length - 1];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/'+$/, "");
    if (w === "\ue000") { out.push({ k: "num", role: "", amount: found[0].amount }); continue; }
    if (w === "\ue001") { out.push({ k: "who", role: "to", who: people[0] }); continue; }
    if (/^(->|→|=>|[>\-–—])$/.test(w)) { out.push({ k: "sep", role: "" }); continue; }
    if (/^(and|then|ve)$/.test(w)) { out.push({ k: "and", role: "" }); continue; }

    // Vaults first: "Galaxy USDC'den" is one name.
    const v = starts(w, VAULT_NAMES as [string, ...unknown[]][], placeRole) as (typeof VAULT_NAMES)[number] | undefined;
    if (v) {
      let role = placeRole(w.slice(v[0].length))!;
      for (const more of v[2]) {
        const n = words[i + 1];
        if (role !== "" || !n?.startsWith(more) || placeRole(n.slice(more.length)) === null) continue;
        role = placeRole(n.slice(more.length))!; i++;
      }
      out.push({ k: "vault", role, key: v[1] }); continue;
    }
    if (w.startsWith("gateway") && placeRole(w.slice(7)) !== null) { out.push({ k: "gw", role: placeRole(w.slice(7))! }); continue; }
    if (/^(earn|faiz)/.test(w) && placeRole(w.slice(4)) !== null) { out.push({ k: "earn", role: placeRole(w.slice(4))! }); continue; }

    const noun = NOUN.exec(w), before = [...out].reverse().find((x) => x.k !== "fill");
    if (noun) {
      const kind = noun[1], role = placeRole(noun[2].replace(/^(i|u|si|in|un)(?=n?[dt][ae]|n[ae]$)/, "")) ?? placeRole(noun[2]);
      if (role === null) return null;
      const net = /^(ag|zincir|network|chain)$/.test(kind), vault = /^(kasa|vault)$/.test(kind);
      if (net && before?.k === "tok" && before.sym === "ETH") { out[out.indexOf(before)] = { k: "net", key: "ethereum", role: role || before.role }; continue; } // "ETH ağından"
      if (net && before?.k === "tok" && before.sym === "AVAX") { out[out.indexOf(before)] = { k: "net", key: "avalanche", role: role || before.role }; continue; }
      if (net) { if (before?.k !== "net" && before?.k !== "away") return null; if (role) before.role = role; continue; }
      if (vault) { if (before?.k === "vault" || before?.k === "earn") { if (role) before.role = role; } else out.push({ k: "earn", role }); continue; }
      if (/^(bakiye|balance|hesab|hesap)$/.test(kind)) { if (before && (before.k === "gw" || before.k === "net") && role) before.role = role; else out.push({ k: "fill", role: "" }); continue; }
      if (before?.k === "who") continue; // "ali.eth adresine"
      if (/^adres|^address/.test(kind)) return null;
      out.push({ k: "wallet", role }); continue;
    }

    const net = starts(w, NET_NAMES, placeRole);
    if (net) { out.push({ k: "net", key: net[1] as string, role: placeRole(w.slice(net[0].length))! }); continue; }
    const away = starts(w, AWAY, placeRole);
    if (away) { out.push({ k: "away", name: away[1] as string, role: placeRole(w.slice(away[0].length))! }); continue; }
    if (AFTER[w]) { if (before && "role" in before && ["net", "gw", "vault", "earn", "away"].includes(before.k)) { before.role = AFTER[w]; continue; } return null; }

    const verb = VERBS.find(([re]) => re.test(w));
    // "at" is "throw" in Turkish: "Base'e 50 USDC at". Only as the last word; in English it is a preposition.
    if (verb || (/^(at|atar|atalim|atayim)$/.test(w) && i === words.length - 1)) { out.push({ k: "verb", role: "", v: verb?.[1] ?? "send" }); continue; }
    if (w === "olarak") { if (before?.k !== "tok") return null; before.side = "get"; continue; }
    if (w === "ile") { if (before?.k !== "tok") return null; before.side = "sell"; continue; }
    if (PREPS[w]) { out.push({ k: "prep", role: "", p: PREPS[w] }); continue; }

    const ending = (s: string) => roleOf(s.replace(/^'/, "")), tok = starts(w, TOKEN_NAMES, (s) => (/^'?[a-z]*$/.test(s) ? ending(s) : null));
    if (tok) {
      const r = ending(w.slice(tok[0].length)), sym = tok[1] as string, prev = last();
      const role: Role2 = /[dt][ae]n$/.test(w.slice(tok[0].length)) ? "from" : r === "get" ? "to" : "";
      if (prev?.k === "tok" && prev.sym === sym && !prev.side) out.pop(); // "50 $ USDC"
      else if (prev?.k === "num" && out[out.length - 2]?.k === "tok" && (out[out.length - 2] as { sym: string }).sym === sym && /[$€]/.test(words[i - 2] ?? "")) out.splice(out.length - 2, 1); // "$50 USDC"
      out.push({ k: "tok", sym, role, ...(r === "sell" || r === "get" ? { side: r } : {}) }); continue;
    }
    if (FILL.test(w)) { out.push({ k: "fill", role: "" }); continue; }
    // "Send 20 USDC to Ali", "Ali'ye 20 USDC gönder": a person, but not a wallet yet. It is only ever asked about.
    const person = before?.k === "prep" && before.p === "to" ? /^([a-z]{2,24})('s)?$/.exec(w)?.[1] : /^([a-z]{2,24})'y?[ea]$/.exec(w)?.[1] ?? (/^y?[ea]$/.test(words[i + 1] ?? "") ? /^[a-z]{2,24}$/.exec(w)?.[0] : undefined); // also "Ali ye"
    if (!person || people.length || out.some((x) => x.k === "who")) return null;
    out.push({ k: "who", role: "to", stranger: asTyped(text, person) });
    if (/^y?[ea]$/.test(words[i + 1] ?? "")) i++;
  }
  return bind(out);
}

/** Gives each English "from", "to", "on" to the word it belongs to. */
function bind(items: Item[]): Item[] | null {
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.k !== "prep") { out.push(it); continue; }
    let j = i + 1;
    while (items[j]?.k === "fill" || items[j]?.k === "num") j++;
    const x = items[j];
    if (!x) return null;
    if (x.k === "verb") { if (it.p !== "to") return null; continue; } // "want to bridge"
    if (x.k === "who") { if (it.p !== "to") return null; continue; }
    if (x.k === "tok") {
      const side = it.p === "from" || it.p === "with" ? "sell" : it.p === "for" ? (items.slice(0, i).some((y) => y.k === "verb" && (y.v === "buy" || y.v === "take")) ? "sell" : "get") : "get";
      if (x.side && x.side !== side) return null;
      x.side = side; x.role = it.p === "from" ? "from" : it.p === "to" ? "to" : x.role;
      continue;
    }
    if (x.k === "net" || x.k === "away" || x.k === "gw" || x.k === "vault" || x.k === "earn" || x.k === "wallet") {
      if (it.p === "as" || it.p === "for") return null;
      if (x.role) return null;
      x.role = it.p === "with" ? "from" : (it.p as Role2);
      if (it.p === "at") x.back = true;
      continue;
    }
    return null;
  }
  return out;
}

// ---------- the sentence ----------

type Tok = Extract<Item, { k: "tok" }>;
type NetItem = Extract<Item, { k: "net" }>;

export function readMove(text: string): Read {
  const items = wordsOf(text);
  if (!items) return null;
  const of = <K extends Item["k"]>(k: K) => items.filter((x): x is Extract<Item, { k: K }> => x.k === k);
  const verbs = new Set(of("verb").map((v) => v.v)), has = (...v: string[]) => v.some((x) => verbs.has(x as never));
  const nets = of("net"), vaults = of("vault"), gw = of("gw"), earn = of("earn"), away = of("away"), wallet = of("wallet");
  let toks = of("tok");
  const who = of("who")[0];
  if (nets.length > 2 || gw.length > 1 || vaults.length + away.length > 2 || of("num").length > 1) return null;
  if (who?.stranger && !has("send")) return null;
  if (!verbs.size && !who && !of("sep").length && !(nets.length === 2 || (nets.length && of("num").length))) return null;
  // "Bring 50 USDC from ETH to Arc": here it is the network. With "swap", ETH stays the coin.
  if (!has("swap", "buy") && toks.length === 2 && !nets.some((n) => n.key === "ethereum")) {
    const eth = toks.find((x) => x.sym === "ETH" && x.role && !counted(items, x)), rest = toks.filter((x) => x !== eth);
    if (eth && counted(items, rest[0])) { const n: NetItem = { k: "net", key: "ethereum", role: eth.role }; items[items.indexOf(eth)] = n; nets.push(n); nets.sort((a, b) => items.indexOf(a) - items.indexOf(b)); toks = rest; }
  }
  if (toks.length > 2) return null;
  const amount = of("num")[0]?.amount;

  // Which coin is spent and which one arrives.
  let sold: Tok | undefined = toks[0], got: Tok | undefined;
  if (toks.length === 2) {
    const [a, b] = toks, sell = toks.filter((x) => x.side === "sell"), get = toks.filter((x) => x.side === "get");
    if (sell.length > 1 || get.length > 1) return null;
    sold = sell[0] ?? (get[0] ? (get[0] === a ? b : a) : counted(items, b) && !counted(items, a) ? (has("buy") ? a : b) : a);
    if (!sell[0] && !get[0] && (has("buy") || nets.length < 2) && !counted(items, sold)) return null;
    got = sold === a ? b : a;
    if (get[0] && get[0] !== got) return null;
  } else if (sold?.side === "get" && has("swap", "buy") && !vaults.length && !gw.length && !earn.length) { got = sold; sold = undefined; }
  const buy = !!got && counted(items, got);

  if (away.length) {
    const name = away[0].name, out = gw.length > 0;
    return { page: out ? "gatewaymainnet" : "mainnetbridge", prefill: null, tell: `${name} needs a ${name} wallet or address of its own, so that is done on the ${out ? "Gateway" : "Bridge"} page.` };
  }

  if (who) return toSomeone(who, { nets, gw: gw[0], sold, got, amount, vault: vaults[0]?.key ?? (earn.length ? null : undefined), sends: has("send") || !verbs.size || (has("move") && !nets.length) || (gw.length > 0 && has("out", "take")) });

  // A network said with "on": which coin does it go with?
  const at = (n: NetItem) => { const i = items.indexOf(n), after = items.slice(i + 1).find((x): x is Tok => x.k === "tok"), pre = [...items.slice(0, i)].reverse().find((x): x is Tok => x.k === "tok"); return n.back ? pre ?? after : after ?? pre; };
  // "Get 50 USDC on Base": alone and with such a verb, it is where the coin should be.
  const wish = nets.length === 1 && nets[0].back && !got && !vaults.length && !earn.length && !gw.length && has("bring", "take", "buy");
  const roles = nets.map((n): Role2 => (n.role !== "at" ? n.role : wish || (got && at(n) === got) ? "to" : "from"));
  if (nets.length === 2) {
    if (!roles[0] && !roles[1]) { roles[0] = "from"; roles[1] = "to"; }
    else if (!roles[0]) roles[0] = roles[1] === "from" ? "to" : "from";
    else if (!roles[1]) roles[1] = roles[0] === "from" ? "to" : "from";
    if (roles[0] === roles[1]) { if (nets[0].key !== nets[1].key && !(vaults.length || earn.length)) return null; }
  }
  const named = (r: Role2) => nets.filter((_, i) => roles[i] === r).map((n) => n.key);
  let from: string | undefined = named("from")[0], to: string | undefined = named("to")[0];
  const loose = nets.length === 1 && !roles[0] ? nets[0].key : undefined;

  const place = vaults.length || earn.length ? "earn" : gw.length ? "gateway" : undefined;
  if (vaults.length === 2) {
    const [a, b] = vaults[1].role === "from" ? [vaults[1], vaults[0]] : vaults;
    return twoSteps(`From one vault to another takes two steps: first out of ${vaultOf(a.key).name}, then into ${vaultOf(b.key).name}.`, [`Withdraw ${sum(amount)}${vaultOf(a.key).asset} from ${vaultOf(a.key).curator}`]);
  }
  if (place === "earn") {
    const spot = vaults[0] ?? earn[0], vault = vaults[0]?.key, asset = vault ? vaultOf(vault).asset : undefined;
    const out = spot.role === "from" || (has("out") && !has("in")) || (has("take") && spot.role !== "to"), into = spot.role === "to" || has("in");
    if (out === into) return null;
    if (out) {
      const token = sold?.sym ?? asset;
      if (gw.length) return twoSteps(`That takes two steps: first out of ${vault ? vaultOf(vault).name : "the vault"} to your wallet, then into Gateway.`, [`Withdraw ${sum(amount)}${token ?? "USDC"} from ${vault ? vaultOf(vault).curator : "Earn"}`]);
      const goal = to ?? (loose !== "arc" ? loose : undefined);
      if ((goal && goal !== "arc") || got) return twoSteps(`That takes two steps: first out of ${vault ? vaultOf(vault).name : "the vault"} to your wallet on Arc, then ${goal && goal !== "arc" ? `to ${netOf(goal).name}` : `into ${got!.sym}`}.`,
        [`Withdraw ${sum(amount)}${token ?? "USDC"} from ${vault ? vaultOf(vault).curator : "Earn"}`]);
      return settle({ do: "out", place, vault, token, amount });
    }
    if (to && to !== "arc") return null;
    from ??= loose;
    const g = gw[0];
    if (g) { if (g.role === "to") return null; return settle({ do: "in", place, vault, token: sold?.sym ?? got?.sym, from: "gateway", ...(from && from !== "arc" ? { balance: from } : {}), amount }); }
    // "Swap 100 USDC to EURC and put it into Gauntlet"
    if (got && sold) return twoSteps(`That takes two steps: first it becomes ${got.sym}, then it goes into ${vault ? vaultOf(vault).name : "a vault"}.`, [`Swap ${sum(amount)}${sold.sym} to ${got.sym}`]);
    return settle({ do: "in", place, vault, token: sold?.sym ?? got?.sym, from: from ?? "arc", amount });
  }
  if (place === "gateway") {
    const g = gw[0];
    if (got) return null;
    const out = g.role === "from" || g.role === "at" || (g.role === "" && has("out", "take") && !has("in")), into = g.role === "to" || (g.role === "" && has("in"));
    if (out === into) return null;
    if (into) return to ? null : settle({ do: "in", place, token: sold?.sym, from: from ?? loose, amount });
    return settle({ do: "out", place, token: sold?.sym, to: to ?? loose, balance: from, amount });
  }

  if (has("in") && !to) return got ? null : settle({ do: "in", token: sold?.sym, from: from ?? loose, amount });
  if (has("out") && !nets.length) return got ? null : settle({ do: "out", token: sold?.sym, amount });
  if (has("in", "out")) return null;

  // From one network to another, or into another coin.
  if (loose) return null;
  if (!nets.length) {
    if (!got && has("send") && !wallet.length && (sold || amount)) return settle({ do: "send", token: sold?.sym, amount }); // to whom?
    if (got || !has("bring") && !/ (bridge|kopru)/.test(` ${fold(text)}`)) return null;
    if (has("bring")) to = "arc";
  }
  if (wallet.some((w) => w.role === "from") && from) return null;
  if (got && sold && from && !to) to = coinOn(from, got.sym) ? from : coinOn("arc", got.sym) ? "arc" : undefined;
  if (!got && from && !to && from !== "arc" && !has("send")) to = "arc";
  // "To Base" without saying from where: from Arc, where FlowFi is. "ETH on Base" doesn't say where the USDC is, so that is asked.
  if (to && !from && to !== "arc" && (!got || nets.some((n) => n.role === "to"))) from = "arc";
  if (got && !sold) return null; // "buy ETH" alone doesn't say what is spent
  if (!got && from && !to && has("send")) return settle({ do: "send", token: sold?.sym, from, amount });
  return settle({ do: "bridge", token: sold?.sym, as: got?.sym, from, to, ...(buy ? { buy } : { amount }) });
}

/** "Send 20 USDC to ali.eth on Base": it stays on its network, only the owner changes. */
function toSomeone(w: Who, x: { nets: NetItem[]; gw?: Item; sold?: Tok; got?: Tok; amount?: Amount; vault?: VaultKey | null; sends: boolean }): Read {
  const token = x.sold?.sym, keys = [...new Set(x.nets.map((n) => n.key))], whom = w.who ? (isAddress(w.who) ? "the address" : w.who) : w.stranger!;
  if (x.vault !== undefined) return twoSteps(`That takes two steps: first out of ${x.vault ? vaultOf(x.vault).name : "the vault"} to your wallet, then to ${whom}.`, [`Withdraw ${sum(x.amount)}${token ?? "USDC"} from ${x.vault ? vaultOf(x.vault).curator : "Earn"}`]);
  if (x.got) return twoSteps(`That takes two steps: first it becomes ${x.got.sym}, then it goes to ${whom}.`, keys.length ? [] : [`Swap ${sum(x.amount)}${token} to ${x.got.sym}`]);
  if (x.gw?.role === "to") return null;
  const d: Draft = { do: "send", token, ...named(w), amount: x.amount }, from = x.nets.find((n) => n.role === "from")?.key, on = x.nets.find((n) => n.key !== from)?.key;
  if (x.gw) return settle({ ...d, via: "gateway", to: on, balance: from });
  if (keys.length === 2) return twoSteps(`That takes two steps: first to your own wallet on ${netOf(on!).name}, then to ${whom}.`, from ? [`Bring ${sum(x.amount)}${token ?? "USDC"} from ${netOf(from).name} to ${netOf(on!).name}`] : []);
  if (!x.sends) return { tell: "To someone else it can only be sent on the network it is on. Bring it there first, then send it." };
  return settle({ ...d, from: from ?? on });
}
/** ali.eth and a complete address are taken as they are, anything else is asked about. */
const named = (w: Who): Pick<Draft, "who" | "stranger" | "oops"> =>
  w.stranger ? { stranger: w.stranger } : /^0x/i.test(w.who!) && !isAddress(w.who!) ? { oops: BAD_ADDRESS } : { who: w.who };

/** The amount stands right before this coin: "100 USDC". */
function counted(items: Item[], x: Item): boolean {
  let i = items.indexOf(x) - 1;
  while (items[i]?.k === "fill") i--;
  return items[i]?.k === "num";
}

const twoSteps = (tell: string, tries: string[]): Read => ({ tell, tries: tries.filter((t) => !t.includes("?")) });
/** The amount as part of a sentence, with a space behind it. */
function sum(a?: Amount): string {
  return !a ? "" : "exact" in a ? `${a.exact} ` : "either" in a ? "" : a.part === 1 ? "all my " : a.part === 0.5 ? "half my " : `${+(a.part * 100).toFixed(2)}% of my `;
}
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// ---------- what is still missing ----------

/** The move when everything is known, the next question when it isn't, or why it can't be done. */
export function settle(d: Draft): Read {
  const ask = (need: Need): Read => ({ ask: need, draft: d });
  if (d.do === "bridge") {
    if (!d.token) return ask("token");
    for (const k of [d.from, d.to]) if (k && circleOnly(k)) {
      const n = netOf(k).name;
      if (k === d.from && d.token === "USDC" && (d.as ?? "USDC") === "USDC" && (d.to ?? "arc") === "arc")
        return { page: "mainnetbridge", tell: `USDC from ${n} travels over Circle's own bridge, on the Bridge page.`, prefill: d.amount && "exact" in d.amount ? { kind: "bridge", fromChain: k, amount: d.amount.exact } : null };
      return { tell: `From ${n} only USDC can be brought, and only to Arc.` };
    }
    if (!d.from) return ask("from");
    if (!coinOn(d.from, d.token)) return { tell: `On ${netOf(d.from).name} I can use ${list(netOf(d.from).coins.map((c) => c.symbol))}. For any other coin, open the Bridge page.` };
    if (!d.to) return ask("to");
    const { token, from, to } = d, as = d.as ?? (from !== to && coinOn(to, token) ? token : undefined);
    if (!as) return ask("as");
    if (!coinOn(to, as)) return { tell: `On ${netOf(to).name} it can become ${list(netOf(to).coins.map((c) => c.symbol))}.` };
    if (from === to && as === token) return { tell: `Your ${token} is already on ${netOf(to).name}.` };
    if (!d.amount) return { ask: "amount", draft: { ...d, as } };
    if (from === "arc" && to === "arc") return { swap: { from: token as SwapCommand["from"], to: as as SwapCommand["to"], amount: d.amount } };
    return { move: { do: "bridge", token, as, from, to, amount: d.amount } };
  }
  if (d.do === "send") {
    const gateway = d.via === "gateway", on = gateway ? d.to ?? d.balance : d.from ?? "arc";
    if (!d.token) return ask("token");
    if (!d.who) return ask("who");
    if (gateway) for (const k of [on, d.balance]) if (k && (!isGatewayToken(d.token) || !gatewayHas(d.token, k))) return { tell: isGatewayToken(d.token) ? `Gateway holds ${d.token} on ${list(chainsFor(d.token).map((c) => c.name))}.` : "Gateway holds USDC, EURC and cirBTC." };
    if (gateway && !isGatewayToken(d.token)) return { tell: "Gateway holds USDC, EURC and cirBTC." };
    if (!on) return ask(d.amount ? "balance" : "amount"); // from Gateway: it stays on that network unless another was named
    if (!gateway && !SEND_ON.includes(on)) return { tell: `FlowFi sends to others on ${list(SEND_ON.map((k) => netOf(k).name))}.` };
    if (!coinIn(on, d.token)) return { tell: `${d.token} isn't on ${netOf(on).name}. For any other token, use Send on Home.` };
    if (!d.amount) return ask("amount");
    if (gateway && !d.balance) return ask("balance");
    return { move: { do: "send", token: d.token, on, who: d.who, ...(gateway ? { balance: d.balance, ...(d.to ? {} : { here: true }) } : {}), amount: d.amount } };
  }
  if (!d.place) return ask("place");

  if (d.place === "earn") {
    const token = d.token;
    if (token && token !== "USDC" && token !== "EURC") return { tell: "The vaults take USDC or EURC.", ...(d.do === "in" && d.from === "arc" && token === "cirBTC" ? { tries: [`Swap ${sum(d.amount)}cirBTC to USDC`] } : {}) };
    const other = d.do === "in" && d.from !== undefined && d.from !== "arc"; // it comes from another network or from Gateway
    const where = d.from === "gateway" ? "your Gateway balance" : d.from && d.from !== "arc" ? netOf(d.from).name : "";
    if (other && ((token ?? "USDC") !== "USDC" || !straightIn(d.from!))) return { tell: `Only USDC goes from ${where} straight into a vault.` };
    if (!d.vault) return ask("vault");
    const v = vaultOf(d.vault);
    if (token && v.asset !== token) return { tell: `${v.name} takes ${v.asset}.`, ...(d.do === "in" && d.from === "arc" ? { tries: [`Swap ${sum(d.amount)}${token} to ${v.asset}`] } : {}) };
    if (other && (v.kind !== "morpho" || v.asset !== "USDC"))
      return { tell: `${v.name} can't take a deposit from ${where} directly. Bring it to Arc first, then deposit it.`, tries: [d.from === "gateway" ? `Withdraw ${sum(d.amount)}USDC from Gateway to Arc` : `Bring ${sum(d.amount)}USDC from ${where} to Arc`] };
    if (d.from === "gateway" && d.balance && !gatewayHas("USDC", d.balance)) return { tell: `Gateway holds USDC on ${list(chainsFor("USDC").map((c) => c.name))}.` };
    if (!d.amount) return ask("amount");
    if (d.do === "out") return { move: { do: "out", place: "earn", vault: d.vault, amount: d.amount } };
    if (d.from === "gateway" && !d.balance) return ask("balance");
    return { move: { do: "in", place: "earn", vault: d.vault, from: d.from ?? "arc", ...(d.balance ? { balance: d.balance } : {}), amount: d.amount } };
  }

  if (!d.token) return ask("token");
  if (!isGatewayToken(d.token)) return { tell: "Gateway holds USDC, EURC and cirBTC." };
  const token = d.token;
  for (const k of [d.do === "in" ? d.from : d.to, d.balance]) if (k && !gatewayHas(token, k)) return { tell: `Gateway holds ${token} on ${list(chainsFor(token).map((c) => c.name))}.` };
  if (d.do === "in") {
    if (!d.from) return ask("from");
    if (!d.amount) return ask("amount");
    return { move: { do: "in", place: "gateway", token, from: d.from, amount: d.amount } };
  }
  if (!d.amount) return ask("amount");
  if (!d.balance) return ask("balance");
  return { move: { do: "out", place: "gateway", token, to: d.to ?? d.balance, ...(d.to ? {} : { here: true }), balance: d.balance, amount: d.amount } };
}
const isGatewayToken = (t: string): t is GToken => t === "USDC" || t === "EURC" || t === "cirBTC";
const gatewayHas = (t: GToken, key: string) => chainsFor(t).some((c) => c.key === key);

/** The answer to a question, with one more thing filled in. */
export const answered = (d: Draft, need: Need, value: string | Amount): Read => settle(
  need === "amount" ? { ...d, amount: value as Amount, buy: undefined } : need === "who" ? { ...d, who: value as string, stranger: undefined, oops: undefined } : { ...d, [need]: value });

/** An answer typed instead of tapped: "Base", "50", "all", "Galaxy". null: it wasn't one, so it is read as a new sentence. */
export function readAnswer(text: string, need: Need, d: Draft): Read {
  const items = wordsOf(text)?.filter((x) => x.k !== "fill");
  if (!items || !items.length || items.length > 2) return null;
  const [x, y] = items;
  if (need === "who") {
    // A network is an answer too: "send 20 USDC" was about the user's own wallet somewhere else.
    if (!y && x.k === "net" && !d.stranger && d.via !== "gateway") return settle({ do: "bridge", token: d.token, from: d.from ?? "arc", to: x.key, amount: d.amount });
    if (y || x.k !== "who") return null;
    const n = named(x);
    return n.who ? answered(d, need, n.who) : { ask: "who", draft: { ...d, ...n } };
  }
  if (need === "amount") { const n = items.find((i) => i.k === "num"), rest = items.find((i) => i !== n), what = d.token ?? (d.vault && vaultOf(d.vault).asset); return n?.k === "num" && (!rest || (rest.k === "tok" && rest.sym === what)) ? answered(d, need, n.amount) : null; }
  if (y) return null;
  if ((need === "from" || need === "to" || need === "balance") && (x.k === "net" || (x.k === "tok" && x.sym === "ETH"))) return answered(d, need, x.k === "net" ? x.key : "ethereum");
  if (need === "vault" && x.k === "vault") return answered(d, need, x.key);
  if ((need === "token" || need === "as") && x.k === "tok") return answered(d, need, x.sym);
  if (need === "place" && (x.k === "gw" || x.k === "earn")) return answered(d, need, x.k === "gw" ? "gateway" : "earn");
  if (need === "place" && x.k === "vault") return answered({ ...d, place: "earn" }, "vault", x.key);
  return null;
}

/** The question for what is missing. */
export function question(need: Need, d: Draft): string {
  const what = d.token ?? (d.vault ? vaultOf(d.vault).asset : "USDC");
  switch (need) {
    case "amount": return d.buy ? `How much ${what} do you want to spend on it?` : `How much ${what}?`;
    case "token": return "Which coin?";
    case "as": return d.from === d.to ? `What should your ${what} become?` : `${what} isn't used on ${netOf(d.to!).name}. What should it arrive as?`;
    case "from": return d.do === "in" ? `Which network is the ${what} on? It stays there in your Gateway balance.` : `Which network is the ${what} on?`;
    case "to": return d.do === "send" ? "On which network should it arrive?" : "To which network?";
    case "who": return d.oops ?? `${d.stranger ? `I don't know ${d.stranger}.` : "Who gets it?"} Type a wallet name such as ali.eth, or paste the address.`;
    case "place": return d.do === "in" ? "Where should it go?" : "Where should it come from?";
    case "vault": return d.do === "in" ? "Which vault?" : "Out of which vault?";
    case "balance": return "From your Gateway balance on which network?";
  }
}
