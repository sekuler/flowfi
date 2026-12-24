import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EIP1193Provider } from "viem";
import FlowMap, { type Flight } from "./FlowMap";
import MoveSheet, { type SheetEnd } from "./MoveSheet";
import { allNetworks, arcTokensOf, earnTokensOf, maxAmount, placesOf, planFor, type MapToken, type Place, type Plan } from "./mapModel";
import { EURC, USDC } from "../morpho";
import { watchSends, type MoveNews } from "./watchSends";
import type { Holding } from "../usePortfolio";
import type { OtherChains } from "../otherChains";

// Puts the map and FlowFi's transfer screens together. Dropping something opens its screen; once the wallet has sent it,
// the screen steps aside and the coin travels on the map until the screen reports that it arrived.

interface Move { id: number; plan: Plan; path: SheetEnd[]; icon: string | null }
/** open = the screen is shown, busy = waiting for the wallet, sent = on its way, landing/landed = it's there. */
type Stage = "open" | "busy" | "sent" | "landing" | "landed";

const LANDED_MS = 7000;
// The other networks come from Zerion through a cache of up to 90 seconds; asked earlier, the old balances would come back.
const OTHER_NETWORKS_MS = 95_000;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function pathOf(plan: Plan, places: Place[]): SheetEnd[] {
  const end = (key: string): SheetEnd => {
    if (key === "arc") return { kind: "arc", name: "Arc", icon: null };
    if (key === "earn") return { kind: "earn", name: plan.vault?.name ?? "Earn", icon: plan.vault?.logo ?? null };
    const p = places.find((x) => x.key === key);
    return p ? { kind: "network", name: p.name, icon: p.icon } : { kind: "token", name: key, icon: null };
  };
  const ends = [plan.from, plan.to].map(end);
  // Network to network goes straight there; everything else passes through Arc.
  if (!ends.some((e) => e.kind === "arc") && !ends.every((e) => e.kind === "network")) ends.splice(1, 0, end("arc"));
  return ends;
}

export default function HomeMap({ address, provider, onConnect, header, holdings, otherChains, otherLoading, arcState, hidden, onBridge, onReload }: {
  address: string; provider?: EIP1193Provider; onConnect?: () => void;
  header: ReactNode; holdings: Holding[]; otherChains: OtherChains | null; otherLoading: boolean; arcState: "reading" | "unknown" | "known"; hidden: boolean;
  onBridge: () => void; onReload: () => void;
}) {
  const places = useMemo(() => allNetworks(placesOf(otherChains)), [otherChains]);
  const arc = useMemo(() => arcTokensOf(holdings), [holdings]);
  const earn = useMemo(() => earnTokensOf(holdings), [holdings]);
  const arcGas = arcState !== "known" || holdings.some((h) => h.label === "USDC" && !h.note && h.n > 0);

  const [move, setMove] = useState<Move | null>(null);
  const [stage, setStage] = useState<Stage>("open");
  const [away, setAway] = useState(false);
  const [next, setNext] = useState<Plan | null>(null); // the second step, ready to be opened
  const [slow, setSlow] = useState(false); // sent, but the screen stopped waiting for the arrival
  const ids = useRef(0);

  const open = useCallback((plan: Plan, icon: string | null) => {
    setMove({ id: ++ids.current, plan, path: pathOf(plan, places), icon });
    setStage("open"); setAway(false); setNext(null); setSlow(false);
  }, [places]);
  const end = useCallback(() => { setMove(null); setStage("open"); setAway(false); setNext(null); setSlow(false); }, []);

  // The wallet took the transaction: let the user see it travel.
  const onSent = useCallback(() => { setStage((s) => (s === "open" || s === "busy" ? "sent" : s)); setAway(true); }, []);
  const watched = useMemo(() => (provider ? watchSends(provider, onSent) : undefined), [provider, onSent]);

  const news = (n: MoveNews) => {
    if (n.state === "busy") setStage((s) => (s === "open" ? "busy" : s));
    else if (n.state === "done") {
      if (n.arrived === false) { setSlow(true); return; }
      const p = move?.plan;
      if (p?.next) {
        // USDC pays the fees on Arc, so a little of it stays in the wallet.
        const got = n.got ? Number(n.got) - (p.next.asset === "USDC" ? 0.05 : 0) : 0;
        const t: MapToken = { symbol: p.next.asset, amount: got > 0 ? maxAmount({ symbol: p.next.asset, amount: got.toFixed(6), value: null }) : "", value: null, address: p.next.asset === "EURC" ? EURC : USDC, icon: null };
        const second = planFor("arc", t, p.next.to, arcGas);
        setNext({ ...second, note: `Step 2 of 2. ${second.note}` });
      }
      setStage((s) => (s === "sent" && !still() ? "landing" : "landed"));
    } else {
      // Refused in the wallet, or it went wrong: the screen says what happened, so it comes back.
      setStage("open"); setAway(false);
    }
  };

  // Balances again once it has arrived; the other networks a little later.
  const reload = useRef(onReload);
  useEffect(() => { reload.current = onReload; });
  const between = move ? move.path.some((p) => p.kind === "network") : false;
  const landed = stage === "landed";
  useEffect(() => {
    if (!landed) return;
    reload.current();
    if (!between) return;
    const t = setTimeout(() => reload.current(), OTHER_NETWORKS_MS);
    return () => clearTimeout(t);
  }, [landed, between]);
  useEffect(() => {
    if (!landed || next || !away) return;
    const t = setTimeout(end, LANDED_MS);
    return () => clearTimeout(t);
  }, [landed, next, away, end]);

  const close = useCallback(() => {
    // A transfer in progress is only put aside: its screen keeps following it.
    if (stage === "busy" || stage === "sent" || stage === "landing") setAway(true);
    else if (stage === "landed" && next) setAway(true);
    else end();
  }, [stage, next, end]);

  // The first half of a two-step move ends on Arc.
  const flight: Flight | null = move && away && stage !== "open" && stage !== "busy"
    ? { from: move.plan.from, to: move.plan.next ? "arc" : move.plan.to, symbol: move.plan.symbol, icon: move.icon, state: stage === "sent" ? "travelling" : stage === "landing" ? "landing" : "landed" } : null;

  const what = move?.plan.host.kind === "swap" || (move?.plan.host.kind === "route" && move.plan.host.title === "Swap") ? "swap"
    : move?.plan.host.kind === "earn" ? (move.plan.host.action === "deposit" ? "deposit" : "withdrawal") : "transfer";
  const status = move && away ? (
    <div className="fm-status" role="status">
      {stage === "landed" ? (next ? (<>
        <span>Step 1 of 2 is done. Your {next.symbol} is on Arc.</span>
        <button type="button" className="main" onClick={() => open(next, null)}>Continue to step 2</button>
        <button type="button" onClick={end}>Not now</button>
      </>) : <span>Done. Your balances are updating.</span>) : (<>
        <span>{stage === "busy" ? "Waiting for your wallet" : slow ? `Your ${what} is on its way. It can take a few minutes.` : `Your ${what} is on its way`}</span>
        <button type="button" onClick={() => setAway(false)}>Show details</button>
        {slow && <button type="button" onClick={() => { reload.current(); end(); }}>Close</button>}
      </>)}
    </div>
  ) : null;

  return (<>
    <FlowMap address={address} header={header} nets={places} arc={arc} earn={earn} loading={otherLoading} failed={!otherLoading && !otherChains} arcState={arcState} arcGas={arcGas} hidden={hidden}
      flight={flight} status={status} onPlan={open} onLanded={() => setStage("landed")} onBridge={onBridge} />
    {move && <MoveSheet key={move.id} plan={move.plan} path={move.path} away={away} locked={stage !== "open"} address={address} provider={watched} onConnect={onConnect} onMove={news} onClose={close} />}
  </>);
}
