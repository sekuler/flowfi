import { useState, useEffect } from "react";
import { useTxFeature } from "../txTracking";
import type { EIP1193Provider } from "viem";
import { ARC_MAINNET_CHAIN_ID } from "../chains";
import ArcTokenStrip from "./ArcTokenStrip";
import BestPriceSwap from "./BestPriceSwap";
import AnyRouteBridge, { type BridgeToPick } from "./AnyRouteBridge";
import { COPILOT_PREFILL_EVENT, type CopilotPrefill } from "../copilotPrefill";

// Swap page. "Best price": FlowFi compares KyberSwap, De¹, Uniswap and LI.FI for Arc tokens.
// "Any token": FlowFi's own route screen (AnyRouteBridge.tsx, same as the Bridge page), starting on Arc USDC -> Arc EURC.
const ARC_MAINNET_USDC = "0x3600000000000000000000000000000000000000";
// EURC on Arc Mainnet, from Circle's official EURC contract address list.
const ARC_MAINNET_EURC = "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1";
const SWAP_DEFAULTS = { fromChainId: ARC_MAINNET_CHAIN_ID, fromToken: ARC_MAINNET_USDC, toChainId: ARC_MAINNET_CHAIN_ID, toToken: ARC_MAINNET_EURC };

export default function MainnetSwap({ address, provider, onConnect }: { address?: string; provider?: EIP1193Provider; onConnect?: () => void }) {
  const [toPick, setToPick] = useState<BridgeToPick | null>(null);
  // "best": FlowFi compares KyberSwap, De¹, Uniswap and LI.FI quotes for Arc tokens. "any": FlowFi's own route screen.
  const [mode, setMode] = useState<"best" | "any">("best");
  useTxFeature(mode === "best" ? "swap-best" : "swap-any");
  // A Copilot swap prefill always lands on Best price (BestPriceSwap fills the form).
  useEffect(() => {
    const onFill = (e: Event) => { if ((e as CustomEvent<CopilotPrefill>).detail?.kind === "swap") setMode("best"); };
    window.addEventListener(COPILOT_PREFILL_EVENT, onFill);
    return () => window.removeEventListener(COPILOT_PREFILL_EVENT, onFill);
  }, []);

  return (
    <div style={{ position: "relative", maxWidth: 900, margin: "0 auto", padding: "1rem 0.75rem 1.5rem" }}>
      <div aria-hidden style={{ position: "absolute", inset: 0, borderRadius: 32, overflow: "hidden", background: "linear-gradient(180deg,#F7F8FF 0%,#EEF1FE 100%)", pointerEvents: "none" }}>
        <div style={{ position: "absolute", top: -140, left: "50%", transform: "translateX(-50%)", width: 620, height: 380, background: "radial-gradient(closest-side, rgba(61,90,241,0.16), rgba(96,165,250,0.12) 60%, transparent)", filter: "blur(30px)" }} />
      </div>

      <div style={{ position: "relative", zIndex: 1 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 10, margin: "0 auto 12px" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 7, background: "rgba(255,255,255,0.85)", border: "1px solid #E7E4DD", padding: "5px 13px", borderRadius: 999 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22C55E", boxShadow: "0 0 0 3px rgba(34,197,94,0.18)" }} />
          <span style={{ fontSize: 11.5, color: "#2B45C9", fontWeight: 700 }}>Arc Mainnet · real funds, real fees</span>
        </div>
        <div style={{ display: "flex", gap: 4, padding: 4, background: "rgba(255,255,255,0.85)", border: "1px solid #E7E4DD", borderRadius: 999, width: "fit-content", maxWidth: "100%" }}>
          {([
            { k: "best", t: "Best price", sub: "KyberSwap + De¹ + Uniswap + LI.FI" },
            { k: "any", t: "FlowFi Swap", sub: "Best route, any token" },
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
        </div>

        {mode === "best" && <BestPriceSwap address={address} provider={provider} onConnect={onConnect} />}

        {mode === "any" && <>
          <div style={{ maxWidth: 880, margin: "0 auto" }}>
            <ArcTokenStrip chainId={ARC_MAINNET_CHAIN_ID} label="Swap to" initialSelected={ARC_MAINNET_EURC}
              onPick={(t) => {
                // Picking USDC means "swap into USDC", so the source becomes EURC; anything else swaps from USDC.
                const intoUsdc = t.address.toLowerCase() === ARC_MAINNET_USDC.toLowerCase();
                setToPick((p) => ({ address: t.address, from: intoUsdc ? ARC_MAINNET_EURC : ARC_MAINNET_USDC, n: (p?.n ?? 0) + 1 }));
              }} />
          </div>
          <AnyRouteBridge title="Swap" defaults={SWAP_DEFAULTS} address={address} provider={provider} onConnect={onConnect} toPick={toPick} />
        </>}
      </div>
    </div>
  );
}
