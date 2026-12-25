import { useState } from "react";
import { EURC_LOGO, USDC_LOGO } from "./tokenLogos";

// Token logos. USDC, EURC, cirBTC and WETH are FlowFi's own copies of the official marks (the same ones the map, the
// Dashboard and Gateway show), so they never depend on another site. USYC still comes from Circle's documentation site.
export const TOKEN_LOGO: Record<string, string> = {
  USDC: USDC_LOGO,
  EURC: EURC_LOGO,
  CIRBTC: "/logos/cirbtc.svg",
  WETH: "/logos/ethereum.svg",
  USYC: "https://mintcdn.com/circle-167b8d39/aiB-bUrkHkvhZQyE/images/assets/USYC_Token.png?fit=max&auto=format&n=aiB-bUrkHkvhZQyE&q=85&s=bcff561a269ee14bdc298ea324250f8f",
  // Trending on Arc tokens: the logos their teams set on DexScreener.
  ARGUS: "https://cdn.dexscreener.com/cms/images/0lkViejHOEfB3StE",
  AF: "https://cdn.dexscreener.com/cms/images/LqcwsWhiWSmC1ZEr",
  COOL: "https://cdn.dexscreener.com/cms/images/kOZOtzEDHX4sp77k",
  ASTOCK: "https://cdn.dexscreener.com/cms/images/sonQ5TksDq_VEPd2",
  TOLLY: "https://cdn.dexscreener.com/cms/images/2yb49AeWGeqqurgS",
};

const TOKEN_FALLBACK: Record<string, { letter: string; color: string }> = {
  USDC: { letter: "$", color: "#2775CA" },
  EURC: { letter: "€", color: "#2775CA" },
  USYC: { letter: "Y", color: "#F59E0B" },
  CIRBTC: { letter: "₿", color: "#C2410C" },
  WETH: { letter: "Ξ", color: "#627EEA" },
};

/** `src`: a picture for a token that has none above. */
export function TokenIcon({ symbol, size = 32, src }: { symbol: string; size?: number; src?: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const key = symbol.toUpperCase();
  const logo = TOKEN_LOGO[key] ?? src;
  const fallback = TOKEN_FALLBACK[key] ?? { letter: symbol.charAt(0), color: "#6D5EF7" };

  if (logo && !imgFailed) {
    return (
      <div style={{ width: size, height: size, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <img
          src={logo}
          width={size} height={size} alt={symbol}
          style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div style={{ width: size, height: size, borderRadius: "50%", background: fallback.color, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, color: "#fff", fontWeight: 700, fontSize: size * 0.45 }}>
      {fallback.letter}
    </div>
  );
}
