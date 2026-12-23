import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight, ArrowUpRight, Pause, Play, RotateCcw, X } from "lucide-react";
import {
  ago, byChain, chainOf, flowKey, formatUsd, indexAfter, parseDay, parseLive, shortUsd, totalsOf,
  type ChainTotals, type DayFlows, type Flow, type FlowChain,
} from "./flowData";
import { LiveRenderer, type MapNode } from "./liveRenderer";

// FlowFi Live: native USDC moving in and out of Arc over Circle CCTP, drawn as it happens. Opens with the last
// 24 hours replayed in a minute, then follows the chain live. Everything shown comes from /api/flows, which reads
// Circle's contracts on Arc; nothing is simulated.

const REPLAY_MS = 60_000;
const LIVE_EVERY_MS = 15_000;
const IDLE_AFTER_MS = 5 * 60_000; // a map left open on a screen asks once a minute, until someone touches the page
const IDLE_EVERY_MS = 60_000;
const DAY_EVERY_MS = 10 * 60_000;
const CATCH_UP_S = 600; // on switching to live, the last 10 minutes fly by first
const CATCH_UP_MS = 7000;
const LIST_MAX = 8;
const BARS = 48;

type Mode = "replay" | "live";
interface Props {
  /** "landing" is the shorter version on the front page: map, total and two buttons. */
  variant?: "page" | "landing";
  onBring: (chain?: FlowChain) => void;
  onOpen?: () => void;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clockText = (t: number) => new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function getJson(url: string, signal: AbortSignal): Promise<unknown> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  const id = setTimeout(done, ms);
  signal.addEventListener("abort", () => { clearTimeout(id); fail(new Error("aborted")); }, { once: true });
});

/** The 24-hour view. On a cold server the first answers can be "still collecting", so it asks again for a while. */
async function loadDay(signal: AbortSignal): Promise<DayFlows> {
  let error: unknown = new Error("No data");
  for (let i = 0; i < 8; i++) {
    try {
      const day = parseDay(await getJson("/api/flows?range=day", signal));
      if (day) return day;
    } catch (e) { error = e; if (i >= 3) break; }
    await pause(2000, signal);
  }
  throw error;
}

function ChainBadge({ chain, size = 26 }: { chain: FlowChain; size?: number }) {
  const [broken, setBroken] = useState(false);
  return chain.logo && !broken
    ? <img src={chain.logo} alt="" width={size} height={size} onError={() => setBroken(true)} className="ffl-badge" />
    : <span className="ffl-badge ffl-badge-letter" style={{ width: size, height: size, fontSize: size * 0.45 }}>{chain.name.charAt(0)}</span>;
}

export default function FlowFiLive({ variant = "page", onBring, onOpen }: Props) {
  const landing = variant === "landing";
  const [day, setDay] = useState<DayFlows | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [recent, setRecent] = useState<Flow[]>([]);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [mode, setMode] = useState<Mode>("replay");
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [clock, setClock] = useState<number | null>(null); // replay position, seconds
  const [picked, setPicked] = useState<number | null>(null);
  const [compact, setCompact] = useState(false);
  const [catchingUp, setCatchingUp] = useState(false);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<LiveRenderer | null>(null);
  const visible = useRef(true);
  // What the frame loop reads, so it never has to be rebuilt.
  const run = useRef({ mode, playing, day, recent, t: 0 });
  useEffect(() => { Object.assign(run.current, { mode, playing, day, recent }); }, [mode, playing, day, recent]);

  const jump = useCallback((t: number) => {
    run.current.t = t;
    renderer.current?.clear();
    setClock(t);
  }, []);

  const goLive = useCallback(() => {
    if (run.current.mode === "live") return;
    run.current.mode = "live";
    setMode("live");
    const r = renderer.current;
    const last = run.current.recent.filter((e) => e.t > Date.now() / 1000 - CATCH_UP_S);
    if (!r || !last.length || reducedMotion()) return;
    r.clear();
    last.forEach((e, i) => r.spawn(e, (i / last.length) * CATCH_UP_MS, true));
    setCatchingUp(true);
  }, []);
  useEffect(() => {
    if (!catchingUp) return;
    const id = setTimeout(() => setCatchingUp(false), CATCH_UP_MS + 2500);
    return () => clearTimeout(id);
  }, [catchingUp]);

  // ---- data ----
  useEffect(() => {
    const stop = new AbortController();
    let first = true;
    const load = async () => {
      try {
        const d = await loadDay(stop.signal);
        setFailed(false);
        setDay(d);
        if (first) {
          first = false;
          // Without motion, start on the finished picture instead of an animation.
          jump(reducedMotion() ? d.to : d.from);
        }
      } catch { if (!stop.signal.aborted && first) setFailed(true); }
    };
    void load();
    // Refreshed only while watching live: replacing the data under a running replay would make it jump.
    const id = setInterval(() => { if (!document.hidden && run.current.mode === "live") void load(); }, DAY_EVERY_MS);
    return () => { stop.abort(); clearInterval(id); };
  }, [attempt, jump]);

  useEffect(() => {
    if (landing) return;
    const stop = new AbortController();
    const seen = new Set<string>();
    let first = true, touched = Date.now(), polled = 0;
    const onTouch = () => { touched = Date.now(); };
    const poll = async () => {
      if (document.hidden) return;
      // 1 s of slack: a timer that fires slightly early must not skip a whole turn.
      if (Date.now() - touched > IDLE_AFTER_MS && Date.now() - polled < IDLE_EVERY_MS - 1000) return;
      polled = Date.now();
      try {
        const live = parseLive(await getJson("/api/flows", stop.signal));
        if (!live) return;
        const fresh = live.events.filter((e) => !seen.has(flowKey(e)));
        for (const e of fresh) seen.add(flowKey(e));
        setNow(live.at);
        if (fresh.length) setRecent((r) => [...r, ...fresh].slice(-400));
        // The first answer is history (it fills the list). After that every new transfer flies, spaced as it happened.
        if (!first && run.current.mode === "live" && !reducedMotion()) {
          for (const e of fresh) renderer.current?.spawn(e, Math.min(IDLE_EVERY_MS, (e.t - fresh[0].t) * 1000), true);
        }
        first = false;
      } catch { /* keep what is on screen; the next poll tries again */ }
    };
    void poll();
    const id = setInterval(poll, LIVE_EVERY_MS);
    for (const n of ["pointermove", "pointerdown", "keydown", "scroll"]) window.addEventListener(n, onTouch, { passive: true, signal: stop.signal });
    const tick = setInterval(() => setNow((n) => n + 1), 1000);
    return () => { stop.abort(); clearInterval(id); clearInterval(tick); };
  }, [landing]);

  // ---- numbers ----
  const all = useMemo(() => {
    if (!day) return [];
    return [...day.events, ...recent.filter((e) => e.t > day.to)];
  }, [day, recent]);
  const chains = useMemo(() => byChain(all), [all]);
  const nodes = useMemo<MapNode[]>(() => toNodes(chains, compact ? 11 : 18), [chains, compact]);
  const upto = useMemo(() => (mode === "replay" && clock !== null ? all.slice(0, indexAfter(all, clock)) : all), [all, mode, clock]);
  const totals = useMemo(() => totalsOf(upto), [upto]);
  const bars = useMemo(() => histogram(day), [day]);
  const latest = useMemo(() => recent.slice(-LIST_MAX).reverse(), [recent]);
  const pickedNode = picked === null ? undefined : nodes.find((n) => n.domains[0] === picked);
  const pickedTotals = pickedNode ? sum(chains.filter((c) => pickedNode.domains.includes(c.chain.domain))) : null;

  // ---- drawing ----
  useEffect(() => {
    const el = stage.current, cv = canvas.current;
    if (!el || !cv) return;
    let shownAt = 0;
    const r = new LiveRenderer(cv, (ms) => {
      const s = run.current;
      if (s.mode !== "replay" || !s.playing || !s.day) return;
      const { from, to, events } = s.day;
      const before = s.t;
      s.t = Math.min(to, s.t + (ms / REPLAY_MS) * (to - from));
      const a = indexAfter(events, before), b = indexAfter(events, s.t);
      for (let i = a; i < b; i++) r.spawn(events[i], Math.random() * 120);
      const wall = performance.now();
      if (wall - shownAt > 90 || s.t >= to) { shownAt = wall; setClock(s.t); }
      if (s.t >= to) {
        // The front page keeps looping; the page moves on to what is happening now.
        if (landing) s.t = from; else goLive();
      }
    });
    renderer.current = r;
    const size = () => { const b = el.getBoundingClientRect(); const zoom = b.width / (el.offsetWidth || b.width || 1); r.resize(Math.round(b.width / zoom), Math.round(b.height / zoom)); setCompact(el.offsetWidth < 620); };
    size();
    const watchSize = new ResizeObserver(size);
    watchSize.observe(el);
    const watchView = new IntersectionObserver(([e]) => {
      visible.current = e.isIntersecting;
      if (e.isIntersecting && !reducedMotion()) r.start(); else r.stop();
    });
    watchView.observe(el);
    return () => { watchSize.disconnect(); watchView.disconnect(); r.stop(); renderer.current = null; };
  }, [landing, goLive]);
  useEffect(() => { renderer.current?.setNodes(nodes); }, [nodes]);
  useEffect(() => { renderer.current?.pick(pickedNode ? pickedNode.domains[0] : null); }, [pickedNode]);

  function pointAt(e: { clientX: number; clientY: number }) {
    const cv = canvas.current;
    if (!cv) return null;
    const b = cv.getBoundingClientRect();
    const k = b.width / (cv.offsetWidth || b.width || 1); // the app shell is zoomed on laptops
    return renderer.current?.hit((e.clientX - b.left) / k, (e.clientY - b.top) / k) ?? null;
  }
  function goReplay() {
    if (!day) return;
    run.current.mode = "replay";
    setMode("replay");
    setCatchingUp(false);
    jump(day.from);
    play(true);
  }
  function play(on: boolean) {
    // Pressing Play is a clear request for motion, also when the system asks for less of it.
    if (on && visible.current) renderer.current?.start();
    if (on && day && run.current.t >= day.to) jump(day.from);
    setPlaying(on);
  }
  const togglePick = (domain: number) => setPicked((p) => (p === domain ? null : domain));
  const nodeOf = (domain: number) => nodes.find((n) => n.domains.includes(domain));

  const latestAny = recent[recent.length - 1];
  const progress = day && clock !== null ? (clock - day.from) / (day.to - day.from) : 0;
  const caption = !day ? (failed ? "" : "Reading the last 24 hours from Arc…")
    : mode === "live" ? `${totals.arrivals.toLocaleString("en-US")} transfers in the last 24 hours`
    : `${totals.arrivals.toLocaleString("en-US")} transfers by ${clockText(clock ?? day.from)}`;

  return (
    <section className={`ffl ${landing ? "ffl-landing" : ""}`} aria-label="Live map of USDC moving to Arc">
      <style>{CSS}</style>
      <div className="ffl-card">
        <div className="ffl-head">
          <div>
            <div className="ffl-label">USDC arriving on Arc</div>
            <div className="ffl-total">{day ? formatUsd(totals.arrived) : "–"}</div>
            <div className="ffl-caption" aria-live="off">{caption}</div>
          </div>
          {!landing && (
            <div className="ffl-modes" role="group" aria-label="View">
              <button type="button" aria-pressed={mode === "replay"} disabled={!day} onClick={goReplay}>Last 24 hours</button>
              <button type="button" aria-pressed={mode === "live"} onClick={goLive}><i className="ffl-dot" />Live</button>
            </div>
          )}
        </div>

        <div className="ffl-stage" ref={stage}>
          <canvas ref={canvas} aria-hidden="true"
            onMouseMove={(e) => { e.currentTarget.style.cursor = pointAt(e) ? "pointer" : "default"; }}
            onClick={(e) => { const n = pointAt(e); if (n) togglePick(n.domains[0]); else setPicked(null); }} />
          {failed && !day && (
            <div className="ffl-fail" role="alert">
              <p>The last 24 hours couldn't be loaded.</p>
              <button type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}><RotateCcw size={14} /> Try again</button>
            </div>
          )}
          {pickedNode && pickedTotals && (
            <div className="ffl-pop" role="dialog" aria-label={pickedNode.chain.name}>
              <button type="button" className="ffl-close" aria-label="Close" onClick={() => setPicked(null)}><X size={15} /></button>
              <div className="ffl-pop-name"><ChainBadge chain={pickedNode.chain} size={30} /> {pickedNode.chain.name}</div>
              <dl>
                <div><dt>To Arc, 24h</dt><dd>{formatUsd(pickedTotals.arrived)}</dd></div>
                <div><dt>From Arc, 24h</dt><dd>{formatUsd(pickedTotals.left)}</dd></div>
                <div><dt>Transfers</dt><dd>{(pickedTotals.arrivals + pickedTotals.departures).toLocaleString("en-US")}</dd></div>
              </dl>
              <button type="button" className="ffl-cta" onClick={() => onBring(pickedNode.chain)}>
                {pickedNode.chain.bridgeKey ? `Bring USDC from ${pickedNode.chain.name}` : "Bring USDC to Arc"} <ArrowRight size={15} />
              </button>
            </div>
          )}
        </div>

        <div className="ffl-foot">
          {!landing && mode === "replay" && (
            <div className="ffl-time">
              <button type="button" className="ffl-play" disabled={!day} aria-label={playing ? "Pause" : "Play"} onClick={() => play(!playing)}>
                {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              </button>
              <div className="ffl-track">
                <div className="ffl-bars" aria-hidden="true">
                  {bars.map((b, i) => <i key={i} className={i / BARS < progress ? "on" : ""} style={{ height: `${8 + b * 92}%` }} />)}
                </div>
                <input type="range" min={0} max={1000} value={Math.round(progress * 1000)} disabled={!day} aria-label="Time in the last 24 hours"
                  aria-valuetext={day && clock !== null ? clockText(clock) : undefined}
                  onChange={(e) => day && jump(day.from + (Number(e.target.value) / 1000) * (day.to - day.from))} />
              </div>
            </div>
          )}
          {!landing && mode === "live" && (
            <div className="ffl-now"><i className="ffl-dot" />
              {catchingUp ? "Catching up on the last 10 minutes" : latestAny ? <>Last transfer {ago(now - latestAny.t)}: {formatUsd(latestAny.usd)} {latestAny.out ? "to" : "from"} {chainOf(latestAny.domain).name}</> : "Watching Arc for the next transfer"}
            </div>
          )}
          {landing && (
            <div className="ffl-actions">
              <button type="button" className="ffl-cta" onClick={() => onBring()}>Bring USDC to Arc <ArrowRight size={15} /></button>
              <button type="button" className="ffl-ghost" onClick={onOpen}>Open the live map</button>
            </div>
          )}
          <div className="ffl-legend"><span><i className="in" />To Arc</span><span><i className="out" />From Arc</span></div>
        </div>
      </div>

      {!landing && (
        <>
          <div className="ffl-lists">
            <div className="ffl-panel">
              <h2>Where it comes from</h2>
              <p>Last 24 hours</p>
              {chains.length === 0 && <div className="ffl-empty">{failed ? "Not available right now." : "Loading…"}</div>}
              {chains.filter((c) => c.arrived > 0).slice(0, LIST_MAX).map((c) => {
                const node = nodeOf(c.chain.domain);
                return (
                  <Row key={c.chain.domain} onPick={node ? () => togglePick(node.domains[0]) : undefined} active={!!node && picked === node.domains[0]}>
                    <ChainBadge chain={c.chain} />
                    <span className="ffl-row-name">{c.chain.name}<i style={{ width: `${Math.max(1.5, (c.arrived / chains[0].arrived) * 100)}%` }} /></span>
                    <b>{shortUsd(c.arrived)}</b>
                  </Row>
                );
              })}
            </div>
            <div className="ffl-panel">
              <h2>Latest transfers</h2>
              <p>Newest first</p>
              {latest.length === 0 && <div className="ffl-empty">Watching Arc…</div>}
              {latest.map((f) => (
                <a key={flowKey(f)} className="ffl-row" href={f.tx ? `https://arc.etherscan.io/tx/${f.tx}` : undefined} target="_blank" rel="noopener noreferrer">
                  <ChainBadge chain={chainOf(f.domain)} />
                  <span className="ffl-row-name">{f.out ? `Arc to ${chainOf(f.domain).name}` : `${chainOf(f.domain).name} to Arc`}<small>{ago(now - f.t)}</small></span>
                  <b className={f.out ? "out" : ""}>{formatUsd(f.usd)}</b>
                  <ArrowUpRight size={14} className="ffl-ext" />
                </a>
              ))}
            </div>
          </div>
          <div className="ffl-end">
            <p>Native USDC sent with Circle CCTP, read directly from Arc. Transfers through other bridges aren't included.</p>
            <button type="button" className="ffl-cta" onClick={() => onBring()}>Bring USDC to Arc <ArrowRight size={15} /></button>
          </div>
        </>
      )}
    </section>
  );
}

function Row({ children, onPick, active }: { children: React.ReactNode; onPick?: () => void; active: boolean }) {
  if (!onPick) return <div className="ffl-row">{children}</div>;
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && active) onPick(); };
  return <button type="button" className={`ffl-row${active ? " on" : ""}`} aria-pressed={active} onClick={onPick} onKeyDown={onKey}>{children}</button>;
}

function sum(list: ChainTotals[]) {
  return list.reduce((a, c) => ({ arrived: a.arrived + c.arrived, left: a.left + c.left, arrivals: a.arrivals + c.arrivals, departures: a.departures + c.departures }),
    { arrived: 0, left: 0, arrivals: 0, departures: 0 });
}

/** The biggest chains get their own spot; the rest share one, so no transfer is dropped from the map. */
function toNodes(chains: ChainTotals[], max: number): MapNode[] {
  const top = Math.max(1, ...chains.map((c) => c.arrived));
  const own = chains.length > max ? chains.slice(0, max - 1) : chains;
  const rest = chains.slice(own.length);
  const nodes = own.map((c) => ({ chain: c.chain, domains: [c.chain.domain], weight: c.arrived / top }));
  if (rest.length) nodes.push({ chain: { domain: rest[0].chain.domain, name: "Other chains" }, domains: rest.map((c) => c.chain.domain), weight: sum(rest).arrived / top });
  return nodes;
}

/** Arrivals per half hour as 0..1. The square root keeps quiet hours visible next to a single very large one. */
function histogram(day: DayFlows | null): number[] {
  const out = new Array<number>(BARS).fill(0);
  if (!day) return out;
  for (const e of day.events) {
    if (e.out) continue;
    const i = Math.floor(((e.t - day.from) / (day.to - day.from)) * BARS);
    out[Math.min(BARS - 1, Math.max(0, i))] += e.usd;
  }
  const top = Math.max(1, ...out);
  return out.map((v) => Math.sqrt(v / top));
}

const CSS = `
.ffl { color: #0F1B3D; }
.ffl button { font-family: inherit; cursor: pointer; }
.ffl button:disabled { cursor: default; opacity: .5; }
.ffl :focus-visible { outline: 2px solid #8FA6FF; outline-offset: 2px; }
.ffl-card { container-type: inline-size; position: relative; overflow: hidden; border-radius: 28px; background: #070B26; color: #fff; box-shadow: 0 30px 60px -34px rgba(13,22,74,.75); }
.ffl-stage { position: relative; height: clamp(440px, 62vh, 660px); }
.ffl-stage canvas { display: block; width: 100%; height: 100%; }
.ffl-head { position: absolute; z-index: 1; inset: 24px 28px auto; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; pointer-events: none; }
.ffl-head > * { pointer-events: auto; }
.ffl-label { font-size: 13.5px; font-weight: 600; color: #B9C5F7; }
.ffl-total { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; font-size: clamp(30px, 3.4vw, 46px); font-weight: 700; letter-spacing: -.03em; line-height: 1.12; font-variant-numeric: tabular-nums; }
.ffl-caption { font-size: 13px; color: #94A3E0; min-height: 1.4em; font-variant-numeric: tabular-nums; }
.ffl-modes { display: flex; gap: 3px; padding: 4px; border-radius: 999px; background: rgba(255,255,255,.09); }
.ffl-modes button { display: inline-flex; align-items: center; gap: 7px; padding: 8px 15px; border: none; border-radius: 999px; background: transparent; color: #C3CDF7; font-size: 13px; font-weight: 600; white-space: nowrap; }
.ffl-modes button[aria-pressed=true] { background: #fff; color: #14205E; }
.ffl-dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: #34D399; animation: ffl-dot 1.8s ease-in-out infinite; }
@keyframes ffl-dot { 50% { opacity: .35; } }
.ffl-foot { display: flex; align-items: center; justify-content: space-between; gap: 22px; padding: 14px 28px 20px; min-height: 76px; }
.ffl-time { flex: 1; display: flex; align-items: center; gap: 14px; min-width: 0; }
.ffl-play { flex: none; width: 42px; height: 42px; border: none; border-radius: 50%; background: #3D5AF1; color: #fff; display: grid; place-items: center; }
.ffl-play:hover:not(:disabled) { background: #5370FF; }
.ffl-track { position: relative; flex: 1; height: 42px; min-width: 0; }
.ffl-bars { position: absolute; inset: 0; display: flex; align-items: flex-end; gap: 2px; }
.ffl-bars i { flex: 1; border-radius: 2px 2px 0 0; background: rgba(157,180,255,.26); }
.ffl-bars i.on { background: #8FA6FF; }
.ffl-track input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.ffl-track input::-webkit-slider-runnable-track { height: 100%; background: transparent; }
.ffl-track input::-moz-range-track { height: 100%; background: transparent; }
.ffl-track input::-webkit-slider-thumb { -webkit-appearance: none; width: 3px; height: 42px; border-radius: 2px; background: #fff; }
.ffl-track input::-moz-range-thumb { width: 3px; height: 42px; border: none; border-radius: 2px; background: #fff; }
.ffl-now { flex: 1; display: flex; align-items: center; gap: 10px; font-size: 14px; color: #DCE3FF; font-variant-numeric: tabular-nums; }
.ffl-legend { flex: none; display: flex; gap: 16px; font-size: 12.5px; color: #B9C5F7; }
.ffl-legend span { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.ffl-legend i { width: 9px; height: 9px; border-radius: 50%; background: #9DB4FF; }
.ffl-legend i.out { background: #FF9E30; }
.ffl-cta { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 20px; border: none; border-radius: 14px; background: #3D5AF1; color: #fff; font-size: 14.5px; font-weight: 700; white-space: nowrap; }
.ffl-cta:hover { background: #2C46D8; }
.ffl-ghost { padding: 12px 18px; border: 1px solid rgba(201,211,255,.35); border-radius: 14px; background: transparent; color: #fff; font-size: 14.5px; font-weight: 600; }
.ffl-ghost:hover { background: rgba(255,255,255,.08); }
.ffl-actions { display: flex; flex-wrap: wrap; gap: 10px; }
.ffl-pop { position: absolute; z-index: 2; right: 24px; bottom: 8px; width: 270px; padding: 18px; border-radius: 20px; background: #fff; color: #0F1B3D; box-shadow: 0 24px 50px -18px rgba(0,0,0,.6); }
.ffl-pop-name { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 700; }
.ffl-pop dl { margin: 14px 0 16px; display: grid; gap: 7px; }
.ffl-pop dl div { display: flex; justify-content: space-between; font-size: 13.5px; }
.ffl-pop dt { color: #5B668F; }
.ffl-pop dd { font-weight: 600; font-variant-numeric: tabular-nums; }
.ffl-pop .ffl-cta { width: 100%; padding: 12px; }
.ffl-close { position: absolute; top: 12px; right: 12px; width: 30px; height: 30px; border: none; border-radius: 50%; background: #F1F4FF; color: #3C456E; display: grid; place-items: center; }
.ffl-fail { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 12px; padding-bottom: 40px; color: #DCE3FF; font-size: 14px; }
.ffl-fail button { display: inline-flex; align-items: center; gap: 7px; padding: 9px 16px; border: none; border-radius: 999px; background: #fff; color: #14205E; font-size: 13.5px; font-weight: 700; }
.ffl-lists { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 18px; }
.ffl-panel { min-width: 0; padding: 22px 16px 14px; border-radius: 24px; background: rgba(255,255,255,.88); border: 1px solid #E3E8FD; }
.ffl-panel h2 { padding: 0 8px; font-size: 17px; font-weight: 700; letter-spacing: -.01em; }
.ffl-panel > p { padding: 2px 8px 10px; font-size: 12.5px; color: #5B668F; }
.ffl-row { width: 100%; display: flex; align-items: center; gap: 12px; padding: 8px; border: none; border-radius: 12px; background: transparent; color: inherit; font-size: 14px; text-align: left; text-decoration: none; }
button.ffl-row:hover, a.ffl-row:hover { background: #F1F4FF; }
.ffl-row.on { background: #E6EBFF; }
.ffl-row b { font-weight: 600; font-variant-numeric: tabular-nums; }
.ffl-row b.out { color: #A65B00; }
.ffl-row-name { flex: 1; min-width: 0; font-weight: 500; }
.ffl-row-name > i { display: block; height: 4px; margin-top: 5px; border-radius: 2px; background: linear-gradient(90deg, #3D5AF1, #8FA6FF); }
.ffl-row-name small { display: block; font-size: 12px; font-weight: 400; color: #5B668F; }
.ffl-ext { flex: none; color: #9AA3C7; }
.ffl-badge { flex: none; border-radius: 50%; object-fit: cover; }
.ffl-badge-letter { display: inline-grid; place-items: center; background: #DDE4FF; color: #2C46D8; font-weight: 700; }
.ffl-empty { padding: 16px 8px 24px; font-size: 13.5px; color: #5B668F; }
.ffl-end { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-top: 18px; }
.ffl-end p { font-size: 13px; color: #5B668F; line-height: 1.5; max-width: 60ch; }
.ffl-landing .ffl-stage { height: clamp(420px, 60vh, 580px); }
/* Not enough width beside the ring of chains: the total moves above the map. */
@container (max-width: 960px) { .ffl-head { position: static; padding: 24px 24px 0; } }
@container (max-width: 520px) { .ffl-head { flex-direction: column; padding: 20px 18px 0; gap: 14px; } }
@media (max-width: 720px) {
  .ffl-card { border-radius: 22px; }
  .ffl-stage, .ffl-landing .ffl-stage { height: 430px; }
  .ffl-foot { flex-direction: column; align-items: stretch; gap: 12px; padding: 8px 18px 18px; }
  .ffl-legend { justify-content: center; }
  .ffl-actions > * { flex: 1 1 auto; }
  .ffl-pop { left: 12px; right: 12px; bottom: 12px; width: auto; }
  .ffl-lists { grid-template-columns: 1fr; }
  .ffl-end { flex-direction: column; align-items: stretch; }
}
@media (prefers-reduced-motion: reduce) { .ffl-dot { animation: none; } }
`;
