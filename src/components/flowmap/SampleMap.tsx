import { useEffect, useMemo, useRef, useState } from "react";
import FlowMap, { quantity, type Flight } from "./FlowMap";
import { allNetworks, arcTokensOf, earnTokensOf, placesOf, planFor, type MapToken, type Plan } from "./mapModel";
import { SAMPLE, moved, sampleArc, sampleChains, sampleEarn, sampleGets, sampleHoldings, type Sample } from "./sampleWallet";

// The map of Home on the front page, for visitors without a wallet: the same map with made-up assets. Everything on it can
// be tried, and nothing is ever sent. Until someone touches it, a coin now and then shows what it does.

interface Run { plan: Plan; got: number; state: "landing" | "landed"; second: boolean }

const SHOWS: Pick<Flight, "from" | "to" | "symbol">[] = [
  { from: "base", to: "arc", symbol: "USDC" },
  { from: "robinhood", to: "arc", symbol: "USDG" },
  { from: "ethereum", to: "earn", symbol: "USDC" },
  { from: "base", to: "cirBTC", symbol: "USDC" },
];
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const usd = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });

export default function SampleMap({ onConnect, onBridge }: { onConnect: () => void; onBridge: () => void }) {
  const [sample, setSample] = useState<Sample>(SAMPLE);
  const chains = useMemo(() => sampleChains(sample), [sample]);
  const holdings = useMemo(() => sampleHoldings(sample), [sample]);
  const places = useMemo(() => allNetworks(placesOf(chains)), [chains]);
  const arc = useMemo(() => arcTokensOf(holdings), [holdings]);
  const earn = useMemo(() => earnTokensOf(holdings), [holdings]);
  const deposits = useMemo(() => Object.fromEntries(Object.entries(sample.earn).map(([k, n]) => [k, String(n)])), [sample]);

  // ---- a move someone tries ----

  const [run, setRun] = useState<Run | null>(null);
  const open = (plan: Plan) => { setTouched(true); setRun({ plan, got: sampleGets(plan), state: "landing", second: false }); };
  const arrived = () => {
    if (!run || run.state === "landed") return;
    const after = moved(sample, run.plan, places.find((p) => p.key === run.plan.to));
    setSample(after);
    if (!run.plan.next) { setRun({ ...run, state: "landed" }); return; }
    // The second half starts by itself here. With a real wallet it is a step of its own.
    const t: MapToken = { symbol: run.plan.gets, amount: String(run.got), value: null, address: null, icon: null };
    const plan = planFor("arc", t, run.plan.next.to);
    setRun({ plan, got: sampleGets(plan), state: "landing", second: true });
  };

  // ---- the coin that shows how it works ----

  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [touched, setTouched] = useState(false);
  const [show, setShow] = useState<{ n: number; state: "off" | "landing" | "landed" }>({ n: 0, state: "off" });
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.35 });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);
  const showing = seen && !touched && !run;
  useEffect(() => {
    if (!showing || show.state === "landing" || still()) return;
    const t = setTimeout(() => setShow((s) => (s.state === "landed" ? { n: s.n + 1, state: "off" } : { ...s, state: "landing" })), show.state === "landed" ? 2600 : 1300);
    return () => clearTimeout(t);
  }, [showing, show]);
  const touch = () => { if (!touched) { setTouched(true); setShow((s) => ({ ...s, state: "off" })); } };

  const landed = () => { if (run) arrived(); else setShow((s) => ({ ...s, state: "landed" })); };
  // Without motion nothing travels, so nothing reports that it arrived either.
  const latest = useRef(landed);
  useEffect(() => { latest.current = landed; });
  const waiting = run?.state === "landing" ? run.plan : null;
  useEffect(() => {
    if (!waiting || !still()) return;
    const t = setTimeout(() => latest.current(), 900);
    return () => clearTimeout(t);
  }, [waiting]);

  const flight: Flight | null = run ? { from: run.plan.from, to: run.plan.next ? "arc" : run.plan.to, symbol: run.plan.symbol, icon: null, state: run.state }
    : showing && show.state !== "off" ? { ...SHOWS[show.n % SHOWS.length], icon: null, state: show.state } : null;

  const where = run ? (run.plan.to === "earn" ? `in ${run.plan.vault!.name}` : `on ${places.find((p) => p.key === run.plan.to)?.name ?? "Arc"}`) : "";
  const status = run ? (
    <div className="fm-status" role="status">
      {run.state === "landing" ? <span>{run.second ? "Step 2" : run.plan.next ? "Step 1 of 2" : "On its way"}. This is a sample, nothing is sent.</span> : (<>
        <span>Done: {quantity(String(run.got))} {run.plan.gets} {where}. With your own wallet you check the amount and the fee first, then sign.</span>
        <button type="button" className="main" onClick={onConnect}>Connect Wallet</button>
        <button type="button" onClick={() => setRun(null)}>Try another</button>
      </>)}
    </div>
  ) : null;

  const parts: [string, number, string][] = [["Wallet on Arc", sampleArc(sample), "#7CC0FF"], ["Earn", sampleEarn(sample), "#7CF2B4"], ["Other chains", chains.other, "#FFE08A"]];
  const header = (<>
    <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: "none" }}>
      <span style={{ fontSize: 14.5, color: "#C9D3FF" }}>Total value</span>
      <span className="flowfi-display" style={{ fontSize: "clamp(38px, 4vw, 50px)", lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", fontVariantNumeric: "tabular-nums" }}>{usd(parts.reduce((n, p) => n + p[1], 0))}</span>
    </div>
    <div className="fm-parts">
      {parts.filter((p) => p[1] >= 0.01).map(([label, n, color]) => (
        <span key={label} style={{ display: "flex", flexDirection: "column", gap: 3, whiteSpace: "nowrap" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13.5, color: "#C9D3FF" }}><i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />{label}</span>
          <b style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{usd(n)}</b>
        </span>
      ))}
    </div>
    <span className="fm-tag">Sample wallet</span>
  </>);

  return (
    <div ref={box} onPointerDownCapture={touch} onFocusCapture={touch}>
      <FlowMap address="sample" header={header} nets={places} arc={arc} earn={earn} loading={false} failed={false} arcState="known" arcGas={(sample.arc.USDC ?? 0) > 0} hidden={false}
        flight={flight} status={status} onPlan={open} onLanded={landed} onBridge={onBridge} sample={deposits} />
    </div>
  );
}
