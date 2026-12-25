import { useState, useEffect, lazy, Suspense } from "react";
import { useTxFeature } from "../txTracking";
import type { EIP1193Provider } from "viem";
import { SOURCE_CHAINS } from "./cctpSourceChains";
import { useOpened } from "../activity";
// Circle's Bridge Kit is large, so the native tabs load only when opened (the page starts on Any token).
const NativeCctpBridge = lazy(() => import("./NativeCctpBridge"));
const NativeEurcBridge = lazy(() => import("./NativeEurcBridge"));
// Loaded only when the Sui tab is opened, so the Sui SDK never slows down the rest of the app.
const SuiCctpBridge = lazy(() => import("./SuiCctpBridge"));
import ArcTokenStrip from "./ArcTokenStrip";
import AnyRouteBridge, { type BridgeToPick } from "./AnyRouteBridge";
import { ARC_MAINNET_CHAIN_ID } from "../chains";
import { takeCopilotPrefill, clearCopilotPrefill, COPILOT_PREFILL_EVENT, type CopilotPrefill } from "../copilotPrefill";

export default function MainnetBridge({ address, provider, onConnect }: { address?: string; provider?: EIP1193Provider; onConnect?: () => void }) {
  const [mode, setMode] = useState<"cctp" | "lifi" | "eurc" | "sui">(() => {
    try {
      const m = sessionStorage.getItem("flowfi-bridge-mode");
      return m === "cctp" || m === "sui" ? m : "lifi";
    } catch { return "lifi"; }
  });
  useEffect(() => { try { sessionStorage.removeItem("flowfi-bridge-mode"); } catch { /* ignore */ } }, []);
  useOpened("mainnetbridge", (part) => { if (part === "cctp" || part === "eurc" || part === "sui" || part === "lifi") setMode(part); });
  useTxFeature(mode === "lifi" ? "any-bridge" : mode === "sui" ? "native-sui" : "native");
  // Copilot prefill ("bridge 2 USDC from Base to Arc"): source chain's USDC + amount, into Arc USDC.
  const [copilotFill, setCopilotFill] = useState<{ fromChain: string; amount: string; n: number } | null>(() => {
    const p = takeCopilotPrefill("bridge");
    return p ? { fromChain: p.fromChain, amount: p.amount, n: 0 } : null;
  });
  useEffect(() => {
    const onFill = (e: Event) => {
      const p = (e as CustomEvent<CopilotPrefill>).detail;
      if (p?.kind !== "bridge") return;
      clearCopilotPrefill();
      setMode("lifi");
      setCopilotFill((prev) => ({ fromChain: p.fromChain, amount: p.amount, n: (prev?.n ?? 0) + 1 }));
    };
    window.addEventListener(COPILOT_PREFILL_EVENT, onFill);
    return () => window.removeEventListener(COPILOT_PREFILL_EVENT, onFill);
  }, []);
  const [toPick, setToPick] = useState<BridgeToPick | null>(null);
  const copilotSource = copilotFill ? SOURCE_CHAINS.find((c) => c.key === copilotFill.fromChain) : undefined;
  const [rotatingIdx, setRotatingIdx] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => setRotatingIdx((i) => (i + 1) % SOURCE_CHAINS.length), 2200);
    return () => clearInterval(interval);
  }, []);

  const [infoOpen, setInfoOpen] = useState(false);

  return (
    <div style={{ position: "relative", maxWidth: 900, margin: "0 auto", padding: "1rem 0.75rem 1.5rem" }}>
      <div aria-hidden style={{ position: "absolute", inset: 0, borderRadius: 32, overflow: "hidden", background: "linear-gradient(180deg,#F7F8FF 0%,#EEF1FE 100%)", pointerEvents: "none" }}>
        <div style={{ position: "absolute", top: -140, left: "50%", transform: "translateX(-50%)", width: 620, height: 380, background: "radial-gradient(closest-side, rgba(61,90,241,0.16), rgba(96,165,250,0.12) 60%, transparent)", filter: "blur(30px)" }} />
      </div>

      <div style={{ position: "relative", zIndex: 1 }}>

        {mode === "cctp" && (
          <div key="native-hero" style={{ animation: "flowfi-fade-in 0.35s ease" }}>
            <h1 className="flowfi-display" style={{ fontSize: 30, fontWeight: 700, color: "#111827", margin: "16px 0 8px", lineHeight: 1.15, textAlign: "center" }}>
              Send USDC from{" "}
              <span key={rotatingIdx} style={{ color: "#3D5AF1", display: "inline-block" }}>{SOURCE_CHAINS[rotatingIdx].name}</span>{" "}
              to Arc
            </h1>
            <p style={{ fontSize: 13.5, color: "#6B7280", margin: "0 auto 20px", maxWidth: 470, textAlign: "center", lineHeight: 1.55 }}>
              Native USDC over Circle CCTP V2: it's burned on the source chain and minted fresh on Arc, with no wrapped tokens. Need a different asset? Switch to the Any token tab.
            </p>
          </div>
        )}

        {mode === "sui" && (
          <div key="sui-hero" style={{ animation: "flowfi-fade-in 0.35s ease" }}>
            <h1 className="flowfi-display" style={{ fontSize: 30, fontWeight: 700, color: "#111827", margin: "16px 0 8px", lineHeight: 1.15, textAlign: "center" }}>
              Send USDC from <span style={{ color: "#3D5AF1" }}>Sui</span> to Arc
            </h1>
            <p style={{ fontSize: 13.5, color: "#6B7280", margin: "0 auto 20px", maxWidth: 470, textAlign: "center", lineHeight: 1.55 }}>
              Native USDC over Circle CCTP V2: it's burned on Sui and minted fresh on Arc, with no wrapped tokens. Connect a Sui wallet to send, and your Arc wallet to receive.
            </p>
          </div>
        )}

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 10, margin: "0 auto 10px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 7, background: "rgba(255,255,255,0.85)", border: "1px solid #E7E4DD", padding: "5px 13px", borderRadius: 999 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22C55E", boxShadow: "0 0 0 3px rgba(34,197,94,0.18)" }} />
          <span style={{ fontSize: 11.5, color: "#2B45C9", fontWeight: 700 }}>Arc Mainnet · real funds, real fees</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 4, padding: 4, background: "rgba(255,255,255,0.85)", border: "1px solid #E7E4DD", borderRadius: 24, width: "fit-content", maxWidth: "100%" }}>
          {([
            { k: "lifi", t: "Any token", sub: "Best route, any chain" },
            { k: "cctp", t: "Native USDC", sub: "1:1 via Circle CCTP" },
            { k: "eurc", t: "EURC, cirBTC & WETH", sub: "1:1 via Circle CCTP" },
            { k: "sui", t: "USDC from Sui", sub: "1:1 via Circle CCTP" },
          ] as const).map((tab) => {
            const on = mode === tab.k;
            return (
              <button key={tab.k} onClick={() => setMode(tab.k)}
                style={{ padding: "0.45rem 1rem", borderRadius: 999, border: "none", cursor: "pointer", textAlign: "left", background: on ? "#3D5AF1" : "transparent", boxShadow: on ? "0 6px 16px rgba(61,90,241,0.3)" : "none", transition: "all 0.2s" }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: on ? "#fff" : "#111827" }}>{tab.t}</div>
                <div style={{ fontSize: 10.5, color: on ? "rgba(255,255,255,0.8)" : "#6B7280" }}>{tab.sub}</div>
              </button>
            );
          })}
        </div>
        <span style={{ position: "relative", display: "inline-flex" }} onMouseEnter={() => setInfoOpen(true)} onMouseLeave={() => setInfoOpen(false)}>
          <button type="button" aria-label="About routes on Arc mainnet" aria-expanded={infoOpen} onClick={() => setInfoOpen((o) => !o)} onBlur={() => setInfoOpen(false)}
            style={{ width: 32, height: 32, borderRadius: 999, border: "1px solid #FDE68A", background: "#FFFBEB", color: "#92400E", fontSize: 14, fontWeight: 800, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>i</button>
          {infoOpen && (
            <span role="tooltip" style={{ position: "absolute", zIndex: 30, top: "calc(100% + 8px)", right: 0, width: 260, padding: "8px 12px", borderRadius: 12, background: "#FFFBEB", border: "1px solid #FDE68A", fontSize: 12, color: "#92400E", lineHeight: 1.45, boxShadow: "0 12px 30px -18px rgba(0,0,0,0.35)" }}>
              Arc mainnet is new. Some routes, especially out of Arc, may be limited or unavailable.
            </span>
          )}
        </span>
        </div>

        <>
          {mode === "cctp" && address && (
            <Suspense fallback={<div style={{ maxWidth: 480, margin: "0 auto", height: 420, background: "#fff", border: "1px solid #E7E4DD", borderRadius: 28 }} />}>
              <NativeCctpBridge key={address} address={address} provider={provider} />
            </Suspense>
          )}
          {mode === "cctp" && !address && (
            <div style={{ maxWidth: 480, margin: "0 auto", background: "#fff", border: "1px solid #E7E4DD", borderRadius: 24, padding: "2rem", textAlign: "center", color: "#6B7280", fontSize: 13 }}>
              Connect your wallet to use the native CCTP bridge.
            </div>
          )}

          {mode === "eurc" && address && (
            <Suspense fallback={<div style={{ maxWidth: 480, margin: "0 auto", height: 420, background: "#fff", border: "1px solid #E7E4DD", borderRadius: 28 }} />}>
              <NativeEurcBridge key={address} address={address} provider={provider} />
            </Suspense>
          )}
          {mode === "eurc" && !address && (
            <div style={{ maxWidth: 480, margin: "0 auto", background: "#fff", border: "1px solid #E7E4DD", borderRadius: 24, padding: "2rem", textAlign: "center", color: "#6B7280", fontSize: 13 }}>
              Connect your wallet to use the native EURC bridge.
            </div>
          )}

          {mode === "sui" && address && (
            <Suspense fallback={<div style={{ maxWidth: 480, margin: "0 auto", height: 420, background: "#fff", border: "1px solid #E7E4DD", borderRadius: 28 }} />}>
              <SuiCctpBridge key={address} address={address} provider={provider} />
            </Suspense>
          )}
          {mode === "sui" && !address && (
            <div style={{ maxWidth: 480, margin: "0 auto", background: "#fff", border: "1px solid #E7E4DD", borderRadius: 24, padding: "2rem", textAlign: "center", color: "#6B7280", fontSize: 13 }}>
              Connect your wallet to choose where your USDC arrives on Arc.
            </div>
          )}

          {/* FlowFi's own bridge: one route list from several sources (LI.FI, direct Relay), see AnyRouteBridge.tsx. */}
          {mode === "lifi" && (
            <>
              <div style={{ maxWidth: 880, margin: "0 auto" }}>
                <ArcTokenStrip chainId={ARC_MAINNET_CHAIN_ID} label="Bridge into"
                  onPick={(t) => setToPick((p) => ({ address: t.address, n: (p?.n ?? 0) + 1 }))} />
              </div>
              <AnyRouteBridge address={address} provider={provider} toPick={toPick} onConnect={onConnect}
                prefill={copilotSource && copilotFill ? { fromChainId: copilotSource.chain.id, fromToken: copilotSource.usdc, amount: copilotFill.amount, n: copilotFill.n } : null} />
            </>
          )}
        </>
      </div>
    </div>
  );
}
