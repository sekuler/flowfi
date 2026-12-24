import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode } from "react";
import { ArrowLeftRight, ArrowRight, ChevronDown, ChevronRight, LayoutGrid } from "lucide-react";
import { ON_MAP, canGo, canReach, firstToken, floorAmount, hit, hop, keyOf, maxAmount, planFor, sameName, stageFor, stageHeight, tokenKey, typedAmount, wire, type MapToken, type Place, type Plan, type Source, type Spot, type SwapInto, type Target } from "./mapModel";
import { CoinIcon, EarnIcon, OnNet, RoundImg } from "./MapIcon";
import MapPicker, { type PickItem, type PickSection } from "./MapPicker";
import { VAULT_ROWS, loadVaultRows, type VaultRow } from "./vaultList";
import { MAP_CSS } from "./mapStyle";

// The map in the middle of Home: networks on the left, Arc in the middle, what can be done on Arc on the right. Under it is
// one line that always says the same thing in words: from where, to where, how much. A click, a drag or the lists only fill
// in that line. Nothing opens until Review is pressed, and nothing is sent from here (HomeMap.tsx opens the FlowFi screen).

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
export const quantity = (amount: string) => {
  // Rounded down like MAX, so the two never disagree.
  const n = Number(amount), shown = floorAmount(amount, n >= 1000 ? 0 : n >= 1 ? 2 : 6);
  return shown === "0" && n > 0 ? "<0.000001" : Number(shown).toLocaleString("en-US", { maximumFractionDigits: 6 });
};
const percent = (apy: number | null | undefined) => (apy === undefined ? "…" : apy === null ? "APY —" : `${(apy * 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}% APY`);
const finePointer = () => matchMedia("(pointer: fine)").matches; // a mouse, not a finger
const FRONT = ON_MAP.length;
const ARC = { icon: "/logos/arc.jpg", name: "Arc" };
const SWAPS: SwapInto[] = ["USDC", "EURC", "cirBTC"];
const isSwap = (key: string | null): key is SwapInto => SWAPS.includes(key as SwapInto);

/** Something on its way, drawn as a coin travelling along the lines. */
export interface Flight { from: string; to: string; symbol: string; icon: string | null; state: "travelling" | "landing" | "landed" }

interface Props {
  address: string;
  header: ReactNode;
  /** Every network, the user's own first. */
  nets: Place[];
  arc: MapToken[]; earn: MapToken[];
  /** The other networks: still being read / couldn't be read. */
  loading: boolean; failed: boolean;
  /** The wallet on Arc: still being read / couldn't be read / known. An unread balance is never shown as $0. */
  arcState: "reading" | "unknown" | "known";
  /** There is some USDC on Arc, where it also pays the network fees. */
  arcGas: boolean;
  hidden: boolean;
  flight: Flight | null;
  /** Shown at the bottom instead of the line, while something is on its way. */
  status: ReactNode;
  onPlan: (p: Plan, icon: string | null) => void;
  onLanded: () => void;
  /** Opens the Bridge page, for networks the map doesn't have. */
  onBridge: () => void;
  /** The map on the front page: made-up assets, with these deposits per vault. */
  sample?: Record<string, string>;
}

export default function FlowMap({ address, header, nets, arc, earn, loading, failed, arcState, arcGas, hidden, flight, status, onPlan, onLanded, onBridge, sample }: Props) {
  const stageEl = useRef<HTMLDivElement>(null);
  const coinEl = useRef<HTMLDivElement>(null);
  const amountEl = useRef<HTMLInputElement>(null);
  const footEl = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const isSample = !!sample;
  const [tall, setTall] = useState(400);
  useLayoutEffect(() => {
    const el = stageEl.current;
    if (!el) return;
    const read = () => {
      setWidth(el.clientWidth || 1000);
      if (isSample) return; // on the front page it isn't the first screen
      // On a computer the map takes what is left of the first screen: the window minus what's above it and its own top and bottom.
      const box = el.parentElement!.getBoundingClientRect(), own = el.getBoundingClientRect(), k = own.width / (el.clientWidth || own.width) || 1;
      setTall(stageHeight((window.innerHeight - (box.top + window.scrollY) - (box.height - own.height)) / k - 22));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    ro.observe(el.parentElement!); // the total or a notice above it can change height
    ro.observe(document.body); // and so can the page around it while it loads
    window.addEventListener("resize", read);
    return () => { ro.disconnect(); window.removeEventListener("resize", read); };
  }, [isSample]);

  // ---- the line: from, to, token, amount ----

  const [from, setFrom] = useState<string | null>(null); // "arc", "earn" (then with a vault) or a network
  const [to, setTo] = useState<string | null>(null);
  const [vaultKey, setVaultKey] = useState<string | null>(null); // the vault at the "earn" end, whichever end that is
  const [coinKey, setCoinKey] = useState<string | null>(null); // what it becomes on a network with a list of its own (Place.coins)
  const [coinNet, setCoinNet] = useState<string | null>(null); // the network that list is open for
  const [dropped, setDropped] = useState<string | null>(null); // where something was dropped before its token was chosen
  const [inHand, setInHand] = useState<string | null>(null); // the chosen token (tokenKey); null = the usual first one
  const [amount, setAmount] = useState("");
  const [list, setList] = useState<"from" | "to" | "token" | "vault" | "coin" | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  // Rates and deposits of the vaults, read the first time the list of vaults is opened.
  const [read, setVaults] = useState<VaultRow[]>(VAULT_ROWS);
  const vaults = useMemo(() => (sample ? read.map((v) => ({ ...v, mine: sample[v.key] ?? "0" })) : read), [read, sample]);
  const vaultsRead = useRef("");
  useEffect(() => {
    if (list !== "vault" || vaultsRead.current === address) return;
    vaultsRead.current = address;
    loadVaultRows(isSample ? null : address as `0x${string}`, (key, part) => setVaults((all) => all.map((v) => (v.key === key ? { ...v, ...part } : v))));
  }, [list, address, isSample]);
  const vault = vaults.find((v) => v.key === vaultKey) ?? null;

  const busy = !!flight || !!status;
  const netOf = (key: string | null) => nets.find((p) => p.key === key) ?? null;
  const src: Source | null = from === "arc" ? "arc" : from === "earn" ? (vault ? { vault } : null) : netOf(from) ? { place: netOf(from)! } : null;
  const tokens: MapToken[] = from === "arc" ? arc : from === "earn" ? (vault ? [{ symbol: vault.asset, amount: vault.mine ?? "0", value: null, address: null, icon: null }] : []) : netOf(from)?.tokens ?? [];
  const token = src ? tokens.find((t) => tokenKey(t) === inHand) ?? firstToken(tokens) ?? null : null;
  // An amount belongs to the token it was typed for. If that one is gone after the balances were read again, so is the amount.
  if (src && inHand && !tokens.some((t) => tokenKey(t) === inHand)) { setInHand(null); setAmount(""); }
  const type = (a: string) => { setAmount(a); if (token) setInHand(tokenKey(token)); };
  const targetOf = (key: string | null): Target | null => {
    const t: Target | null = key === "arc" ? "arc" : key === "earn" ? (vault && from !== "earn" ? { vault } : null) : isSwap(key) ? key : netOf(key) ? { place: netOf(key)!, as: netOf(key)!.coins.find((c) => c.symbol === coinKey) } : null;
    return t && src && token && !canGo(src, token, t) ? null : t;
  };
  // Until something else is chosen, everything goes to Arc.
  const chosen = targetOf(to);
  const target = chosen ?? (src && from !== "arc" ? "arc" : null);
  const typed = Number(amount) > 0 ? amount.replace(/\.$/, "") : "";
  const tooMuch = !!token && Number(typed) > Number(token.amount);
  const plan = src && token && target ? planFor(src, { ...token, amount: typed }, target, arcGas) : null;

  const clear = () => { setFrom(null); setTo(null); setVaultKey(null); setCoinKey(null); setInHand(null); setAmount(""); setList(null); setDropped(null); setOver(null); setDragging(false); };
  const start = (key: string, vaultIn?: string) => {
    if (key === "earn" ? !vaultIn : key !== "arc" && !netOf(key)) return false;
    if (key !== from || vaultIn) { setInHand(null); setAmount(""); }
    setFrom(key);
    if (vaultIn) setVaultKey(vaultIn);
    if (to === key) setTo(null);
    setList(null); setOver(null);
    return true;
  };
  /** More than one token lies there: which one is asked right away. */
  const several = (key: string) => (key === "arc" ? arc : netOf(key)?.tokens ?? []).filter((t) => Number(t.amount) > 0).length > 1;
  const startWith = (key: string) => { if (start(key) && several(key)) setList("token"); };
  const send = (key: string, vaultIn?: string) => { setTo(key); if (vaultIn) setVaultKey(vaultIn); setList(null); setOver(null); };
  /** To a network or a spot on Arc. Where there is a choice of coins (Robinhood Chain), that is asked first. */
  const sendTo = (key: string) => { if ((netOf(key)?.coins.length ?? 0) > 1) { setCoinNet(key); setOver(null); setList("coin"); } else { setCoinKey(null); send(key); } };
  /** To any spot, with the question that belongs to it. */
  const goTo = (key: string) => { if (key === "earn") setList("vault"); else sendTo(key); };
  const review = () => { if (plan && typed) onPlan(plan, token?.icon ?? null); };

  /** Can what is chosen go to this spot? (A vault is chosen after dropping on Earn.) */
  const open = (key: string) => (src && token ? (key === "earn" ? from !== "earn" : key !== from && targetOf(key) !== null) : key !== "arc");
  const tap = (key: string) => {
    if (busy) return;
    if (key === "all") setList(src ? "to" : "from");
    else if (from === key) clear();
    else if (key === "earn") { if (from !== "earn") setList("vault"); }
    else if (src) { if (open(key)) sendTo(key); }
    else if (isSwap(key)) send(key);
    else startWith(key);
  };
  // Chosen with a mouse: the amount can be typed right away. Not on phones, where the keyboard would cover the map.
  const byMouse = useRef(false);
  const ready = !!plan && !list;
  useEffect(() => { if (ready && byMouse.current) amountEl.current?.focus({ preventScroll: true }); byMouse.current = false; }, [ready, from, to, vaultKey]);
  // On a phone the line is under the map: bring it into view when it appears.
  useEffect(() => { if (ready && width < 820) footEl.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const flying = !!flight;
  const [flew, setFlew] = useState(false);
  if (flying !== flew) { setFlew(flying); if (flying) clear(); } // it's on its way: the line is free for the next one

  useEffect(() => {
    if (!from && !to) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("[data-move-sheet]")) clear(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [from, to]);

  // ---- what stands where ----

  const shown = useMemo(() => {
    const top = ON_MAP.map((id) => nets.find((p) => p.chainId === id)).filter((p): p is Place => !!p);
    // Whatever is chosen or on its way is on the map, in place of the last ones that aren't.
    for (const p of [from, to, flight?.from, flight?.to].map((k) => nets.find((n) => n.key === k))) {
      if (!p || top.includes(p)) continue;
      for (let i = top.length - 1; i >= 0; i--) if (![from, to, flight?.from, flight?.to].includes(top[i].key)) { top[i] = p; break; }
    }
    return top;
  }, [nets, from, to, flight]);

  const elsewhere = nets.reduce((n, p) => n + (shown.includes(p) ? 0 : p.value), 0); // so money on a network that isn't drawn isn't overlooked
  const st = stageFor(width, tall, FRONT + 1, SWAPS.length + 1);
  const spots: { key: string; spot: Spot }[] = [
    ...shown.map((p, i) => ({ key: p.key, spot: st.left[i] })),
    { key: "all", spot: st.left[FRONT] },
    { key: "earn", spot: st.right[0] }, ...SWAPS.map((key, i) => ({ key, spot: st.right[i + 1] })),
    { key: "arc", spot: st.arc },
  ];
  const spotOf = (key: string | null) => spots.find((s) => s.key === key)?.spot;
  const isNet = (key: string | null) => shown.some((p) => p.key === key);

  // ---- carrying ----

  const press = useRef<{ id: number; el: HTMLElement; from: string; x: number; y: number; carrying: boolean } | null>(null);
  const swallow = useRef(false); // the click that ends a drag isn't a tap
  // The app is drawn at a CSS zoom on some screens, so what the pointer says is brought back to the map's own pixels.
  const point = (e: RPointer) => {
    const el = stageEl.current!, b = el.getBoundingClientRect(), k = b.width / (el.clientWidth || b.width) || 1;
    return { x: (e.clientX - b.left) / k, y: (e.clientY - b.top) / k };
  };
  const moveCoin = (x: number, y: number) => {
    const el = coinEl.current;
    if (!el) return;
    const half = el.offsetWidth / 2 + 8; // never cut off at the edges
    el.style.transform = `translate(${Math.min(Math.max(x, half), Math.max(half, width - half))}px, ${y}px) translate(-50%, -50%)`;
  };
  // One set of handlers on the whole map. Whatever can be carried says so in data-grab.
  const under = (e: RPointer) => { const { x, y } = point(e); const k = hit(spots.filter((s) => s.key !== press.current?.from && s.key !== "all"), x, y); return k && open(k) ? k : null; };
  const onPointerDown = (e: RPointer<HTMLElement>) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-grab]");
    if (!el || busy || e.button !== 0 || (isSample && e.pointerType !== "mouse")) return; // on the front page a finger scrolls
    press.current = { id: e.pointerId, el, from: el.dataset.grab!, x: e.clientX, y: e.clientY, carrying: false };
  };
  const onPointerMove = (e: RPointer<HTMLElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.carrying) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return;
      if (p.from !== from && !start(p.from)) { press.current = null; return; }
      p.carrying = true;
      setDragging(true);
      try { p.el.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
    }
    const { x, y } = point(e);
    moveCoin(x, y - 34); // above the finger or the cursor, so the place under it stays visible
    setOver(under(e));
  };
  const onPointerUp = (e: RPointer<HTMLElement>) => {
    const p = press.current;
    if (p?.carrying) {
      swallow.current = true;
      setTimeout(() => { swallow.current = false; }, 0);
      const key = under(e);
      setDragging(false); setOver(null);
      if (key && !inHand && several(p.from)) { setDropped(key); setList("token"); } // first which token, then what the spot asks
      else if (key) goTo(key);
    }
    press.current = null;
  };
  const onPointerCancel = () => { press.current = null; setDragging(false); setOver(null); };

  // ---- drawing ----

  const goal = dragging ? over : target ? keyOf(target) : null; // where the line leads right now
  const route = (a: string, b: string | null): string | null => {
    const p = spotOf(a), q = spotOf(b ?? "arc");
    if (!p || !q || a === b) return null;
    if (a === "arc" || b === "arc" || b === null) return a === "arc" && b === null ? null : wire(p, q, st.wide);
    if (isNet(a) && isNet(b)) return hop(p, q, st.wide);
    return `${wire(p, st.arc, st.wide)} ${wire(st.arc, q, st.wide).replace(/^M\S+ \S+/, "")}`;
  };
  const lit = src && token && from ? route(from, goal) : null;
  const flightPath = flight && flight.state !== "landed" ? route(flight.from, flight.to) : null;

  // Where the coin waits while it isn't being carried: on the line towards Arc.
  const dock = (() => {
    const a = spotOf(from);
    if (!a || !token) return null;
    if (from === "arc") return { x: a.x, y: a.y - a.r - 6 };
    const b = st.arc, t = st.wide ? 0.42 : 0.56, u = 1 - t, m = st.wide ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
    const c = (p0: number, p1: number, p2: number, p3: number) => u ** 3 * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t ** 3 * p3;
    return st.wide ? { x: c(a.x, m, m, b.x), y: c(a.y, a.y, b.y, b.y) } : { x: c(a.x, a.x, b.x, b.x), y: c(a.y, m, m, b.y) };
  })();
  useLayoutEffect(() => { if (dock && !dragging) moveCoin(dock.x, dock.y); });

  const node = (key: string, spot: Spot, name: string, sub: string, pic: ReactNode, cls = "") => {
    const grab = !busy && key !== "all" && !isSwap(key) && (key !== "earn" || from === "earn");
    const can = !busy && (key === "all" || from === key || (src ? open(key) : true));
    const state = from === key ? "held" : goal === key ? "over" : dragging && can && key !== "all" ? "drop" : !can && !busy ? "dim" : "";
    const landed = flight?.state === "landed" && flight.to === key ? " landed" : "";
    return (
      <button key={key} type="button" className={`fm-node ${spot.side} ${state}${landed} ${cls}`} data-node={key}
        style={{ left: spot.x, top: spot.y, width: spot.r * 2, height: spot.r * 2, "--pill": `${Math.round(Math.min(spot.r * 2 + 178, (spot.side === "left" ? spot.x : width - spot.x) + spot.r - 12))}px` } as CSSProperties}
        aria-disabled={!can} aria-pressed={from === key || (!!target && keyOf(target) === key)} aria-label={sub ? `${name}, ${sub}` : name}
        onClick={(e) => { if (swallow.current || !can) return; byMouse.current = e.detail > 0 && finePointer(); tap(key); }}
        data-grab={grab ? key : undefined}>
        <span className="fm-disc">{pic}</span>
        <span className="fm-label"><b>{name}</b>{sub && <small>{sub}</small>}</span>
        {st.wide && spot.side === "right" && <ChevronRight className="fm-more" size={17} />}
      </button>
    );
  };

  const sum = (t: MapToken[]) => t.reduce((n, x) => n + (x.value ?? 0), 0);
  const show = (n: number) => (hidden ? "••" : money(n));
  const netSub = (p: Place) => (p.value > 0 ? show(p.value) : failed ? "Not read" : loading ? "…" : show(0));
  const arcHas = (s: string) => sum(arc.filter((t) => t.symbol === s)); // what is free on Arc in this coin
  const arcSub = arcState === "known" ? show(sum(arc)) : arcState === "reading" ? "…" : "Not available";

  // ---- the lists ----

  // What it is worth, unless that is the same number again (USDC).
  const worth = (t: MapToken) => (t.value !== null && t.value >= 0.01 && Math.abs(t.value - Number(t.amount)) > 0.02 * t.value ? money(t.value) : "");

  const home = from === "arc" || from === "earn" ? ARC : netOf(from); // the network the token in hand is on

  const netItem = (p: Place): PickItem => ({ key: p.key, icon: (size) => <RoundImg src={p.icon} name={p.name} size={size} />, name: p.name, sub: p.value > 0 ? show(p.value) : undefined, on: from === p.key || to === p.key });
  const arcItem: PickItem = { key: "arc", icon: (size) => <RoundImg src="/logos/arc.jpg" name="Arc" size={size} />, name: "Arc", sub: arcSub, on: from === "arc" || (!!target && keyOf(target) === "arc") };
  const swapItem = (s: string): PickItem => ({ key: s, icon: (size) => <OnNet net={ARC} size={size}><CoinIcon symbol={s} size={size} /></OnNet>, name: s, sub: "On Arc", on: to === s });
  const earnItem = (sub: string): PickItem => ({ key: "earn", icon: (size) => <EarnIcon size={size} />, name: "Earn", sub });
  const deposit = (v: VaultRow) => (Number(v.mine) >= 0.01 ? `${hidden ? "••" : quantity(v.mine!)} ${v.asset}` : null);
  const vaultItem = (v: VaultRow, out: boolean): PickItem => ({
    key: v.key, icon: (size) => (v.logo ? <RoundImg src={v.logo} name={v.name} size={size} /> : <EarnIcon size={size} />), name: v.name, on: vaultKey === v.key,
    sub: out ? `You have ${deposit(v)}` : `Takes ${v.asset}${deposit(v) ? ` · you have ${deposit(v)}` : ""}`, right: percent(v.apy),
  });
  const pickers: Record<"from" | "to" | "token" | "vault" | "coin", { title: string; sections: PickSection[]; pick: (section: number, key: string) => void }> = {
    from: {
      title: "Where are you moving from?",
      sections: [{ title: "Your assets", items: [arcItem, ...(earn.length ? [earnItem(`${show(sum(earn))} in vaults`)] : []), ...nets.filter((p) => p.value > 0).map(netItem)] }, { title: "Other networks", items: nets.filter((p) => !(p.value > 0)).map(netItem) }],
      pick: (_, k) => { if (k === "earn") setList("vault"); else startWith(k); },
    },
    to: {
      title: "Where should it go?",
      sections: [
        { title: "On Arc", items: [...(from !== "arc" ? [{ ...arcItem, sub: "Your wallet" }] : []), ...(from !== "earn" ? [earnItem("Choose a vault"), ...SWAPS.filter((s) => !src || !token || canGo(src, token, s)).map(swapItem)] : [])] },
        { title: "Networks", items: nets.filter((p) => p.key !== from && (src && token ? canGo(src, token, { place: p }) : canReach(p))).map(netItem) },
      ],
      pick: (_, k) => goTo(k),
    },
    token: {
      title: from === "earn" ? "Which token?" : `What are you moving from ${from === "arc" ? "Arc" : netOf(from)?.name ?? "there"}?`,
      sections: [{ items: tokens.map((t) => ({ key: tokenKey(t), icon: (size) => <OnNet net={home} size={size}><CoinIcon symbol={t.symbol} icon={t.icon} size={size} /></OnNet>, name: t.symbol, sub: `${hidden ? "••" : quantity(t.amount)}${!hidden && worth(t) ? ` · ${worth(t)}` : ""}${t.address && sameName(tokens, t) ? ` · ${t.address.slice(0, 6)}…${t.address.slice(-4)}` : ""}`, on: !!inHand && t === token })) }],
      pick: (_, k) => {
        if (!token || k !== tokenKey(token)) setAmount("");
        setInHand(k); setList(null); setDropped(null);
        if (dropped && !(from === "arc" && tokens.find((t) => tokenKey(t) === k)?.symbol === dropped)) goTo(dropped);
      },
    },
    coin: {
      title: `What should arrive on ${netOf(coinNet)?.name ?? "the network"}?`,
      sections: [{ items: (netOf(coinNet)?.coins ?? []).map((c) => ({ key: c.symbol, icon: (size) => <OnNet net={netOf(coinNet)} size={size}><CoinIcon symbol={c.symbol} icon={c.logo} size={size} /></OnNet>, name: c.symbol, sub: c.about, on: to === coinNet && coinKey === c.symbol })) }],
      pick: (_, k) => { setCoinKey(k); send(coinNet!); },
    },
    vault: {
      title: src ? "Which vault?" : "Earn on Arc",
      // Vaults that take the token in hand come first; the others work too, with a swap on the way.
      sections: [
        { title: "Take out", items: src ? [] : vaults.filter((v) => deposit(v)).map((v) => vaultItem(v, true)) },
        { title: src ? undefined : "Put in", items: [...vaults].sort((a, b) => Number(b.asset === (token?.symbol === "EURC" ? "EURC" : "USDC")) - Number(a.asset === (token?.symbol === "EURC" ? "EURC" : "USDC"))).map((v) => vaultItem(v, false)) },
      ],
      pick: (section, k) => { if (section === 0) { setTo(null); start("earn", k); } else send("earn", k); },
    },
  };
  const picker = list ? pickers[list] : null;

  // ---- the line in words ----

  const place = src && typeof src === "object" && "place" in src ? src.place : null;
  const fromName = from === "arc" ? "Arc" : from === "earn" ? vault?.name ?? "Earn" : place?.name;
  const toName = target === null ? (to === "earn" ? vault?.name : isSwap(to) ? to : netOf(to)?.name) ?? null : typeof target === "string" ? (target === "arc" ? "Arc" : target) : "place" in target ? target.place.name : target.vault.name;
  const picture = (key: string | null, size: number) => (key === "arc" ? <RoundImg src="/logos/arc.jpg" name="Arc" size={size} /> : key === "earn" ? (vault?.logo ? <RoundImg src={vault.logo} name={vault.name} size={size} /> : <EarnIcon size={size} />)
    : isSwap(key) ? <OnNet net={ARC} size={size}><CoinIcon symbol={key} size={size} /></OnNet> : netOf(key) ? <RoundImg src={netOf(key)!.icon} name={netOf(key)!.name} size={size} /> : null);
  const noGas = place && !place.gas && token?.address ? { coin: place.gasCoin ?? "of the network's own coin", name: place.name }
    : (from === "arc" || from === "earn") && !arcGas ? { coin: "USDC", name: "Arc" } : null;
  const nothing = place && place.value === 0;
  const have = token && (from === "earn" ? vault?.mine != null : !nothing) ? `You have ${hidden ? "••" : Number(token.amount) > 0 ? quantity(token.amount) : "no"} ${token.symbol} ${from === "earn" ? "there" : `on ${fromName}`}.` : "";
  const warn = tooMuch ? (nothing ? `We didn't find any ${token!.symbol} on ${place!.name}.` : have) : noGas && typed ? `You'll need a little ${noGas.coin} on ${noGas.name} for its network fee.` : "";
  // Nothing on Arc yet: the first thing to do here is to bring something.
  const fresh = arcState === "known" && !arc.length && !earn.length, best = nets.find((p) => p.value > 0);
  const words = arcState === "unknown" && !nets.some((p) => p.value > 0) && !src ? "Your assets can't be read right now."
    : !src && toName ? "Now choose where it comes from."
    : !src && fresh ? (best ? `You have ${hidden ? "assets" : show(best.value)} on ${best.name}. Drag it to Arc to get started.` : loading ? "Looking for your assets on other networks…" : "Bring USDC to Arc from any network to get started.")
    : !src && isSample && !finePointer() ? "Tap a network to try it. Nothing is sent."
    : !src && isSample ? "Click a network, or drag it to where it should go. Nothing is sent here."
    : !src ? "Click a network, or drag it to where it should go. Nothing moves until you sign."
    : !token ? `There's nothing to move on ${fromName} right now.`
    : !plan ? "Now choose where it goes."
    : warn || (typed ? plan.note : `${plan.note} ${have}`);

  // On a network with a choice of coins the box says which coin, and the small line above it says where.
  const as = target && typeof target === "object" && "place" in target ? target.as : !src ? netOf(to)?.coins.find((c) => c.symbol === coinKey) : undefined;

  const slot = (label: string, key: string | null, name: string | null | undefined, open_: "from" | "to", pic: ReactNode = picture(key, 28)) => (
    <button type="button" className={`fm-slot${name ? "" : " empty"}`} aria-haspopup="dialog" data-slot={open_} onClick={() => setList(open_)}>
      {pic}
      <span><small>{label}</small><b>{name ?? "Choose"}</b></span>
      <ChevronDown size={15} />
    </button>
  );

  return (
    <section className={`fm${st.wide ? " wide" : ""}${isSample ? " sample" : ""}${dragging ? " carrying" : ""}`} aria-label={isSample ? "A sample wallet on a map" : "Your assets on a map"}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
      <style>{MAP_CSS}</style>
      <div className="fm-head">{header}</div>
      <div ref={stageEl} className="fm-stage" style={{ height: st.height }}>
        <svg className="fm-wires" width={width} height={st.height} aria-hidden="true">
          {[1.36, 1.84, 2.4].map((k, i) => <circle key={k} cx={st.arc.x} cy={st.arc.y} r={st.arc.r * k} className="fm-ring" style={{ opacity: 0.42 - i * 0.12 }} />)}
          <defs>
            {[["in", "#5CC8FF", "#5B78FF"], ["out", "#5B78FF", "#A07BFF"]].map(([id, a, b]) => (
              <linearGradient key={id} id={`fm-${id}`} gradientUnits="userSpaceOnUse" {...(st.wide ? { x1: id === "in" ? width * 0.25 : width * 0.51, x2: id === "in" ? width * 0.51 : width * 0.77, y1: 0, y2: 0 } : { x1: 0, x2: 0, y1: id === "in" ? 34 : 198, y2: id === "in" ? 198 : 350 })}>
                <stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} />
              </linearGradient>
            ))}
          </defs>
          {spots.map((s) => s.key !== "arc" && (s.key === "all" ? <path key={s.key} d={wire(s.spot, st.arc, st.wide)} className="fm-wire faint" /> : (
            <g key={s.key} className="fm-line-glow" stroke={`url(#fm-${st.left.includes(s.spot) ? "in" : "out"})`}>
              <path d={wire(s.spot, st.arc, st.wide)} className="far" /><path d={wire(s.spot, st.arc, st.wide)} />
              {st.wide && <circle cx={(s.spot.x + st.arc.x) / 2} cy={(s.spot.y + st.arc.y) / 2} r={2.6} />}
            </g>
          )))}
          {lit && <path d={lit} className={`fm-wire lit${goal ? " go" : ""}`} />}
          {flightPath && <path d={flightPath} className="fm-wire go lit" />}
        </svg>

        {shown.map((p, i) => node(p.key, st.left[i], p.name, netSub(p), <RoundImg src={p.icon} name={p.name} size={st.left[i].r * 2} />))}
        {node("all", st.left[FRONT], "All networks", elsewhere > 0 ? `${show(elsewhere)} on others` : `See all ${nets.length}`, <span className="fm-all"><LayoutGrid size={22} /></span>)}
        {node("arc", st.arc, "Arc", arcSub, <RoundImg src="/logos/arc.jpg" name="Arc" size={st.arc.r * 2} />, "arc")}
        {vault && (from === "earn" || to === "earn")
          ? node("earn", st.right[0], vault.name, percent(vault.apy), picture("earn", st.right[0].r * 2))
          : node("earn", st.right[0], "Earn", src ? "Choose a vault" : earn.length ? `${show(sum(earn))} in vaults` : "Vaults on Arc", <EarnIcon size={st.right[0].r * 2} />)}
        {SWAPS.map((k, i) => node(k, st.right[i + 1], k, !src && arcHas(k) > 0 ? show(arcHas(k)) : "On Arc", <OnNet net={ARC} size={st.right[i + 1].r * 2}><CoinIcon symbol={k} size={st.right[i + 1].r * 2} /></OnNet>))}

        {flightPath && flight && (
          <span className="fm-fly" style={{ offsetPath: `path("${flightPath}")` }} onAnimationIteration={() => { if (flight.state === "landing") onLanded(); }}>
            <CoinIcon symbol={flight.symbol} icon={flight.icon} size={30} />
          </span>
        )}
        {token && dock && !busy && (
          <div ref={coinEl} className={`fm-coin${dragging ? " up" : ""}`} aria-hidden="true" data-grab={from!}>
            <CoinIcon symbol={token.symbol} icon={token.icon} size={24} />
            <span>{typed ? `${quantity(typed)} ` : ""}{token.symbol}</span>
          </div>
        )}
      </div>

      <div ref={footEl} className="fm-foot">
        {status ?? (!from && !to ? (
          // Nothing chosen yet: the map only shows what there is. The line to move something comes with the first click.
          <div className="fm-rest">
            <button type="button" className="fm-go" data-move onClick={() => setList("from")}><ArrowLeftRight size={18} />{fresh ? "Bring assets to Arc" : "Move assets"}</button>
            <div className="fm-words"><span>{words}</span></div>
          </div>
        ) : <>
          <div className="fm-line">
            {slot("From", from, src ? fromName : null, "from")}
            <ArrowRight className="fm-arrow" size={18} aria-hidden="true" />
            {as ? slot(`${st.wide ? "To " : ""}${toName?.replace(" Chain", "")}`, to, as.symbol, "to", <OnNet net={netOf(to)} size={28}><CoinIcon symbol={as.symbol} icon={as.logo} size={28} /></OnNet>) : slot("To", target ? keyOf(target) : to, toName, "to")}
            <div className={`fm-amount${tooMuch ? " bad" : ""}${token ? "" : " off"}`}>
              <input ref={amountEl} inputMode="decimal" autoComplete="off" placeholder="Amount" aria-label="Amount" aria-invalid={tooMuch} value={amount} disabled={!token}
                onChange={(e) => { const t = typedAmount(e.target.value); if (t !== null) type(t); }} onKeyDown={(e) => { if (e.key === "Enter") review(); }} />
              {token && Number(token.amount) > 0 && <button type="button" className="max" onClick={() => type(maxAmount(token))}>MAX</button>}
              <button type="button" className="coin" disabled={tokens.length < 2} aria-haspopup="dialog" aria-label={`Token: ${token?.symbol ?? "USDC"}`} onClick={() => setList("token")}>
                <CoinIcon symbol={token?.symbol ?? "USDC"} icon={token?.icon} size={22} />{token?.symbol ?? "USDC"}{tokens.length > 1 && <ChevronDown size={14} />}
              </button>
            </div>
            <button type="button" className="fm-go" disabled={!plan || !typed} onClick={review}>Review</button>
          </div>
          <div className="fm-words">
            <span aria-live="polite" className={warn ? "warn" : ""}>{words}</span>
            {(from || to) && <button type="button" onClick={clear}>Clear</button>}
          </div>
        </>)}
      </div>

      {picker && !busy && (
        <MapPicker key={list} title={picker.title} sections={picker.sections} onClose={() => { setList(null); setDropped(null); }}
          onPick={(s, k) => { byMouse.current = finePointer(); picker.pick(s, k); }}
          foot={list === "from" || list === "to" ? <p className="fm-pick-foot">Solana, Sui, Bitcoin and more are on the <button type="button" onClick={onBridge}>Bridge page</button></p>
            : list === "coin" && netOf(coinNet)?.coins.some((c) => c.symbol === "NVDA") ? <p className="fm-pick-foot">NVDA follows the price of the NVIDIA share and can lose value. Robinhood doesn't offer it in the US, UK, Canada and Switzerland.</p>
            : list === "vault" ? <p className="fm-pick-foot">Rates change all the time and are set by each vault, not by FlowFi. A deposit can lose value.</p> : undefined} />
      )}
    </section>
  );
}
