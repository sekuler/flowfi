import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { EIP1193Provider } from "viem";
import { ArrowRight, X } from "lucide-react";
import { useTxFeature } from "../../txTracking";
import type { Host, Plan } from "./mapModel";
import type { OnMove } from "./watchSends";
import { CoinIcon, EarnIcon, RoundImg } from "./MapIcon";

const NativeCctpBridge = lazy(() => import("../NativeCctpBridge"));
const NativeEurcBridge = lazy(() => import("../NativeEurcBridge"));
const AnyRouteBridge = lazy(() => import("../AnyRouteBridge"));
const BestPriceSwap = lazy(() => import("../BestPriceSwap"));
const MorphoMainnet = lazy(() => import("../MorphoMainnet"));

// Opens one of FlowFi's existing screens over Home, filled in with what was dropped on the map. The amounts, fees, checks
// and signing are that screen's own; this file only frames it.

export interface SheetEnd { name: string; icon: string | null; kind: "network" | "arc" | "earn" | "token" }

// The same labels the Bridge, Swap and Earn pages use, so FlowFi's volume per feature stays right.
const featureOf = (h: Host) => (h.kind === "circle-usdc" || h.kind === "circle-token" ? "native" : h.kind === "swap" ? "swap-best" : h.kind === "earn" ? "earn-borrow" : h.title === "Swap" ? "swap-any" : "any-bridge");

function End({ end, size }: { end: SheetEnd; size: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 600, whiteSpace: "nowrap" }}>
      {end.kind === "earn" ? (end.icon ? <RoundImg src={end.icon} name={end.name} size={size} /> : <EarnIcon size={size} />) : end.kind === "arc" ? <RoundImg src="/logos/arc.jpg" name="Arc" size={size} /> : end.kind === "token" ? <CoinIcon symbol={end.name} size={size} /> : <RoundImg src={end.icon} name={end.name} size={size} />}
      {end.name}
    </span>
  );
}

export default function MoveSheet({ plan, path, away, locked, address, provider, onConnect, onMove, onClose }: {
  plan: Plan; path: SheetEnd[];
  /** Put aside while the transfer goes on: the screen keeps running, only not shown. */
  away: boolean;
  /** Something was sent or is being signed: the way it goes can't be changed any more. */
  locked: boolean;
  address: string; provider?: EIP1193Provider; onConnect?: () => void; onMove: OnMove; onClose: () => void;
}) {
  const [circle, setCircle] = useState(false);
  const [typed, setTyped] = useState<string | null>(null); // an amount changed on one screen goes along to the other
  const chosen = circle && plan.alt ? plan.alt : plan.host;
  const h: Host = typed === null ? chosen : { ...chosen, amount: typed };
  useTxFeature(featureOf(h));
  const [noToken, setNoToken] = useState(false);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!away) closeBtn.current?.focus({ preventScroll: true }); }, [away]);
  useEffect(() => {
    if (away) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !box.current?.querySelector('[role="dialog"]')) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [away, onClose]);

  const choose = (toCircle: boolean) => {
    if (toCircle === circle) return;
    setTyped(box.current?.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value ?? null);
    setCircle(toCircle);
  };
  const ways = plan.alt && (
    <div role="group" aria-label="How it goes" style={{ display: "flex", gap: 4, width: "fit-content", maxWidth: "100%", margin: "0 auto 14px", padding: 4, borderRadius: 24, border: "1px solid #E7E4DD", background: "rgba(255,255,255,0.85)" }}>
      {([[false, "Bridge", "Best route"], [true, `Native ${plan.symbol}`, "1:1 via Circle CCTP"]] as const).map(([c, title, sub]) => {
        const on = c === circle;
        return (
          <button key={title} type="button" aria-pressed={on} disabled={locked} onClick={() => choose(c)}
            style={{ padding: "0.45rem 1.1rem", borderRadius: 999, border: "none", textAlign: "left", cursor: locked ? "default" : "pointer", opacity: locked && !on ? 0.45 : 1, background: on ? "#3D5AF1" : "transparent", boxShadow: on ? "0 6px 16px rgba(61,90,241,0.3)" : "none" }}>
            <span style={{ display: "block", fontSize: 13, fontWeight: 800, color: on ? "#fff" : "#111827" }}>{title}</span>
            <span style={{ display: "block", fontSize: 10.5, color: on ? "rgba(255,255,255,0.8)" : "#6B7280" }}>{sub}</span>
          </button>
        );
      })}
    </div>
  );

  const wait = <div style={{ height: 360, borderRadius: 24, background: "rgba(255,255,255,0.7)" }} />;
  return (
    <div data-move-sheet role="dialog" aria-modal="true" aria-label={`Move ${plan.symbol}`} aria-hidden={away} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1000, display: away ? "none" : "block", overflowY: "auto", overscrollBehavior: "contain", background: "rgba(7,11,38,0.62)", padding: "clamp(10px, 5vh, 56px) clamp(8px, 2vw, 24px) 24px" }}>
      <div ref={box} style={{ maxWidth: h.kind === "earn" ? 1060 : 980, margin: "0 auto", borderRadius: 28, background: "linear-gradient(180deg, #F4F6FF 0%, #E9EDFE 100%)", boxShadow: "0 40px 90px -30px rgba(4,7,28,0.85)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 16px 16px 22px", borderRadius: "28px 28px 0 0", color: "#fff", background: "radial-gradient(80% 220% at 50% 0%, #16227A 0%, #0A1036 70%)" }}>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px" }}>
              {path.map((p, i) => <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>{i > 0 && <ArrowRight size={16} color="#48E2A0" />}<End end={p} size={26} /></span>)}
            </div>
            <span style={{ fontSize: 13.5, color: "#B9C5F7", lineHeight: 1.45 }}>{plan.note} Check it here, then sign in your wallet.</span>
          </div>
          <button ref={closeBtn} type="button" aria-label="Close" onClick={onClose} style={{ flex: "none", width: 38, height: 38, borderRadius: "50%", border: "1px solid rgba(157,180,255,0.4)", background: "rgba(255,255,255,0.08)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}><X size={18} /></button>
        </div>
        <div style={{ padding: "clamp(12px, 2vw, 22px)" }}>
          {ways}
          {noToken && h.kind === "route" ? (
            <p role="status" style={{ margin: 0, padding: "40px 16px", textAlign: "center", fontSize: 15, lineHeight: 1.6, color: "#1F2A44" }}>There's no route for {plan.symbol} from here right now. Nothing was sent.</p>
          ) : (
            <Suspense fallback={wait}>
              {h.kind === "circle-usdc" && <NativeCctpBridge address={address} provider={provider} prefill={{ chain: h.chain, amount: h.amount }} onMove={onMove} />}
              {h.kind === "circle-token" && <NativeEurcBridge address={address} provider={provider} prefill={{ token: h.token, chain: h.chain, amount: h.amount }} onMove={onMove} />}
              {h.kind === "route" && <AnyRouteBridge title={h.title} address={address} provider={provider} onConnect={onConnect} onMove={onMove} onNoToken={() => setNoToken(true)}
                defaults={{ fromChainId: h.from.chainId, fromToken: h.from.address, toChainId: h.to.chainId, toToken: h.to.address }}
                prefill={{ fromChainId: h.from.chainId, fromToken: h.from.address, toChainId: h.to.chainId, toToken: h.to.address, amount: h.amount, n: 0 }} />}
              {h.kind === "swap" && <BestPriceSwap address={address} provider={provider} onConnect={onConnect} prefill={{ from: h.from, to: h.to, amount: h.amount }} onMove={onMove} />}
              {h.kind === "earn" && <MorphoMainnet browserAddress={address} provider={provider} onConnect={onConnect} start={{ action: h.action, asset: h.asset, chain: h.chain, amount: h.amount, vault: h.vault }} onMove={onMove} />}
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}
