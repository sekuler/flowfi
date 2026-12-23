import { chainOf } from "../live/flowData";

// Data layer of the Flow Print: reads /api/print, cuts out the 100 days being drawn, and finds the moments worth naming.
// No drawing here (printRenderer.ts) and no React (FlowPrint.tsx).

/** Same order as KINDS in api/_lib/print.js (checked by printApi.test.ts). */
export const KINDS = ["arrived", "received", "swap", "earn", "borrow", "gateway", "sent", "left", "other"] as const;
export type Kind = (typeof KINDS)[number];

export interface Move {
  t: number; // seconds
  kind: Kind;
  size: number; // 0..1, how big the mark is; never an amount
  domain: number | null; // the other chain, when it's known
}
export interface PrintData {
  address: string | null; // null for the built-in example
  sent: number; // transactions this wallet has signed on Arc, ever
  partial: boolean; // very busy wallet: drawn from its first few thousand movements
  moves: Move[];
}

export const DAY = 86_400;
export const DAYS = 100;
/** Arc Mainnet opened on September 16, 2026 (UTC); its first 100 days end on December 24. */
export const ARC_OPENED = Date.UTC(2026, 8, 16) / 1000;
export type Span = "first" | "last";
/** The 100 days being drawn. "first" never changes again once it is over; "last" ends today. */
export function windowOf(span: Span, now: number): { from: number; to: number } {
  if (span === "first") return { from: ARC_OPENED, to: ARC_OPENED + DAYS * DAY };
  const to = Math.max(ARC_OPENED + DAYS * DAY, (Math.floor(now / DAY) + 1) * DAY);
  return { from: to - DAYS * DAY, to };
}
/** How many of the 100 days have begun. */
export const daysBegun = (w: { from: number; to: number }, now: number) => Math.min(DAYS, Math.max(0, Math.floor((now - w.from) / DAY) + 1));

export function parsePrint(body: unknown): PrintData | null {
  const b = body as { v?: unknown; address?: unknown; sent?: unknown; partial?: unknown; moves?: unknown } | null;
  if (!b || b.v !== 1 || !Array.isArray(b.moves)) return null;
  const moves: Move[] = [];
  for (const r of b.moves) {
    if (!Array.isArray(r)) continue;
    const [t, k, s, d] = r as unknown[];
    const kind = typeof k === "number" ? KINDS[k] : undefined;
    if (typeof t !== "number" || !Number.isFinite(t) || !kind || typeof s !== "number" || !Number.isFinite(s)) continue;
    moves.push({ t, kind, size: Math.min(1, Math.max(0, s / 20)), domain: typeof d === "number" && Number.isInteger(d) && d >= 0 ? d : null });
  }
  moves.sort((x, y) => x.t - y.t);
  return {
    address: typeof b.address === "string" && /^0x[0-9a-f]{40}$/.test(b.address) ? b.address : null,
    sent: typeof b.sent === "number" && b.sent >= 0 ? Math.floor(b.sent) : 0,
    partial: b.partial === true,
    moves,
  };
}

export interface Moment { t: number; day: number; text: string }
export interface Story {
  from: number;
  to: number;
  moves: Move[];
  firstDay: number | null; // 1..100
  activeDays: number;
  /** Chains native tokens came from, the most used first. */
  sources: string[];
  counts: Record<Kind, number>;
  moments: Moment[];
}

const dayOf = (t: number, from: number) => Math.floor((t - from) / DAY) + 1;
export const dateText = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const FIRSTS: [Kind[], (m: Move) => string][] = [
  [["arrived"], (m) => (m.domain !== null ? `First arrival from ${chainOf(m.domain).name}` : "First arrival from another chain")],
  [["received"], () => "First tokens received"],
  [["swap"], () => "First swap"],
  [["earn"], () => "First deposit into a vault"],
  [["borrow"], () => "First move on a lending market"],
  [["gateway"], () => "First use of Circle Gateway"],
  [["sent"], () => "First payment sent"],
  [["left"], (m) => (m.domain !== null ? `First trip out, to ${chainOf(m.domain).name}` : "First trip to another chain")],
];
const MOMENTS_MAX = 7;

export function storyOf(data: PrintData, w: { from: number; to: number }): Story {
  const moves = data.moves.filter((m) => m.t >= w.from && m.t < w.to);
  const counts = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
  const perDay = new Map<number, number>();
  const chains = new Map<number, number>();
  for (const m of moves) {
    counts[m.kind]++;
    const d = dayOf(m.t, w.from);
    perDay.set(d, (perDay.get(d) ?? 0) + 1);
    if (m.kind !== "left" && m.domain !== null) chains.set(m.domain, (chains.get(m.domain) ?? 0) + 1);
  }

  const found: Moment[] = [];
  for (const [kinds, text] of FIRSTS) {
    const m = moves.find((x) => kinds.includes(x.kind));
    if (m) found.push({ t: m.t, day: dayOf(m.t, w.from), text: text(m) });
  }
  // The busiest day gets a line of its own when it really stands out.
  const [busyDay, busy] = [...perDay.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  if (busy >= 5) found.push({ t: w.from + (busyDay - 1) * DAY + DAY / 2, day: busyDay, text: `Busiest day: ${busy} transactions` });
  // One line per day, naming at most two things, in the order of the list above (arriving on Arc comes before all else).
  const byDay = new Map<number, Moment[]>();
  for (const m of found) byDay.set(m.day, [...(byDay.get(m.day) ?? []), m].slice(0, 2));
  const moments = [...byDay.values()].sort((a, b) => a[0].day - b[0].day).slice(0, MOMENTS_MAX)
    .map(([a, b]) => (b ? { ...a, text: `${a.text}, ${b.text.charAt(0).toLowerCase()}${b.text.slice(1)}` } : a));

  return {
    ...w, moves, counts, moments,
    firstDay: moves.length ? dayOf(moves[0].t, w.from) : null,
    activeDays: perDay.size,
    sources: [...chains.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => chainOf(d).name),
  };
}

export interface Pace { ms: number; at(ms: number): number }
/**
 * How the drawing is timed: quiet days go by quickly, busy ones take longer and a day with a moment waits long enough to be
 * read. `until` is where it stops (0..1), so a period that isn't over yet stops at today.
 */
export function paceOf(story: Story, until: number): Pace {
  const days = Math.max(1, Math.round(until * DAYS));
  const cost = new Array<number>(days).fill(1);
  for (const m of story.moves) { const d = dayOf(m.t, story.from) - 1; if (d < days) cost[d] = Math.min(3, cost[d] + 0.35); }
  for (const m of story.moments) if (m.day <= days) cost[m.day - 1] += 14;
  const total = cost.reduce((a, b) => a + b, 0);
  const ms = Math.min(15_000, 4200 + total * 48);
  const ends: number[] = [];
  let sum = 0;
  for (const c of cost) ends.push((sum += c) / total);
  return {
    ms,
    at(now) {
      const share = Math.min(1, Math.max(0, now / ms));
      const i = ends.findIndex((e) => share <= e);
      if (share >= 1 || i < 0) return until;
      const start = i ? ends[i - 1] : 0;
      return Math.min(until, (i + (share - start) / (ends[i] - start)) / DAYS);
    },
  };
}

/** "Base", "Base and Sui", "Base, Sui and 3 more" */
export function chainsText(names: string[], max = 3): string {
  if (names.length <= 1) return names.join("");
  if (names.length <= max) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max - 1).join(", ")} and ${names.length - max + 1} more`;
}

/** Stable random numbers from an address: the same wallet always gets the same shape. */
export function seeded(text: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
