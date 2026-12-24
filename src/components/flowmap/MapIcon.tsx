import { useState, type ReactNode } from "react";
import { PiggyBank } from "lucide-react";
import { TokenIcon } from "../TokenIcon";
import { EURC_LOGO, USDC_LOGO } from "../tokenLogos";

/** A round picture with a letter in its place when the picture doesn't load. */
export function RoundImg({ src, name, size }: { src: string | null; name: string; size: number }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: "50%", background: "#3D5AF1", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.42, fontWeight: 700 }}>{name.charAt(0).toUpperCase()}</span>;
  return <img src={src} alt="" width={size} height={size} draggable={false} onError={() => setBad(true)} style={{ width: size, height: size, borderRadius: "50%", display: "block", background: "#fff", boxSizing: "border-box", ...(src.includes("aave") ? { objectFit: "contain", padding: size * 0.16 } : { objectFit: "cover" }) }} />;
}

// Coins that can be chosen without having any, so no picture comes with a balance. USDG: Global Dollar's mark, from the
// Trust Wallet asset list under Paxos' own contract address.
const KNOWN: Record<string, string> = { cirBTC: "/logos/cirbtc.svg", USDG: "/logos/usdg.png", ETH: "/logos/ethereum.svg" };

/** FlowFi's own logos for the tokens it knows, the one sent with the balance for the rest. */
export function CoinIcon({ symbol, icon, size }: { symbol: string; icon?: string | null; size: number }) {
  if (symbol === "USDC" || symbol === "EURC") return <RoundImg src={symbol === "USDC" ? USDC_LOGO : EURC_LOGO} name={symbol} size={size} />;
  if (KNOWN[symbol]) return <RoundImg src={KNOWN[symbol]} name={symbol} size={size} />;
  return icon ? <RoundImg src={icon} name={symbol} size={size} /> : <TokenIcon symbol={symbol} size={size} />;
}

/** A token with the network it is on in its corner, as in the token lists of the Bridge page. */
export function OnNet({ net, size, children }: { net: { icon: string | null; name: string } | null; size: number; children: ReactNode }) {
  if (!net) return <>{children}</>;
  const s = Math.max(11, Math.round(size * 0.4)), edge = size > 40 ? 3 : 2;
  return (
    <span aria-hidden="true" style={{ position: "relative", display: "block", flex: "none", width: size, height: size }}>
      {children}
      <span style={{ position: "absolute", right: -Math.round(s * 0.28), bottom: -Math.round(s * 0.22), borderRadius: "50%", border: `${edge}px solid #0F1747`, background: "#0F1747", boxShadow: "0 0 0 1px rgba(157,180,255,0.45)" }}><RoundImg src={net.icon} name={net.name} size={s} /></span>
    </span>
  );
}

export function EarnIcon({ size }: { size: number }) {
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: "50%", background: "linear-gradient(140deg, #35D39A 0%, #0E9F8E 100%)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}><PiggyBank size={size * 0.52} strokeWidth={1.9} /></span>;
}
