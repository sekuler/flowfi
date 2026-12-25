import type { Chain } from "viem";
import { mainnet, base, arbitrum, avalanche, worldchain } from "viem/chains";
import { arcMainnet } from "../chains";

// The networks and tokens Circle Gateway holds a balance for. Used by the Gateway page and by the Copilot, so both know
// the same ones. They match the definitions in Circle's kit (see GatewayMainnet.tsx).

export type GToken = "USDC" | "EURC" | "cirBTC";
export const TOKEN_LIST: GToken[] = ["USDC", "EURC", "cirBTC"];
export const DECIMALS: Record<GToken, number> = { USDC: 6, EURC: 6, cirBTC: 8 };

export interface GChain { key: string; name: string; domain: number; chain: Chain; tokens: Partial<Record<GToken, `0x${string}`>>; explorer: string; slow: boolean; gas: string }
export const CHAINS: GChain[] = [
  { key: "arc", name: "Arc", domain: 26, chain: arcMainnet, explorer: "https://arc.etherscan.io", slow: false, gas: "USDC",
    tokens: { USDC: "0x3600000000000000000000000000000000000000", EURC: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", cirBTC: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0" } },
  { key: "base", name: "Base", domain: 6, chain: base, explorer: "https://basescan.org", slow: true, gas: "ETH",
    tokens: { USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", EURC: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42" } },
  { key: "ethereum", name: "Ethereum", domain: 0, chain: mainnet, explorer: "https://etherscan.io", slow: true, gas: "ETH",
    tokens: { USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", EURC: "0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c", cirBTC: "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E" } },
  { key: "arbitrum", name: "Arbitrum", domain: 3, chain: arbitrum, explorer: "https://arbiscan.io", slow: true, gas: "ETH",
    tokens: { USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" } },
  { key: "avalanche", name: "Avalanche", domain: 1, chain: avalanche, explorer: "https://snowtrace.io", slow: false, gas: "AVAX",
    tokens: { USDC: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", EURC: "0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD" } },
  { key: "worldchain", name: "World Chain", domain: 14, chain: worldchain, explorer: "https://worldscan.org", slow: true, gas: "ETH",
    tokens: { USDC: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1", EURC: "0x1C60ba0A0eD1019e8Eb035E6daF4155A5cE2380B" } },
];
export const chainsFor = (t: GToken) => CHAINS.filter((c) => !!c.tokens[t]);
