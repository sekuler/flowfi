import { CIRBTC, EURC, USDC, VAULTS } from "../morpho";
import { MORE_TOKENS } from "../positions";
import { SOURCE_CHAINS } from "../cctpSourceChains";
import { otherChainName, type OtherChains } from "../otherChains";
import type { Holding } from "../usePortfolio";

// The map on Home, without any drawing: what can be picked up, where it can go, and which of FlowFi's existing screens
// does that move. The map never sends anything itself. It opens the screen filled in, and the user signs there.

const ARC_ID = 5042;
const NATIVE = "0x0000000000000000000000000000000000000000";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface MapToken { symbol: string; /** Exact amount, as a plain decimal. */ amount: string; value: number | null; /** null = the network's own coin. */ address: string | null; icon: string | null }
/** A coin of another network that can be asked for there. `address` null = the network's own coin. */
export interface Coin { symbol: string; address: string | null; about: string; logo: string | null }
export interface Place {
  key: string; name: string; chainId: number; icon: string | null;
  /** Its key in SOURCE_CHAINS when Circle's bridge reaches it. */
  cctp: string | null;
  tokens: MapToken[]; value: number;
  /** Whether some of the coin its network fees are paid in was found there. */
  gas: boolean; gasCoin: string | null;
  /** The dollar token sent there when nothing else fits: Circle's USDC, or the network's own usual one. */
  dollar: { symbol: string; address: string } | null;
  /** What can be asked for there. Fewer than two: nothing to ask, it becomes the same coin or the network's dollar. */
  coins: Coin[];
}

// Networks people use that Circle's bridge doesn't reach; everything goes through the route screen. Robinhood Chain has no
// USDC, its dollar is USDG by Paxos (address published by Robinhood Chain and in LI.FI's list, checked 2026-12-24).
// NVDA is Robinhood's own NVIDIA stock token (the one Phantom, CoinGecko and LI.FI list, checked 2026-12-24). Its picture
// goes with the address, so another token called NVDA never gets it.
export const RH_COINS: Coin[] = [
  { symbol: "USDG", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", about: "Dollar", logo: null },
  { symbol: "NVDA", address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", about: "NVIDIA stock token", logo: "/logos/nvda.png" },
  { symbol: "ETH", address: null, about: "Pays the network fees", logo: null },
];
const MORE_NETWORKS = [
  { key: "robinhood", name: "Robinhood Chain", chainId: 4663, gasCoin: "ETH", logo: "https://icons.llamao.fi/icons/chains/rsz_robinhood.jpg", dollar: { symbol: "USDG", address: RH_COINS[0].address! }, coins: RH_COINS },
];
// The shared chain icon of Ethereum is too small for the map, where it is drawn large.
const logoOf = (s: { key: string; logo: string }) => (s.key === "ethereum" ? "/logos/ethereum.svg" : s.logo);
// What can arrive on the networks Circle reaches: USDC, Circle's other coins where they are (the addresses of
// GatewayMainnet.tsx) and the network's own coin. Checked on 2026-12-24 with live routes from Arc. There was none to
// Plume's own coin, and none in either direction for Codex and XDC: those two only work over Circle's bridge, onto Arc.
const CIRCLE_COINS: Record<string, Coin[]> = {
  ethereum: [
    { symbol: "EURC", address: "0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c", about: "Euro", logo: null },
    { symbol: "cirBTC", address: "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E", about: "Bitcoin", logo: null },
  ],
  base: [{ symbol: "EURC", address: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", about: "Euro", logo: null }],
  avalanche: [{ symbol: "EURC", address: "0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD", about: "Euro", logo: null }],
};
const CIRCLE_ONLY = ["codex", "xdc"];
function coinsOn(s: (typeof SOURCE_CHAINS)[number]): Coin[] {
  if (CIRCLE_ONLY.includes(s.key)) return [];
  const coin = s.chain.nativeCurrency.symbol;
  return [{ symbol: "USDC", address: s.usdc, about: "Dollar", logo: null }, ...(CIRCLE_COINS[s.key] ?? []),
    ...(s.key === "plume" ? [] : [{ symbol: coin, address: null, about: "Pays the network fees", logo: coin === "ETH" ? null : logoOf(s) }])];
}
/** Whether anything can be sent to this network from here. */
export const canReach = (p: Place) => !CIRCLE_ONLY.includes(p.key);
const isCoin = (t: { address: string | null }, c: Coin) => (t.address && c.address ? same(t.address, c.address) : t.address === c.address);
/** The three networks on the map itself, in this order. All the others are in the list. */
export const ON_MAP = [1, 8453, 4663];

const plus = (tokens: MapToken[]) => tokens.reduce((t, x) => t + (x.value ?? 0), 0);

/** Networks other than Arc with something free in the wallet, most valuable first. */
export function placesOf(other: OtherChains | null): Place[] {
  const out: Place[] = [];
  for (const c of other?.chains ?? []) {
    const known = MORE_NETWORKS.find((n) => n.chainId === c.chainId);
    const tokens = (c.tokens ?? []).map((t) => ({ symbol: t.symbol, amount: t.amount, value: t.value, address: t.address, icon: known?.coins.find((x) => isCoin(t, x))?.logo ?? t.icon }));
    if (!tokens.length) continue;
    const circle = SOURCE_CHAINS.find((s) => (c.chainId ? s.chain.id === c.chainId : s.key === (c.chain === "world" ? "worldchain" : c.chain)));
    const chainId = c.chainId ?? circle?.chain.id;
    if (!chainId || chainId === ARC_ID) continue; // a network without a known id can't be sent from
    out.push({
      key: circle?.key ?? known?.key ?? c.chain, // the same key as before the balances arrived, so a network already chosen stays chosen
      name: circle?.name ?? known?.name ?? c.name ?? otherChainName(c.chain), chainId, icon: (circle && logoOf(circle)) ?? known?.logo ?? c.icon ?? null, cctp: circle?.key ?? null,
      tokens, value: plus(tokens), gas: c.gas !== false, gasCoin: circle?.chain.nativeCurrency.symbol ?? known?.gasCoin ?? null,
      dollar: circle ? { symbol: "USDC", address: circle.usdc } : known?.dollar ?? null, coins: circle ? coinsOn(circle) : known?.coins ?? [],
    });
  }
  return out.sort((a, b) => b.value - a.value);
}

/** Every network FlowFi's map can use: the user's own first, then the three on the map, then the rest Circle's bridge connects to Arc. */
export function allNetworks(mine: Place[]): Place[] {
  const zero = (symbol: string, address: string | null, icon: string | null = null): MapToken => ({ symbol, amount: "0", value: 0, address, icon });
  // The network's dollar (on Robinhood Chain its other known coins too) can always be chosen, also when none was found: the balance service may not know the network.
  const own = mine.map((p) => {
    const usual: Coin[] = !p.cctp ? p.coins : p.dollar ? [{ ...p.dollar, about: "", logo: null }] : [];
    return { ...p, tokens: [...p.tokens, ...usual.filter((c) => !p.tokens.some((t) => isCoin(t, c))).map((c) => zero(c.symbol, c.address, c.logo))] };
  });
  const circle = SOURCE_CHAINS.map((s): Place => ({
    key: s.key, name: s.name, chainId: s.chain.id, icon: logoOf(s), cctp: s.key, value: 0, gas: false, gasCoin: s.chain.nativeCurrency.symbol, dollar: { symbol: "USDC", address: s.usdc }, coins: coinsOn(s), tokens: [zero("USDC", s.usdc)],
  }));
  const more = MORE_NETWORKS.map((n): Place => ({ key: n.key, name: n.name, chainId: n.chainId, icon: n.logo, cctp: null, value: 0, gas: false, gasCoin: n.gasCoin, dollar: n.dollar, coins: n.coins, tokens: n.coins.map((c) => zero(c.symbol, c.address, c.logo)) }));
  const rank = (p: Place) => (ON_MAP.includes(p.chainId) ? ON_MAP.indexOf(p.chainId) : ON_MAP.length);
  const rest = [...circle, ...more].filter((p) => !mine.some((m) => m.chainId === p.chainId)).sort((a, b) => rank(a) - rank(b));
  return [...own, ...rest];
}

const ARC_TOKENS: Record<string, string> = { USDC, EURC, cirBTC: CIRBTC, ...Object.fromEntries(MORE_TOKENS.map((t) => [t.symbol, t.address])) };
const ARC_GAS = 0.05; // USDC kept for fees on Arc, the same as MAX on the Earn screen

/** At most `places` decimals, rounded down and without trailing zeros, so it never asks for more than there is. */
export function floorAmount(amount: string, places = 8): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return "0";
  const plain = /e/i.test(amount) ? n.toFixed(12) : amount;
  const [w, f = ""] = plain.split(".");
  const d = f.slice(0, places).replace(/0+$/, "");
  return d ? `${w}.${d}` : w;
}

/**
 * What MAX fills in: 7.23 USDC, 0.001285 ETH. Two decimals for coins of up to about a dollar or a euro, six for the others,
 * so at most a cent or two stays behind. Only a balance smaller than that keeps more decimals.
 */
export function maxAmount(t: Pick<MapToken, "symbol" | "amount" | "value">): string {
  const n = Number(t.amount);
  const price = t.value !== null && n > 0 ? t.value / n : /USD|EUR|DAI/i.test(t.symbol) ? 1 : Infinity;
  const short = floorAmount(t.amount, price <= 2 ? 2 : 6);
  return short === "0" ? floorAmount(t.amount) : short;
}

/** What someone types as an amount: digits with one dot or comma. Anything else is refused (null). */
export function typedAmount(s: string): string | null {
  const t = s.trim().replace(",", ".");
  return t.length <= 24 && /^\d*\.?\d*$/.test(t) ? t : null;
}

/** What lies free in the wallet on Arc. */
export function arcTokensOf(holdings: Holding[]): MapToken[] {
  return holdings.filter((h) => !h.note && ARC_TOKENS[h.label] && h.n > 0).map((h) => {
    const n = h.label === "USDC" ? h.n - ARC_GAS : h.n;
    return { symbol: h.label, amount: h.label === "USDC" ? floorAmount(n.toFixed(6)) : floorAmount(h.amount), value: h.value, address: ARC_TOKENS[h.label], icon: null };
  }).filter((t) => t.amount !== "0" && (t.value === null || t.value >= 0.01));
}

/** What is in Earn altogether. Which vault it is in is read when the list of vaults is opened (vaultList.ts). */
export const earnTokensOf = (holdings: Holding[]): MapToken[] =>
  holdings.filter((h) => h.note === "In Earn" && h.n >= 0.01).map((h) => ({ symbol: h.label, amount: h.amount, value: h.value, address: ARC_TOKENS[h.label] ?? null, icon: null }));

/** Tokens are told apart by their address. Two on one network can carry the same name (Circle's USDC and a bridged one). */
export const tokenKey = (t: MapToken) => t.address?.toLowerCase() ?? "coin";
export const sameName = (tokens: MapToken[], t: MapToken) => tokens.some((x) => x !== t && x.symbol === t.symbol);

/** Which token is in hand first: USDC when there is any, otherwise the most valuable one. */
export const firstToken = (tokens: MapToken[]) => tokens.find((t) => t.symbol === "USDC" && Number(t.amount) > 0) ?? [...tokens].sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];

export type SwapInto = "USDC" | "EURC" | "cirBTC";
/** One vault on the Earn page. Its spot on the map is "earn". */
export type Vault = Pick<(typeof VAULTS)[number], "key" | "name" | "asset" | "kind" | "logo">;
export type Source = "arc" | { place: Place } | { vault: Vault };
/** `as`: the coin chosen from the network's own list (Place.coins). */
export type Target = "arc" | SwapInto | { place: Place; as?: Coin } | { vault: Vault };
export const keyOf = (x: Source | Target) => (typeof x === "string" ? x : "place" in x ? x.place.key : "earn");
const placeOf = (x: Source | Target) => (typeof x === "object" && "place" in x ? x.place : null);
const vaultOf = (x: Source | Target) => (typeof x === "object" && "vault" in x ? x.vault : null);

const isUsdc = (p: Place, t: MapToken) => !!t.address && SOURCE_CHAINS.some((s) => s.key === p.cctp && same(s.usdc, t.address!));
// Circle's own bridge for tokens other than USDC, the same list as on the Bridge page (NativeEurcBridge.tsx).
const CIRCLE_TOKENS: Record<string, string[]> = { EURC: ["base", "ethereum", "avalanche", "worldchain", "ink"], cirBTC: ["ethereum"], WETH: ["ethereum"] };
const circleToken = (p: Place, t: MapToken) => (p.cctp && t.address && CIRCLE_TOKENS[t.symbol]?.includes(p.cctp) ? (t.symbol as "EURC" | "cirBTC" | "WETH") : null);

export function canGo(from: Source, t: MapToken, to: Target): boolean {
  if (keyOf(from) === keyOf(to)) return false; // also from one vault to another: that is two trips to the Earn page
  const p = placeOf(from), q = placeOf(to);
  if (q && !canReach(q)) return false;
  // From a network without routes, Circle's bridge takes USDC to Arc, or straight into a Morpho vault for USDC.
  if (p && !canReach(p)) return isUsdc(p, t) && (to === "arc" || to === "USDC" || (vaultOf(to)?.kind === "morpho" && vaultOf(to)?.asset === "USDC"));
  if (vaultOf(from)) return to === "arc" || q !== null;
  return from === "arc" && typeof to === "string" ? t.symbol !== to : true;
}

/** The screen that does the move, and what it starts with. */
export type Host =
  | { kind: "circle-usdc"; chain: string; amount: string }
  | { kind: "circle-token"; token: "EURC" | "cirBTC" | "WETH"; chain: string; amount: string }
  | { kind: "route"; title: "Bridge" | "Swap"; from: { chainId: number; address: string }; to: { chainId: number; address: string }; amount: string }
  | { kind: "swap"; from: string; to: string; amount: string }
  | { kind: "earn"; action: "deposit" | "withdraw"; asset: "USDC" | "EURC"; chain: string | null; amount: string; vault: string };

export interface Plan {
  host: Host;
  /** Circle's own bridge, offered next to the best route when it reaches this token too. */
  alt?: Host;
  from: string; to: string;
  symbol: string; amount: string;
  /** What it is when this screen is done with it. */
  gets: string;
  /** The vault it goes into or comes out of. */
  vault?: Vault;
  /** One line said before anything is opened. */
  note: string;
  /** The second half of a move that takes two, from Arc: into a vault, or on to another network. */
  next?: { asset: "USDC" | "EURC"; to: { place: Place; as?: Coin } | { vault: Vault } };
}

// Tokens of the Best price screen (BestPriceSwap.tsx). Anything else on Arc is swapped on the FlowFi Swap screen.
const BEST_PRICE = ["USDC", "EURC", "cirBTC", "USYC", "ARGUS", "AF", "COOL", "ASTOCK", "TOLLY"];
const onArc = (symbol: string) => ({ chainId: ARC_ID, address: ARC_TOKENS[symbol] });

function swapOnArc(t: MapToken, to: string): Host {
  return BEST_PRICE.includes(t.symbol) && BEST_PRICE.includes(to)
    ? { kind: "swap", from: t.symbol, to, amount: t.amount }
    : { kind: "route", title: "Swap", from: { chainId: ARC_ID, address: t.address ?? NATIVE }, to: onArc(to), amount: t.amount };
}

/** What a token becomes on another network: the same coin where that is known, otherwise that network's dollar. */
function landsAs(gasCoin: string | null, t: MapToken, p: Place): { address: string; symbol: string } {
  if (p.dollar && t.symbol === p.dollar.symbol) return p.dollar;
  if (!t.address && gasCoin && gasCoin === p.gasCoin) return { address: NATIVE, symbol: gasCoin };
  const held = p.tokens.find((x) => x.symbol === t.symbol && x.address);
  if (held) return { address: held.address!, symbol: held.symbol };
  return p.dollar ?? { address: NATIVE, symbol: p.gasCoin ?? "the network's own coin" };
}

/** `t.amount` is what the user typed on the map. `arcGas`: there is USDC on Arc, where it also pays the network fees. */
export function planFor(from: Source, t: MapToken, to: Target, arcGas = true): Plan {
  const base = { from: keyOf(from), to: keyOf(to), symbol: t.symbol, amount: t.amount };
  const p = placeOf(from), out = vaultOf(from), q = placeOf(to), into = vaultOf(to);
  const wanted = typeof to === "object" && "place" in to ? to.as : undefined;

  if (out) {
    const host: Host = { kind: "earn", action: "withdraw", asset: out.asset, chain: null, amount: t.amount, vault: out.key };
    if (q) return { ...base, gets: out.asset, vault: out, host, note: `Two steps: first out of ${out.name} to your wallet on Arc, then to ${q.name}${wanted ? ` as ${wanted.symbol}` : ""}.`, next: { asset: out.asset, to: { place: q, ...(wanted ? { as: wanted } : {}) } } };
    return { ...base, gets: out.asset, vault: out, host, note: `Comes out of ${out.name}, back to your wallet on Arc.` };
  }

  const start = { chainId: p?.chainId ?? ARC_ID, address: t.address ?? NATIVE };
  if (q) {
    const as = wanted ? { address: wanted.address ?? NATIVE, symbol: wanted.symbol } : landsAs(p?.gasCoin ?? null, t, q);
    // Without the network's own coin it would be stuck there, so that is said before it's sent.
    const dry = !q.gas && q.gasCoin && as.address !== NATIVE ? ` You'll need a little ${q.gasCoin} there to move it again.` : "";
    return { ...base, gets: as.symbol, host: { kind: "route", title: "Bridge", from: start, to: { chainId: q.chainId, address: as.address }, amount: t.amount }, note: `Arrives as ${as.symbol} on ${q.name}.${dry}` };
  }

  if (!p) {
    if (into) {
      if (t.symbol === into.asset) return { ...base, gets: into.asset, vault: into, host: { kind: "earn", action: "deposit", asset: into.asset, chain: null, amount: t.amount, vault: into.key }, note: `Goes into ${into.name}.` };
      return { ...base, gets: into.asset, vault: into, host: swapOnArc(t, into.asset), note: `Two steps: first it becomes ${into.asset}, then it goes into ${into.name}.`, next: { asset: into.asset, to: { vault: into } } };
    }
    return { ...base, gets: to as SwapInto, host: swapOnArc(t, to as SwapInto), note: `Becomes ${to} on Arc, at the best price found.` };
  }

  const route = (symbol: string): Host => ({ kind: "route", title: "Bridge", from: start, to: onArc(symbol), amount: t.amount });
  const usdc = isUsdc(p, t), circle = circleToken(p, t);
  const dry = (symbol: string) => (arcGas || symbol === "USDC" ? "" : " You'll need a little USDC on Arc too, it pays the network fees there.");
  // The same order as on the Bridge page: the best route first, Circle's bridge one tap away.
  const viaCircle: Host | undefined = usdc ? { kind: "circle-usdc", chain: p.cctp!, amount: t.amount } : circle ? { kind: "circle-token", token: circle, chain: p.cctp!, amount: t.amount } : undefined;
  const home = viaCircle && !canReach(p) ? { host: viaCircle } : { host: route(circle ?? "USDC"), ...(viaCircle ? { alt: viaCircle } : {}) };
  if (into) {
    if (usdc && into.asset === "USDC" && into.kind === "morpho") return { ...base, gets: "USDC", vault: into, host: { kind: "earn", action: "deposit", asset: "USDC", chain: p.cctp, amount: t.amount, vault: into.key }, note: `Goes to Arc and straight into ${into.name}.` };
    const sameCoin = (circle ?? "USDC") === into.asset;
    return { ...base, gets: into.asset, vault: into, ...(sameCoin ? home : { host: route(into.asset) }), note: `Two steps: first it arrives on Arc as ${into.asset}, then it goes into ${into.name}.${dry(into.asset)}`, next: { asset: into.asset, to: { vault: into } } };
  }
  if (to === "arc" || to === (circle ?? "USDC")) return { ...base, gets: circle ?? "USDC", ...home, note: `Arrives as ${circle ?? "USDC"} on Arc.${dry(circle ?? "USDC")}` };
  return { ...base, gets: to as SwapInto, host: route(to as SwapInto), note: `Arrives as ${to} on Arc.${dry(to as SwapInto)}` };
}

// ---- where everything stands on the panel ----

export interface Spot { x: number; y: number; r: number; side: "left" | "right" | "below" }
export interface Stage { wide: boolean; height: number; arc: Spot; left: Spot[]; right: Spot[] }

/** The height the drawing gets on a wide panel: what is left of the window, within reason. */
export const stageHeight = (free: number) => Math.round(Math.min(500, Math.max(284, free)));

/** Positions for a panel this wide. Wide: networks left, Arc in the middle, places to go right, all growing with the height. Narrow: top to bottom. */
export function stageFor(width: number, tall: number, left: number, right: number): Stage {
  const wide = width >= 820;
  if (wide) {
    const mid = tall / 2 - 4;
    const column = (n: number, near: number, far: number, side: "left" | "right"): Spot[] => Array.from({ length: n }, (_, i) => {
      const gap = (tall - 10) / n, off = i - (n - 1) / 2; // the ones in the middle stand a little further out, so the column follows Arc's rings
      return { x: Math.round(width * (Math.abs(off) * 2 >= n - 1 && n > 1 ? near : far)), y: Math.round(mid + off * gap), r: Math.round(Math.min(44, gap * 0.385)), side };
    });
    return { wide, height: tall, arc: { x: Math.round(width * 0.51), y: Math.round(mid), r: Math.round(Math.min(88, tall * 0.18)), side: "below" }, left: column(left, 0.29, 0.255, "left"), right: column(right, 0.735, 0.77, "right") };
  }
  const row = (n: number, y: number): Spot[] => Array.from({ length: n }, (_, i) => ({ x: Math.round((width * (2 * i + 1)) / (2 * n)), y, r: 27, side: "below" as const }));
  return { wide, height: 460, arc: { x: Math.round(width / 2), y: 198, r: 48, side: "below" }, left: row(left, 34), right: row(right, 350) };
}

/** The line between two spots, as an SVG path. */
export function wire(a: Spot, b: Spot, wide: boolean): string {
  if (wide) { const m = (a.x + b.x) / 2; return `M${a.x} ${a.y} C${m} ${a.y} ${m} ${b.y} ${b.x} ${b.y}`; }
  const m = (a.y + b.y) / 2;
  return `M${a.x} ${a.y} C${a.x} ${m} ${b.x} ${m} ${b.x} ${b.y}`;
}

/** From one network straight to another, without going through Arc: a bow on Arc's side of them. */
export function hop(a: Spot, b: Spot, wide: boolean): string {
  return wide ? `M${a.x} ${a.y} C${a.x + 150} ${a.y} ${b.x + 150} ${b.y} ${b.x} ${b.y}` : `M${a.x} ${a.y} C${a.x} ${a.y + 130} ${b.x} ${b.y + 130} ${b.x} ${b.y}`;
}

/** The spot under the pointer (with some room around it), nearest first. */
export function hit(spots: { key: string; spot: Spot }[], x: number, y: number, room = 30): string | null {
  let best: string | null = null, d = Infinity;
  for (const s of spots) {
    const q = Math.hypot(s.spot.x - x, s.spot.y - y);
    if (q <= s.spot.r + room && q < d) { d = q; best = s.key; }
  }
  return best;
}
