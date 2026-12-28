import { useEffect, useState } from "react";
import { showToast } from "./toast";

// What the wallet has on its way and what it finished lately: the list behind the bell. The transfer screens write a line
// here the moment the wallet has sent something, and activityWatch.ts follows it until it has arrived, also when the
// screen was left or the page was reloaded. Only this browser keeps it. It is a picture of what happens: nothing here
// builds, signs or delays a transaction, and nothing throws.

/** How to find out where something is (see activityWatch.ts). */
export type Follow =
  | { by: "circle"; domain: number; tx: string; /** The last step on Arc is signed by the user. */ sign?: boolean }
  | { by: "relay"; path: string }
  | { by: "eco"; intent: string }
  | { by: "lifi"; tx: string; /** This wasn't the route's last transaction. */ more?: boolean }
  | { by: "gateway"; id: string }
  | { by: "gateway-in"; token: string; domain: number; want: number; until: number }
  | { by: "chain"; chainId: number; tx: string };

/** sent = left the wallet, confirmed = only the arrival is missing, sign = the user has to finish it, stuck = needs a look,
 *  arrived and ended (over, but not delivered: refunded or failed) are final. */
export type Stage = "sent" | "confirmed" | "sign" | "stuck" | "arrived" | "ended";
export type Where = { tab: "mainnetbridge" | "mainnetswap" | "morphomainnet" | "gatewaymainnet" | "home"; /** Bridge tab, or the vault's key. */ part?: string };

/** A coin whose balance a transfer changes on a network other than Arc. `address` null = the network's own coin. */
export interface Touched { chainId: number; address: string | null; symbol: string; decimals: number; /** Dollars for one. */ price?: number; /** The network's name and picture. */ name?: string; icon?: string }

export interface Activity {
  id: string;
  kind: "transfer" | "earn" | "swap" | "send" | "gateway" | "gateway-in" | "loan";
  title: string;
  symbol: string;
  /** The token's picture, for tokens FlowFi has none of its own for. */
  logo?: string;
  from?: string;
  to?: string;
  via?: string;
  /** How long it usually takes, in words. */
  about?: string;
  stage: Stage;
  at: number;
  end?: number;
  note?: string;
  src?: string;
  dst?: string;
  follow?: Follow;
  open?: Where;
  /** So the balances shown afterwards can be read from the network itself (freshBalances.ts). */
  touched?: Touched[];
}

const KEEP_DONE = 20;
const DAY = 24 * 3600_000;
const KEEP_DONE_MS = 7 * DAY, KEEP_OPEN_MS = 30 * DAY;
const keyOf = (owner: string) => `flowfi-activity-${owner.toLowerCase()}`;
const seenKey = (owner: string) => `${keyOf(owner)}-seen`;
const EVENT = "flowfi:activity";
const STAGES: readonly string[] = ["sent", "confirmed", "sign", "stuck", "arrived", "ended"];

export const isOver = (a: Activity) => a.stage === "arrived" || a.stage === "ended";
export const needsUser = (a: Activity) => a.stage === "sign" || a.stage === "stuck";

const valid = (a: unknown): a is Activity => {
  const x = a as Activity | null;
  return !!x && typeof x.id === "string" && typeof x.title === "string" && typeof x.at === "number" && STAGES.includes(x.stage);
};

export function readActivities(owner: string, now = Date.now()): Activity[] {
  let all: Activity[] = [];
  try {
    const d = JSON.parse(localStorage.getItem(keyOf(owner)) ?? "[]");
    if (Array.isArray(d)) all = d.filter(valid);
  } catch { /* unreadable: start empty */ }
  return all.filter((a) => now - (a.end ?? a.at) < (isOver(a) ? KEEP_DONE_MS : KEEP_OPEN_MS));
}

let movedAt = 0;
/** When something was last sent or arrived. A balance read before that is out of date, however new it is. */
export const lastMoveAt = () => movedAt;

function write(owner: string, list: Activity[]) {
  movedAt = Date.now();
  const sorted = [...list].sort((a, b) => b.at - a.at);
  const done = sorted.filter(isOver).slice(0, KEEP_DONE);
  try { localStorage.setItem(keyOf(owner), JSON.stringify(sorted.filter((a) => !isOver(a) || done.includes(a)))); } catch { /* only the list is lost */ }
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* no window in tests */ }
}

/** Adds a line, or updates the one with the same id. What is already over stays as it is. */
export function noteActivity(owner: string, a: Omit<Activity, "at" | "stage"> & { at?: number; stage?: Stage }) {
  if (!owner || !a.id) return;
  const list = readActivities(owner), old = list.find((x) => x.id === a.id);
  if (old && isOver(old)) return;
  const stage = a.stage ?? old?.stage ?? "sent";
  const next: Activity = { ...old, ...a, at: old?.at ?? a.at ?? Date.now(), stage, ...(stage === "arrived" || stage === "ended" ? { end: Date.now() } : {}) };
  if (old && JSON.stringify(old) === JSON.stringify(next)) return;
  write(owner, [next, ...list.filter((x) => x.id !== a.id)]);
}

/** A transaction on Arc: over within a second or two. */
export const noteArcTx = (owner: string, tx: string, a: Pick<Activity, "kind" | "title" | "symbol" | "via" | "open">) =>
  noteActivity(owner, { ...a, id: tx, from: "Arc", src: `https://arc.etherscan.io/tx/${tx}`, follow: { by: "chain", chainId: 5042, tx } });

/** Gateway credits a deposit without an id for it: it's there when the balance has grown by it. */
export function noteGatewayDeposit(owner: string, d: { id: string; amount: string; token: string; from: string; domain: number; baseline: number; until: number; about: string; touched?: Touched[] }) {
  // An earlier deposit from the same chain that isn't credited yet comes first.
  const ahead = readActivities(owner).flatMap((a) => (!isOver(a) && a.follow?.by === "gateway-in" && a.follow.token === d.token && a.follow.domain === d.domain ? [a.follow.want] : []));
  noteActivity(owner, {
    id: d.id, kind: "gateway-in", title: `${shortAmount(d.amount)} ${d.token}`, symbol: d.token, from: d.from, to: "your Gateway balance", via: "Circle Gateway", about: d.about,
    follow: { by: "gateway-in", token: d.token, domain: d.domain, want: Math.max(d.baseline, ...ahead) + Number(d.amount) * 0.99, until: d.until }, open: { tab: "gatewaymainnet" }, ...(d.touched ? { touched: d.touched } : {}),
  });
}

const LATELY_MS = 15 * 60_000;
const isTouched = (t: unknown): t is Touched => {
  const x = t as Touched | null;
  return !!x && Number.isSafeInteger(x.chainId) && Number.isSafeInteger(x.decimals) && x.decimals >= 0 && x.decimals <= 36 && typeof x.symbol === "string" && (x.address === null || /^0x[0-9a-fA-F]{40}$/.test(String(x.address)));
};
/** The coins of what was sent or arrived in the last quarter of an hour, each once. */
export function touchedLately(list: Activity[], now = Date.now()): Touched[] {
  const out = new Map<string, Touched>();
  for (const a of list) if (now - (a.end ?? a.at) < LATELY_MS && Array.isArray(a.touched)) for (const t of a.touched) if (isTouched(t)) { const k = `${t.chainId}:${t.address?.toLowerCase()}`; if (!out.has(k)) out.set(k, t); }
  return [...out.values()];
}
/** Changes when one of them is sent or arrives. Empty when there is none. */
export const movesLately = (list: Activity[], now = Date.now()) => list.filter((a) => now - (a.end ?? a.at) < LATELY_MS && a.touched?.length).map((a) => `${a.id}:${isOver(a) ? "over" : "way"}`).join();

/** Moves a line on. A final stage is never taken back, and an arrival is announced once. */
export function moveActivity(owner: string, id: string, to: Partial<Pick<Activity, "stage" | "note" | "dst" | "title">>) {
  const list = readActivities(owner), a = list.find((x) => x.id === id);
  if (!a || isOver(a)) return;
  const next: Activity = { ...a, ...to, ...(to.dst ? {} : { dst: a.dst }) };
  if (to.stage && to.stage !== a.stage && !to.note) delete next.note;
  if (isOver(next)) next.end = Date.now();
  if (JSON.stringify(next) === JSON.stringify(a)) return;
  write(owner, list.map((x) => (x.id === id ? next : x)));
  if (next.stage === "arrived" && travels(next)) showToast(`${next.title} arrived ${next.kind === "earn" || next.kind === "gateway-in" ? "in" : "on"} ${next.to}`, "success");
}

export const arriveActivity = (owner: string, id: string, dst?: string) => moveActivity(owner, id, { stage: "arrived", ...(dst ? { dst } : {}) });

/** Nothing was sent after all, or the user put it aside. */
export function dropActivity(owner: string, id: string) {
  const list = readActivities(owner), a = list.find((x) => x.id === id);
  if (a && !isOver(a)) write(owner, list.filter((x) => x.id !== id));
}

/** Taken off the list by the user, whatever its stage. */
export const removeActivity = (owner: string, id: string) => write(owner, readActivities(owner).filter((x) => x.id !== id));
export const clearFinished = (owner: string) => write(owner, readActivities(owner).filter((a) => !isOver(a)));

/** The wallet sped the transaction up: the same transfer under a new hash. */
export function renameActivity(owner: string, id: string, to: string) {
  const list = readActivities(owner), a = list.find((x) => x.id === id);
  if (!a || id === to) return;
  const swap = (s?: string) => s?.replace(id, to);
  write(owner, list.map((x) => (x === a ? { ...a, id: to, src: swap(a.src), ...(a.follow && "tx" in a.follow ? { follow: { ...a.follow, tx: to } } : {}) } : x)));
}

/** Goes from one place to another, so its arrival is news (a swap or a payment on Arc is over within a second). */
export const travels = (a: Activity) => a.kind === "transfer" || a.kind === "gateway" || a.kind === "gateway-in" || (a.kind === "earn" && !!a.to); // on Arc itself a deposit has no way to go

export function useActivities(owner?: string): Activity[] {
  const [list, setList] = useState<Activity[]>(() => (owner ? readActivities(owner) : []));
  useEffect(() => {
    const load = () => setList(owner ? readActivities(owner) : []);
    const other = (e: StorageEvent) => { if (!e.key || (owner && e.key === keyOf(owner))) load(); }; // another tab
    load();
    window.addEventListener(EVENT, load);
    window.addEventListener("storage", other);
    return () => { window.removeEventListener(EVENT, load); window.removeEventListener("storage", other); };
  }, [owner]);
  return list;
}

/** For a transfer screen that shows an unfinished transfer: its line once it has arrived, else null. */
export function useArrived(owner: string | undefined, id: string | null | undefined): Activity | null {
  const list = useActivities(owner);
  return (id && list.find((a) => a.id === id && a.stage === "arrived")) || null;
}
export const hasArrived = (owner: string, id: string) => readActivities(owner).some((a) => a.id === id && a.stage === "arrived");

export const lastSeen = (owner: string): number => { try { return Number(localStorage.getItem(seenKey(owner))) || 0; } catch { return 0; } };
export const markSeen = (owner: string) => { try { localStorage.setItem(seenKey(owner), String(Date.now())); } catch { /* the dot stays */ } };

// ---------- from the bell to the screen that sent it ----------

const OPEN_KEY = "flowfi-open", OPEN_EVENT = "flowfi:open";
export function askOpen(w: Where) {
  try { sessionStorage.setItem(OPEN_KEY, JSON.stringify(w)); } catch { /* the page still opens, on its first tab */ }
  window.dispatchEvent(new Event(OPEN_EVENT));
}
/** For a page: told which part of it to show, when it opens and while it is open. null: this copy of the page isn't meant. */
export function useOpened(tab: Where["tab"] | null, show: (part: string) => void) {
  useEffect(() => {
    if (!tab) return;
    const take = () => {
      try {
        const w = JSON.parse(sessionStorage.getItem(OPEN_KEY) ?? "null") as Where | null;
        if (w?.tab !== tab) return;
        sessionStorage.removeItem(OPEN_KEY);
        if (typeof w.part === "string") show(w.part);
      } catch { /* nothing was asked */ }
    };
    take();
    window.addEventListener(OPEN_EVENT, take);
    return () => window.removeEventListener(OPEN_EVENT, take);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---------- words ----------

/** The three stations of a journey, or null for something that happens in one place. */
export function stationsOf(a: Activity): [string, string, string] | null {
  if (!travels(a) || !a.from || !a.to) return null;
  if (a.kind === "gateway-in") return [`Sent from ${a.from}`, a.follow?.by === "circle" ? "Circle confirms" : "Gateway confirms", "In your Gateway balance"];
  const carrier = a.via?.startsWith("Circle") || a.kind === "gateway" ? "Circle" : a.via ?? "The route";
  return [`Sent from ${a.from}`, a.follow?.by === "circle" ? "Circle confirms" : `${carrier} delivers`, `${a.kind === "earn" ? "In" : "On"} ${a.to}`];
}
/** How many stations are behind it. */
export const passed = (a: Activity) => (a.stage === "arrived" ? 3 : a.stage === "confirmed" || a.stage === "sign" ? 2 : 1);

export function lineOf(a: Activity): string {
  if (a.note) return a.note;
  if (a.stage === "sign") return "Circle has confirmed it. One signature on Arc is left.";
  if (a.stage === "stuck") return "It takes longer than usual. Open it to see what can be done.";
  if (a.stage === "confirmed") return `Arriving ${a.kind === "earn" || a.kind === "gateway-in" ? "in" : "on"} ${a.to ?? "Arc"}`;
  if (a.stage === "sent") return travels(a) ? (a.about ? `Usually takes ${a.about}` : "On its way") : "Waiting for the network";
  return "";
}

/** "7.23", "1,250.5", "0.001285": two decimals from 1 up, six below it, cut and never rounded up. */
export function shortAmount(v: string | number): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return String(v);
  if (n < 0.000001) return "<0.000001";
  const p = n >= 1 ? 100 : 1e6;
  return (Math.floor(n * p + 1e-6) / p).toLocaleString("en-US", { maximumFractionDigits: 6 });
}
/** On a swap: 0.9356 EURC. Two decimals would hide the price of one dollar or euro, six are more than anybody reads. */
export function swapAmount(v: string, symbol: string): string {
  const n = Number(v);
  return /USD|EUR/.test(symbol) && n >= 0.01 && n < 1 ? String(Math.floor(n * 1e4 + 1e-6) / 1e4) : shortAmount(v);
}
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const shortAddress = (a: string) => (/^0x[0-9a-fA-F]{40}$/.test(a) ? short(a) : a.length > 14 ? short(a) : a);

export function since(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
