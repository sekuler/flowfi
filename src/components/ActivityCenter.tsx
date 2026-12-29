import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, Check, X } from "lucide-react";
import { TokenIcon } from "./TokenIcon";
import { trackSuiDelivery } from "../txTracking";
import {
  clearFinished, isOver, lastSeen, lineOf, markSeen, moveActivity, needsUser, passed, readActivities, removeActivity, since, stationsOf, travels, useActivities,
  type Activity, type Where,
} from "../activity";

const BLUE = "#3D5AF1", INK = "#0B1437", MUTED = "#5E6787", LINE = "#E3E8FD", GREEN = "#16A34A", AMBER = "#B45309";
const PAGE: Record<Where["tab"], string> = { mainnetbridge: "Bridge", mainnetswap: "Swap", morphomainnet: "Earn", gatewaymainnet: "Gateway", home: "Home" };

/** Follows everything of this wallet that hasn't arrived yet, on every page. Loaded only while something is moving. */
export function useActivityWatch(owner: string | undefined, onArrived: () => void) {
  const list = useActivities(owner);
  const moving = list.some((a) => !isOver(a));
  const arrived = useRef(onArrived);
  useEffect(() => { arrived.current = onArrived; });
  // Whoever saw it arrive, this watch or the screen that sent it: the balances are read again.
  const over = list.reduce((n, a) => Math.max(n, a.stage === "arrived" ? a.end ?? 0 : 0), 0);
  const known = useRef({ owner, over });
  useEffect(() => {
    if (known.current.owner === owner && over > known.current.over) arrived.current();
    known.current = { owner, over };
  }, [owner, over]);
  useEffect(() => {
    if (!owner || !moving) return;
    let off = false, busy = false;
    const next = new Map<string, number>();
    const look = async () => {
      if (off || busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const { whereIs, askEvery } = await import("../activityWatch");
        const now = Date.now();
        await Promise.all(readActivities(owner).filter((a) => !isOver(a) && now >= (next.get(a.id) ?? 0)).map(async (a) => {
          next.set(a.id, now + askEvery(a, now));
          const news = await whereIs(a, owner);
          if (news) moveActivity(owner, a.id, news); // also after leaving: it's true anyway
          // USDC from Sui that arrived while its screen was closed. The user signs nothing on Arc, so it is counted from here.
          if (news?.stage === "arrived" && news.dst && a.follow?.by === "circle" && a.follow.domain === 8 && !a.follow.sign) trackSuiDelivery(news.dst.slice(-66), owner);
        }));
      } catch { /* asked again in a moment */ } finally { busy = false; }
    };
    const first = setTimeout(look, 1200), t = setInterval(look, 2000);
    document.addEventListener("visibilitychange", look);
    return () => { off = true; clearTimeout(first); clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [owner, moving]);
}

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a className="ff-act-link" href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={13} aria-hidden /></a>
);

function Moving({ a, now, onOpen, onRemove }: { a: Activity; now: number; onOpen: (w: Where) => void; onRemove: () => void }) {
  const stations = stationsOf(a), done = passed(a), ask = needsUser(a);
  // Only where that page shows this transfer: the Circle bridges and a deposit into a vault keep it until it has arrived.
  const open = a.open && (ask || (!!a.open.part && a.open.part !== "lifi")) ? a.open : null;
  return (
    <li style={{ border: `1px solid ${ask ? "#FCD9A8" : LINE}`, background: ask ? "#FFFBF3" : "#fff", borderRadius: 14, padding: "12px 12px 11px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <TokenIcon symbol={a.symbol} src={a.logo} size={32} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: INK, overflowWrap: "anywhere" }}>{a.title}</div>
          {travels(a) && a.from && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 1 }}>{a.from} → {a.to}</div>}
        </div>
        <span style={{ fontSize: 12, color: MUTED, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>{since(a.at, now)}</span>
        <button type="button" className="ff-act-x" onClick={onRemove} aria-label={`Take ${a.title} off this list`} title="Take off this list"><X size={14} /></button>
      </div>
      {stations && (
        <ol className="ff-act-way" aria-label={`Step ${Math.min(done + 1, 3)} of 3`}>
          {stations.map((s, i) => (
            <li key={s} data-on={i < done || undefined} data-now={(i === done && !ask) || undefined} data-ask={(i === done && ask) || undefined}>
              <span className="ff-act-dot">{i < done && <Check size={11} strokeWidth={3.5} aria-hidden />}</span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
      )}
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: ask ? AMBER : MUTED, marginTop: stations ? 9 : 8 }}>{lineOf(a)}</div>
      {(a.src || open) && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 9 }}>
          {a.src ? <Out href={a.src}>View transaction</Out> : <span />}
          {open && <button type="button" className={ask ? "ff-act-go" : "ff-act-open"} onClick={() => onOpen(open)}>{a.stage === "sign" ? "Finish on Arc" : `Open ${PAGE[open.tab]}`}</button>}
        </div>
      )}
    </li>
  );
}

function Finished({ a, now, fresh }: { a: Activity; now: number; fresh: boolean }) {
  const ok = a.stage === "arrived", link = a.dst ?? a.src;
  return (
    <li style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 4px" }}>
      <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
        <TokenIcon symbol={a.symbol} src={a.logo} size={28} />
        <span style={{ position: "absolute", right: -4, bottom: -4, width: 15, height: 15, borderRadius: "50%", border: "2px solid #fff", background: ok ? GREEN : "#8A93B8", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {ok ? <Check size={9} strokeWidth={4} aria-hidden /> : <X size={9} strokeWidth={4} aria-hidden />}
        </span>
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: INK, overflowWrap: "anywhere" }}>{travels(a) ? `${a.title} ${a.kind === "earn" || a.kind === "gateway-in" ? "into" : "to"} ${a.to}` : a.title}</div>
        <div style={{ fontSize: 12, color: MUTED, marginTop: 1 }}>{a.note ?? (travels(a) ? `From ${a.from}` : a.kind === "swap" && a.via ? `via ${a.via}` : a.from ? `On ${a.from}` : "Done")} · {since(a.end ?? a.at, now)} ago</div>
      </div>
      {fresh && <span aria-label="New" style={{ width: 7, height: 7, borderRadius: "50%", background: GREEN, flexShrink: 0 }} />}
      {link && <a className="ff-act-link" href={link} target="_blank" rel="noopener noreferrer" aria-label={`View transaction of ${a.title}`}><ArrowUpRight size={15} aria-hidden /></a>}
    </li>
  );
}

const CSS = `
.ff-act-pop{animation:ff-act-in .16s ease-out}
@keyframes ff-act-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@keyframes ff-act-turn{to{transform:rotate(360deg)}}
@keyframes ff-act-beat{50%{box-shadow:0 0 0 5px rgba(61,90,241,.14)}}
.ff-act-ring{position:absolute;inset:-3px;border-radius:13px;pointer-events:none;overflow:visible;fill:none}
.ff-act-ring rect:last-child{stroke-dasharray:26 100;animation:ff-act-run 1.8s linear infinite}
@keyframes ff-act-run{to{stroke-dashoffset:-126}}
.ff-act-pill{height:36px;border:none;border-radius:10px;padding:0 13px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
.ff-act-link{display:inline-flex;align-items:center;gap:3px;color:${BLUE};font-size:12.5px;font-weight:600;text-decoration:none;border-radius:6px;padding:2px}
.ff-act-link:hover{text-decoration:underline}
.ff-act-x{width:24px;height:24px;margin:0 -5px 0 -3px;border:none;border-radius:8px;background:none;color:#8A93B8;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.ff-act-x:hover{background:#F1F4FE;color:${INK}}
.ff-act-open,.ff-act-go{font:inherit;font-size:12.5px;font-weight:700;border:none;border-radius:999px;padding:7px 14px;cursor:pointer;background:#EEF1FE;color:${BLUE}}
.ff-act-go{background:${BLUE};color:#fff}
.ff-act-way{list-style:none;margin:13px 0 0;padding:0;display:grid;grid-template-columns:repeat(3,1fr)}
.ff-act-way li{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;font-size:11.5px;line-height:1.35;color:#7A83A3;padding:0 4px;overflow-wrap:anywhere}
.ff-act-way li+li::before{content:"";position:absolute;top:8px;right:calc(50% + 13px);left:calc(-50% + 13px);height:2px;border-radius:2px;background:#DDE3FB}
.ff-act-way li[data-on]::before{background:${BLUE}}
.ff-act-way li[data-now]::before,.ff-act-way li[data-ask]::before{background:linear-gradient(90deg,${BLUE},#DDE3FB)}
.ff-act-dot{width:18px;height:18px;box-sizing:border-box;border-radius:50%;border:2px solid #DDE3FB;background:#fff;color:#fff;display:flex;align-items:center;justify-content:center}
.ff-act-way li[data-on]{color:${INK}}
.ff-act-way li[data-on] .ff-act-dot{background:${BLUE};border-color:${BLUE}}
.ff-act-way li[data-now]{color:${INK};font-weight:600}
.ff-act-way li[data-now] .ff-act-dot{border-color:${BLUE};animation:ff-act-beat 1.8s ease-in-out infinite}
.ff-act-way li[data-ask]{color:${AMBER};font-weight:600}
.ff-act-way li[data-ask] .ff-act-dot{border-color:#F59E0B;background:#FFF3DC}
.ff-act-head{font-size:12px;font-weight:700;color:${MUTED};margin:0}
@media (prefers-reduced-motion:reduce){.ff-act-pop,.ff-act-ring rect:last-child,.ff-act-way li[data-now] .ff-act-dot{animation:none}}
`;

/** The bell: what is on its way right now, step by step, and what arrived lately. */
export default function ActivityCenter({ owner, slim, onOpen, onHistory }: { owner?: string; /** Phone: no text next to the bell. */ slim?: boolean; onOpen: (w: Where) => void; onHistory: () => void }) {
  const list = useActivities(owner);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [seen, setSeen] = useState(() => (owner ? lastSeen(owner) : 0));
  const [freshSince, setFreshSince] = useState(0); // what was new when the panel was opened stays marked while it is open
  const box = useRef<HTMLDivElement>(null);

  const moving = list.filter((a) => !isOver(a)).sort((a, b) => Number(needsUser(b)) - Number(needsUser(a)) || b.at - a.at);
  const done = list.filter(isOver).sort((a, b) => (b.end ?? b.at) - (a.end ?? a.at));
  const asks = moving.filter(needsUser).length;
  const news = done.some((a) => travels(a) && (a.end ?? a.at) > seen);
  // A swap or a payment on Arc is over within a second or two; the bell doesn't jump for those.
  const shown = moving.filter((a) => travels(a) || now - a.at > 5_000);

  useEffect(() => { setSeen(owner ? lastSeen(owner) : 0); setOpen(false); }, [owner]);
  const tick = open || moving.length > 0;
  useEffect(() => {
    if (!tick) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [tick]);
  // Arrivals are seen as they come in while the panel is open.
  useEffect(() => { if (open && owner) { markSeen(owner); setSeen(Date.now()); } }, [open, owner, done.length]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); box.current?.querySelector<HTMLButtonElement>("[data-bell]")?.focus(); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  function toggle() { if (!open) setFreshSince(seen); setOpen(!open); }
  const go = (w: Where) => { setOpen(false); onOpen(w); };

  const ways = shown.filter(travels);
  const pill = asks ? (asks > 1 ? `${asks} transfers need you` : moving[0].stage === "sign" ? `Finish ${moving[0].title} on Arc` : `Check ${moving[0].title}`) : ways.length === 1 ? `${ways[0].title} on its way` : ways.length > 1 ? `${ways.length} transfers on their way` : null;
  const label = pill ?? (news ? "Activity: something arrived" : "Activity");

  return (
    <div ref={box} style={{ position: "relative", display: "flex", alignItems: "center", gap: 8 }}>
      <style>{CSS}</style>
      {!slim && pill && <button type="button" className="ff-act-pill" onClick={toggle} style={asks ? { background: "#FEF3E2", color: AMBER } : { background: "rgba(61,90,241,0.08)", color: BLUE }}>{pill}</button>}
      <button type="button" data-bell onClick={toggle} title="Activity" aria-label={label} aria-expanded={open}
        style={{ position: "relative", background: asks ? "#FEF3E2" : open ? "rgba(61,90,241,0.16)" : "rgba(61,90,241,0.08)", border: "none", borderRadius: 10, width: 36, height: 36, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: asks ? AMBER : BLUE }}>
        <Bell size={16} />
        {shown.length > 0 && !asks && (
          <svg className="ff-act-ring" width="42" height="42" viewBox="0 0 42 42" aria-hidden>
            <rect x="1" y="1" width="40" height="40" rx="12" stroke="#DDE3FB" strokeWidth="2" />
            <rect x="1" y="1" width="40" height="40" rx="12" stroke={BLUE} strokeWidth="2" strokeLinecap="round" pathLength="126" />
          </svg>
        )}
        {asks > 0 || shown.length > 1 ? (
          <span style={{ position: "absolute", top: -5, right: -5, minWidth: 17, height: 17, boxSizing: "border-box", borderRadius: 999, background: asks ? "#D97706" : BLUE, color: "#fff", fontSize: 10.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" }}>{asks || shown.length}</span>
        ) : news && !shown.length && <span style={{ position: "absolute", top: -2, right: -2, width: 10, height: 10, borderRadius: "50%", background: GREEN, border: "2px solid #fff" }} />}
      </button>

      {open && (
        <div className="ff-act-pop" role="dialog" aria-label="Activity"
          style={{ position: "absolute", top: "calc(100% + 10px)", right: 0, width: "min(372px, calc(100vw - 32px))", maxHeight: "min(560px, calc(100vh / var(--ff-zoom, 1) - 90px))", background: "#fff", border: `1px solid ${LINE}`, borderRadius: 18, boxShadow: "0 24px 50px -12px rgba(30,50,150,0.28)", zIndex: 60, display: "flex", flexDirection: "column", overflow: "hidden", textAlign: "left" }}>
          <div style={{ padding: "14px 16px 10px" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: INK, letterSpacing: "-0.01em" }}>Activity</div>
          </div>
          <div style={{ overflowY: "auto", padding: "0 12px 10px", display: "flex", flexDirection: "column", gap: 10 }}>
            {!owner ? (
              <p style={{ margin: "14px 12px 22px", textAlign: "center", fontSize: 13, lineHeight: 1.6, color: MUTED }}>Connect your wallet to follow your transfers here.</p>
            ) : !list.length ? (
              <p style={{ margin: "14px 12px 22px", textAlign: "center", fontSize: 13, lineHeight: 1.6, color: MUTED }}>Nothing on its way. When you bridge, swap, send or deposit, you can follow it here until it has arrived.</p>
            ) : null}
            {moving.length > 0 && <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {moving.map((a) => <Moving key={a.id} a={a} now={now} onOpen={go} onRemove={() => removeActivity(owner!, a.id)} />)}
            </ul>}
            {done.length > 0 && <section style={{ padding: "2px 4px 0" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <h3 className="ff-act-head">Finished</h3>
                <button type="button" className="ff-act-link" style={{ background: "none", border: "none", font: "inherit", fontSize: 12, fontWeight: 600, cursor: "pointer", color: MUTED }} onClick={() => clearFinished(owner!)}>Clear</button>
              </div>
              <ul style={{ listStyle: "none", margin: "2px 0 0", padding: 0 }}>{done.map((a) => <Finished key={a.id} a={a} now={now} fresh={travels(a) && (a.end ?? a.at) > freshSince} />)}</ul>
            </section>}
          </div>
          {owner && <button type="button" onClick={() => { setOpen(false); onHistory(); }} style={{ font: "inherit", fontSize: 13, fontWeight: 600, color: BLUE, background: "#fff", border: "none", borderTop: "1px solid #EEF1FD", padding: "12px 16px", cursor: "pointer" }}>See all transactions in History</button>}
        </div>
      )}
    </div>
  );
}
