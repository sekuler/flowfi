import { useState, useEffect, useRef } from "react";
import { emptyPositions, loadPositions, type Positions } from "./positions";
import { movesLately, useActivities } from "../activity";
import { freshen } from "./freshBalances";
import { loadOtherChains, type OtherChains } from "./otherChains";
import { afterWhileVisible } from "./whileUsed";

export interface MainnetBalances {
  usdc: string | null;
  eurc?: string | null;
  usyc?: string | null;
  cirbtc?: string | null;
  native?: string | null;
  /** true when the last read of the wallet didn't answer: a null balance then means "unknown", not "loading". */
  failed?: boolean;
}

export type Snap = { date: string; value: number };

// Fixed en-US formatting so numbers read the same ("2.92", "1,234.56") whatever language the browser is set to.
export function money(n: number, digits = 2) {
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "12:40", or "Dec 24, 12:40" when it wasn't today. */
export function clockTime(at: number, now = Date.now()) {
  const d = new Date(at), today = d.toDateString() === new Date(now).toDateString();
  return d.toLocaleString("en-US", { ...(today ? {} : { month: "short", day: "numeric" }), hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "A", "A and B", "A, B and C" */
export const listOf = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export interface Prices { btc: number | null; eur: number | null; usyc: number | null; eth: number | null; /** Dollar prices of the smaller Arc tokens, by symbol. */ tokens: Record<string, number> }

/** Net worth from the parts. Anything held but not priced (or not read) is named in `unknown` instead of counted as 0. */
export function valueOf(balances: MainnetBalances, pos: Positions, prices: Prices) {
  const unknown = new Set<string>(pos.unknown);
  const num = (v: string | null | undefined, name: string) => {
    if (v === null || v === undefined) { if (balances.failed) unknown.add(name); return 0; }
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const priced = (amount: number, price: number | null, name: string) => {
    if (amount === 0) return 0;
    if (price === null) { unknown.add(name); return 0; }
    return amount * price;
  };
  const usdcAmt = num(balances.usdc, "USDC"), eurcAmt = num(balances.eurc, "EURC"), usycAmt = num(balances.usyc, "USYC"), cirbtcAmt = num(balances.cirbtc, "cirBTC");
  // EURC, USYC (a money-market fund share worth more than $1) and cirBTC are priced from their live rates.
  // Arc's native (gas) balance and the ERC-20 USDC balance are the SAME USDC shown two ways, so only the ERC-20 one counts.
  const usdc = usdcAmt;
  const eurc = priced(eurcAmt, prices.eur, "the EURC price");
  const usyc = priced(usycAmt, prices.usyc, "the USYC price");
  const cirbtc = priced(cirbtcAmt, prices.btc, "the cirBTC price");
  const earn = pos.earnUsd + priced(pos.earnEur, prices.eur, "the EURC price");
  const collBtc = priced(pos.collBtc, prices.btc, "the cirBTC price");
  const collEur = priced(pos.collEur, prices.eur, "the EURC price");
  const gateway = pos.gateway.USDC + priced(pos.gateway.EURC, prices.eur, "the EURC price") + priced(pos.gateway.cirBTC, prices.btc, "the cirBTC price");
  const more = Object.entries(pos.tokens).map(([symbol, n]) => ({ symbol, n, value: priced(n, symbol === "WETH" ? prices.eth : prices.tokens[symbol] ?? null, `the ${symbol} price`) }));
  const debt = pos.debtUsd + priced(pos.debtEur, prices.eur, "the EURC price") + priced(pos.debtBtc, prices.btc, "the cirBTC price");
  // What is in the wallet itself on Arc, before Earn, collateral and Gateway.
  const wallet = usdc + eurc + usyc + cirbtc + more.reduce((t, m) => t + m.value, 0);
  // gross = everything owned on Arc and in Gateway; total = gross minus what's borrowed.
  const gross = wallet + earn + collBtc + collEur + gateway;
  return { wallet, usdc, eurc, usyc, cirbtc, more, earn, collBtc, collEur, gateway, debt, gross, total: gross - debt, amounts: { usdcAmt, eurcAmt, usycAmt, cirbtcAmt }, unknown: [...unknown] };
}

/** Where everything is, for the line under the total. The parts add up to the total (what's borrowed is the one minus). */
export interface Part { key: "wallet" | "earn" | "collateral" | "gateway" | "other" | "debt"; label: string; value: number }
export function partsOf(v: ReturnType<typeof valueOf>, other: number | null): Part[] {
  const all: Part[] = [
    { key: "wallet", label: "Wallet on Arc", value: v.wallet },
    { key: "earn", label: "Earn", value: v.earn },
    { key: "collateral", label: "Collateral", value: v.collBtc + v.collEur },
    { key: "gateway", label: "Gateway", value: v.gateway },
    { key: "other", label: "Other chains", value: other ?? 0 },
    { key: "debt", label: "Borrowed", value: -v.debt },
  ];
  return all.filter((p) => Math.abs(p.value) >= 0.005);
}

export interface Holding { label: string; note?: string; amount: string; n: number; value: number | null; color: string }

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

const NO_PRICES: Prices = { btc: null, eur: null, usyc: null, eth: null, tokens: {} };
/** Wait before asking again for a number that didn't arrive: 20 s, 40 s, 80 s, 160 s, then every 5 minutes. */
export const retryDelay = (tries: number) => Math.min(300_000, 20_000 * 2 ** tries);
const OTHER_TRIES = 3;
/** After a move the coins it touched are read again at these moments: a node can be a few seconds behind. */
const REREAD_MS = [0, 5000, 20_000];
/** By then Zerion knows of it too, and can be asked for everything else. */
const ZERION_KNOWS_MS = 100_000;
const OTHER_WAIT_MS = 4000; // the total waits this long for the other chains, so it doesn't jump right after appearing

/** Prices of the tokens in "Trending on Arc" (DexScreener), asked for only when the wallet holds one of them. */
async function trendingPrices(): Promise<Record<string, number>> {
  const r = await fetch("/api/market-analysis?topic=trending", { signal: AbortSignal.timeout(12_000) });
  const rows = r.ok ? ((await r.json()) as { tokens?: { symbol?: unknown; priceUsd?: unknown }[] }).tokens : null;
  return Object.fromEntries((Array.isArray(rows) ? rows : []).filter((t) => typeof t.symbol === "string" && Number(t.priceUsd) > 0).map((t) => [t.symbol as string, Number(t.priceUsd)]));
}

// Shared by Home and Dashboard so both pages always show the same total, parts, chart and 7-day change.
export function usePortfolio(address: string, balances: MainnetBalances) {
  const [series, setSeries] = useState<Snap[]>([]);
  const [prices, setPrices] = useState<{ asked: boolean; p: Prices }>({ asked: false, p: NO_PRICES });
  const [retry, setRetry] = useState(0);
  const [askedAgain, setAskedAgain] = useState(0); // the user pressed Try again

  useEffect(() => {
    let cancelled = false;
    fetch("/api/coingecko-proxy?path=" + encodeURIComponent("/simple/price?ids=bitcoin,euro-coin,hashnote-usyc,ethereum&vs_currencies=usd"), { signal: AbortSignal.timeout(12_000) })
      .then((r) => r.json())
      .then((d) => ({ btc: d?.bitcoin?.usd ?? null, eur: d?.["euro-coin"]?.usd ?? null, usyc: d?.["hashnote-usyc"]?.usd ?? null, eth: d?.ethereum?.usd ?? null, tokens: {} }))
      .catch(() => null)
      // A failed refresh keeps the prices already on screen.
      .then((p) => { if (!cancelled) setPrices((old) => ({ asked: true, p: p ?? old.p })); });
    return () => { cancelled = true; };
  }, [retry]);

  // Earn, borrow and Gateway positions, reloaded whenever the wallet balances refresh.
  const [pos, setPos] = useState<{ of: string; p: Positions; tokens: Record<string, number> } | null>(null);
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    (async () => {
      const p = await loadPositions(address as `0x${string}`);
      const tokens = Object.keys(p.tokens).some((t) => t !== "WETH") ? await trendingPrices().catch(() => ({})) : {};
      if (!cancelled) setPos({ of: address, p, tokens });
    })();
    return () => { cancelled = true; };
  }, [address, balances.usdc, retry]);
  const positions = pos?.of === address ? pos.p : null; // never the previous account's

  // The other chains come from Zerion and can take a few seconds. Without them the total still shows, and says what's missing.
  const [other, setOther] = useState<{ of: string; data: OtherChains | null; waited: boolean } | null>(null);
  const [otherTry, setOtherTry] = useState(0);
  const [afterMove, setAfterMove] = useState(0);
  const newest = useRef<{ of: string; data: OtherChains } | null>(null);
  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    const waited = setTimeout(() => { if (!cancelled) setOther((o) => (o?.of === address ? o : { of: address, data: null, waited: true })); }, OTHER_WAIT_MS);
    loadOtherChains(address, askedAgain > 0 || afterMove > 0).then((d) => freshen(address, d)).catch(() => null).then((data) => {
      clearTimeout(waited);
      if (cancelled) return;
      if (data) newest.current = { of: address, data };
      setOther({ of: address, data, waited: false });
    });
    return () => { cancelled = true; clearTimeout(waited); };
    // Its own counter and not `retry`: the automatic retries of a missing Arc number must not spend Zerion's daily allowance.
  }, [address, askedAgain, otherTry, afterMove]);
  // Something was sent or has arrived, on this page or on another one: what it touched is read from the network at once.
  const moved = movesLately(useActivities(address));
  useEffect(() => {
    if (!address || !moved) return;
    let cancelled = false;
    const read = async () => {
      const last = newest.current;
      if (last?.of !== address) return; // still loading: that answer is read again as well
      const data = await freshen(address, last.data);
      if (cancelled || newest.current !== last || data === last.data) return;
      newest.current = { of: address, data };
      setOther({ of: address, data, waited: false });
    };
    const timers = REREAD_MS.map((ms) => setTimeout(read, ms));
    const stop = afterWhileVisible(() => setAfterMove((n) => n + 1), ZERION_KNOWS_MS);
    return () => { cancelled = true; timers.forEach(clearTimeout); stop(); };
  }, [address, moved]);
  const otherHere = other?.of === address ? other : null;
  const otherChains = otherHere?.data ?? null;
  // No answer, or only the last known one: asked again after 1, 2 and 4 minutes, then left to Try again.
  const otherOld = !!otherHere && !otherHere.waited && (!otherChains || otherChains.asOf !== undefined);
  useEffect(() => {
    if (!otherOld || otherTry >= OTHER_TRIES) return;
    return afterWhileVisible(() => setOtherTry((n) => n + 1), 60_000 * 2 ** otherTry);
  }, [otherOld, otherTry]);
  const otherLoading = !otherHere || otherHere.waited;

  const walletRead = balances.usdc !== null || !!balances.failed;
  /** Nothing left to wait for: from here a missing number is missing, not late. */
  const settled = walletRead && positions !== null && prices.asked;
  const v = valueOf(balances, positions ?? emptyPositions(), { ...prices.p, tokens: pos?.of === address ? pos.tokens : {} });
  const { total, gross } = v;
  const unknown = settled ? v.unknown : [];
  const complete = settled && unknown.length === 0;
  // Something didn't answer: ask again on our own, without the user having to reload the page. Less and less often, so a
  // source that stays away (or is blocked in this browser) isn't asked three times a minute for hours.
  const incomplete = settled && !complete;
  const tries = useRef(0);
  useEffect(() => { if (complete) tries.current = 0; }, [complete]);
  useEffect(() => { tries.current = 0; }, [address, askedAgain]);
  useEffect(() => {
    if (!incomplete) return;
    return afterWhileVisible(() => { tries.current += 1; setRetry((n) => n + 1); }, retryDelay(tries.current));
  }, [incomplete, pos, prices]);

  // Daily snapshots of net worth, recorded in this browser (there is no historical balance API). Only a complete figure
  // is saved: a day when something couldn't be read would otherwise show up as a loss in the chart.
  // "v2": the older list also holds days saved before Earn and Gateway had been read, or without them. Compared with a
  // complete figure those would show up as a gain that never happened, so they aren't used any more.
  const seriesKey = `flowfi-portfolio-series-v2-${address}`;
  useEffect(() => {
    if (!address) return;
    let saved: Snap[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(seriesKey) ?? "[]");
      if (Array.isArray(parsed)) saved = parsed.filter((p) => p && typeof p.date === "string" && typeof p.value === "number");
    } catch { /* ignore */ }
    if (complete && total > 0) {
      const today = todayKey();
      const last = saved[saved.length - 1];
      if (last && last.date === today) last.value = total;
      else saved.push({ date: today, value: total });
      saved = saved.slice(-60);
      try { localStorage.setItem(seriesKey, JSON.stringify(saved)); } catch { /* ignore */ }
    }
    setSeries(saved);
  }, [address, total, complete, seriesKey]);

  const chartPoints = series.slice(-30).map((p) => p.value);
  const hasChart = chartPoints.length >= 2;
  // "7-day change" compares against the newest snapshot that is at least 7 days old. It is a balance
  // change, so deposits and withdrawals count too, not only price movement. That is why it is shown in
  // dollars and not as a percentage, which would read like a return.
  // Day granularity, so computing it once when the hook mounts is enough.
  const [cutoff] = useState(() => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10));
  const ref = [...series].reverse().find((p) => p.date <= cutoff);
  const change = complete && ref && ref.value > 0 && total > 0 ? { abs: total - ref.value } : null;

  const p = positions ?? emptyPositions();
  const { usdcAmt, eurcAmt, usycAmt, cirbtcAmt } = v.amounts;
  const distribution = [
    { label: "USDC", value: v.usdc, color: "#3B82F6" },
    { label: "EURC", value: v.eurc, color: "#22C55E" },
    { label: "USYC", value: v.usyc, color: "#F59E0B" },
    { label: "cirBTC", value: v.cirbtc, color: "#C2410C" },
    ...v.more.map((m) => ({ label: m.symbol, value: m.value, color: "#7C5CF6" })),
    { label: "Earn", value: v.earn, color: "#6366F1" },
    { label: "cirBTC collateral", value: v.collBtc, color: "#9A3412" },
    { label: "EURC collateral", value: v.collEur, color: "#15803D" },
    { label: "Gateway", value: v.gateway, color: "#0EA5E9" },
  ].filter((d) => d.value > 0 || d.label === "cirBTC").sort((a, b) => b.value - a.value); // cirBTC is always listed, even at 0
  const top = distribution[0];
  const topPct = top && gross > 0 ? (top.value / gross) * 100 : 0;

  const { eur, btc, usyc } = prices.p;
  const btcText = (n: number) => (n < 0.000001 ? "<0.000001" : n.toFixed(6).replace(/\.?0+$/, ""));
  const read = (b: string | null | undefined) => b !== null && b !== undefined;
  // Everything the wallet holds, including tokens whose dollar value isn't known right now (value = null).
  const holdings: Holding[] = [
    { label: "USDC", amount: balances.usdc ?? "—", n: usdcAmt, value: read(balances.usdc) ? v.usdc : null, color: "#3B82F6" },
    { label: "EURC", amount: balances.eurc ?? "—", n: eurcAmt, value: eur !== null && read(balances.eurc) ? v.eurc : null, color: "#22C55E" },
    { label: "USYC", amount: balances.usyc ?? "—", n: usycAmt, value: usyc !== null && read(balances.usyc) ? v.usyc : null, color: "#F59E0B" },
    { label: "cirBTC", amount: balances.cirbtc ?? "—", n: cirbtcAmt, value: btc !== null && read(balances.cirbtc) ? v.cirbtc : null, color: "#C2410C" },
    ...v.more.map((m) => ({ label: m.symbol, amount: String(m.n), n: m.n, value: (m.symbol === "WETH" ? prices.p.eth : pos?.tokens[m.symbol] ?? null) !== null ? m.value : null, color: "#7C5CF6" })),
    // What the user put into Earn, posted as collateral or moved to Gateway is still theirs, so it is listed too, with where it is.
    { label: "USDC", note: "In Earn", amount: String(p.earnUsd), n: p.earnUsd, value: p.earnUsd, color: "#6366F1" },
    { label: "EURC", note: "In Earn", amount: String(p.earnEur), n: p.earnEur, value: eur !== null ? p.earnEur * eur : null, color: "#6366F1" },
    { label: "cirBTC", note: "Borrow collateral", amount: btcText(p.collBtc), n: p.collBtc, value: btc !== null ? v.collBtc : null, color: "#9A3412" },
    { label: "EURC", note: "Borrow collateral", amount: String(p.collEur), n: p.collEur, value: eur !== null ? v.collEur : null, color: "#15803D" },
    { label: "USDC", note: "In Gateway", amount: String(p.gateway.USDC), n: p.gateway.USDC, value: p.gateway.USDC, color: "#0EA5E9" },
    { label: "EURC", note: "In Gateway", amount: String(p.gateway.EURC), n: p.gateway.EURC, value: eur !== null ? p.gateway.EURC * eur : null, color: "#0EA5E9" },
    { label: "cirBTC", note: "In Gateway", amount: btcText(p.gateway.cirBTC), n: p.gateway.cirBTC, value: btc !== null ? p.gateway.cirBTC * btc : null, color: "#0EA5E9" },
  ].filter((h) => h.n > 0 || (h.label === "cirBTC" && !h.note)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)); // wallet cirBTC is always listed, even at 0

  return {
    /** Everything: Arc, Gateway and the other chains (when known), minus loans. */
    total: total + (otherChains?.other ?? 0),
    parts: partsOf(v, otherChains?.other ?? null),
    otherChains, otherLoading,
    /** Own reads are in and the other chains are too, or have been waited for long enough. */
    ready: settled && otherHere !== null,
    /** What to name as missing from the total. `unknown` alone is what couldn't be read on Arc and in Gateway. */
    missing: settled && !otherLoading && !otherChains ? [...unknown, "other chains"] : unknown,
    gross, debt: v.debt, cirbtcAmt, eurcAmt, holdings, distribution, top, topPct, chartPoints, hasChart, change,
    settled, unknown, retry: () => { setRetry((n) => n + 1); setAskedAgain((n) => n + 1); setOtherTry(0); },
  };
}
