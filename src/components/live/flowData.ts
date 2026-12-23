import { SOURCE_CHAINS } from "../cctpSourceChains";

// Data layer of the FlowFi Live map: chain names, reading /api/flows, and the maths behind the replay and the
// layout. No drawing here (LiveCanvas.tsx) and no React (FlowFiLive.tsx).

export interface FlowChain {
  domain: number;
  name: string;
  logo?: string;
  /** Key FlowFi's Bridge understands as a source, when it can prefill it. */
  bridgeKey?: string;
}

export interface Flow {
  t: number; // seconds
  out: boolean; // leaving Arc
  domain: number; // the other chain
  usd: number;
  tx?: string;
}

export interface DayFlows { from: number; to: number; events: Flow[] }
export interface LiveFlows { at: number; events: Flow[] }

const icon = (key: string) => `https://icons.llamao.fi/icons/chains/rsz_${key}.jpg`;

// Circle's CCTP domain numbers (developers.circle.com/cctp/concepts/supported-chains-and-domains, read Dec 23, 2026).
// Chains the Bridge page supports come from its own list, so names and logos match everywhere.
const OTHER_CHAINS: FlowChain[] = [
  { domain: 5, name: "Solana", logo: icon("solana") },
  { domain: 8, name: "Sui", logo: icon("sui"), bridgeKey: "sui" },
  { domain: 9, name: "Aptos", logo: icon("aptos") },
  { domain: 25, name: "Starknet" },
  { domain: 27, name: "Stellar", logo: icon("stellar") },
  { domain: 28, name: "EDGE" },
  { domain: 29, name: "Injective", logo: icon("injective") },
  { domain: 31, name: "Pharos", logo: icon("pharos") },
  { domain: 32, name: "Cronos", logo: icon("cronos") },
  { domain: 33, name: "Plasma", logo: icon("plasma") },
  { domain: 37, name: "X Layer", logo: icon("x-layer") },
];
const CHAINS = new Map<number, FlowChain>([
  ...SOURCE_CHAINS.map((c): [number, FlowChain] => [c.domain, { domain: c.domain, name: c.name, logo: c.logo, bridgeKey: c.key }]),
  ...OTHER_CHAINS.map((c): [number, FlowChain] => [c.domain, c]),
]);
export const chainOf = (domain: number): FlowChain => CHAINS.get(domain) ?? { domain, name: `Chain ${domain}` };

const TX = /^0x[0-9a-fA-F]{64}$/;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One transfer from either answer shape; null when anything about it is off, so a bad row can't break the map. */
function toFlow(t: unknown, domain: unknown, usd: unknown, out: unknown, tx: unknown): Flow | null {
  if (!isNum(t) || !isNum(domain) || !Number.isInteger(domain) || domain < 0 || !isNum(usd) || usd <= 0) return null;
  return { t, domain, usd, out: out === true || out === 1, ...(typeof tx === "string" && TX.test(tx) ? { tx } : {}) };
}

export function parseDay(body: unknown): DayFlows | null {
  const b = body as { ready?: unknown; from?: unknown; to?: unknown; events?: unknown } | null;
  if (!b || b.ready !== true || !isNum(b.from) || !isNum(b.to) || b.to <= b.from || !Array.isArray(b.events)) return null;
  const events = b.events
    .map((r) => (Array.isArray(r) ? toFlow(r[0], r[1], r[2], r[3], r[4]) : null))
    .filter((e): e is Flow => e !== null)
    .sort((x, y) => x.t - y.t);
  return { from: b.from, to: b.to, events };
}

export function parseLive(body: unknown): LiveFlows | null {
  const b = body as { at?: unknown; events?: unknown } | null;
  if (!b || !isNum(b.at) || !Array.isArray(b.events)) return null;
  const events = b.events
    .map((e) => (e && typeof e === "object" ? toFlow(e.t, e.d, e.usd, e.out, e.tx) : null))
    .filter((e): e is Flow => e !== null)
    .sort((x, y) => x.t - y.t);
  return { at: b.at, events };
}

/** Same transfer seen again? One transaction can hold several, so the amount and direction count too. */
export const flowKey = (f: Flow) => `${f.tx ?? ""}:${f.t}:${f.domain}:${f.out ? 1 : 0}:${f.usd}`;

export interface Totals { arrived: number; left: number; arrivals: number; departures: number }
export interface ChainTotals extends Totals { chain: FlowChain }

const zero = (): Totals => ({ arrived: 0, left: 0, arrivals: 0, departures: 0 });
export function addTo(total: Totals, f: Flow): void {
  if (f.out) { total.left += f.usd; total.departures++; } else { total.arrived += f.usd; total.arrivals++; }
}
export function totalsOf(events: Flow[]): Totals {
  const t = zero();
  for (const e of events) addTo(t, e);
  return t;
}
/** Per chain, the one that sent the most to Arc first. */
export function byChain(events: Flow[]): ChainTotals[] {
  const m = new Map<number, ChainTotals>();
  for (const e of events) {
    let c = m.get(e.domain);
    if (!c) m.set(e.domain, (c = { ...zero(), chain: chainOf(e.domain) }));
    addTo(c, e);
  }
  return [...m.values()].sort((a, b) => b.arrived - a.arrived || b.left - a.left);
}

/** Index of the first event later than `t` (events sorted by time). */
export function indexAfter(events: Flow[], t: number): number {
  let lo = 0, hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].t <= t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export interface Spot { x: number; y: number }
/**
 * Places chains around Arc on an ellipse. The list arrives biggest first; neighbours in the list are put on
 * opposite sides, so the busiest chains don't end up crowded together.
 */
export function layout(count: number, width: number, height: number, pad: number): { center: Spot; spots: Spot[] } {
  const center = { x: width / 2, y: height / 2 };
  const rx = Math.max(0, width / 2 - pad), ry = Math.max(0, height / 2 - pad);
  const step = count > 0 ? (Math.PI * 2) / count : 0;
  const half = Math.ceil(count / 2);
  const spots = Array.from({ length: count }, (_, i) => {
    const slot = i % 2 === 0 ? i / 2 : half + (i - 1) / 2;
    const a = -Math.PI / 2 + step * (slot + 0.5);
    return { x: center.x + rx * Math.cos(a), y: center.y + ry * Math.sin(a) };
  });
  return { center, spots };
}

/** Dot radius for an amount: $1 is a speck, $1M is unmissable, everything between grows steadily. */
export const sizeOf = (usd: number) => 1.1 + 5.4 * Math.min(1, Math.max(0, Math.log10(Math.max(1, usd)) / 6)) ** 2;

export function formatUsd(n: number): string {
  if (n > 0 && n < 1) return "<$1";
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
export function shortUsd(n: number): string {
  if (n >= 999_500) return `$${trim(n / 1e6)}M`;
  if (n >= 1000) return `$${trim(n / 1000)}K`;
  return formatUsd(n);
}
const trim = (v: number) => String(Number(v.toFixed(v < 100 ? 1 : 0)));

export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}
