import type { Chain } from "viem";
import {
  mainnet, base, arbitrum, optimism, polygon, avalanche,
  unichain, linea, sonic, worldchain, monad, sei, xdc, hyperEvm, ink, plumeMainnet, morph, codex,
} from "viem/chains";

// Source chains for the native USDC bridge into Arc (Circle CCTP V2). Kept in its own small file so pages that
// only need the list (chain names, logos) don't load Circle's Bridge Kit with it.
export interface SourceChain {
  key: string;
  name: string;
  chain: Chain;
  domain: number;
  usdc: `0x${string}`;
  fastTransfer: boolean;
  logo: string; // DefiLlama's public chain-icon CDN; falls back to a letter badge on load failure
}

const LLAMA_ICON = (key: string) => `https://icons.llamao.fi/icons/chains/rsz_${key}.jpg`;

export const SOURCE_CHAINS: SourceChain[] = [
  { key: "ethereum", name: "Ethereum", chain: mainnet, domain: 0, usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", fastTransfer: true, logo: LLAMA_ICON("ethereum") },
  { key: "avalanche", name: "Avalanche", chain: avalanche, domain: 1, usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", fastTransfer: false, logo: LLAMA_ICON("avalanche") },
  { key: "optimism", name: "Optimism", chain: optimism, domain: 2, usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", fastTransfer: true, logo: LLAMA_ICON("optimism") },
  { key: "arbitrum", name: "Arbitrum", chain: arbitrum, domain: 3, usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", fastTransfer: true, logo: LLAMA_ICON("arbitrum") },
  { key: "base", name: "Base", chain: base, domain: 6, usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", fastTransfer: true, logo: LLAMA_ICON("base") },
  { key: "polygon", name: "Polygon", chain: polygon, domain: 7, usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", fastTransfer: false, logo: LLAMA_ICON("polygon") },
  { key: "unichain", name: "Unichain", chain: unichain, domain: 10, usdc: "0x078D782b760474a361dDA0AF3839290b0EF57AD6", fastTransfer: true, logo: LLAMA_ICON("unichain") },
  { key: "linea", name: "Linea", chain: linea, domain: 11, usdc: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", fastTransfer: true, logo: LLAMA_ICON("linea") },
  { key: "codex", name: "Codex", chain: codex, domain: 12, usdc: "0xd996633a415985DBd7D6D12f4A4343E31f5037cf", fastTransfer: true, logo: LLAMA_ICON("codex") },
  { key: "sonic", name: "Sonic", chain: sonic, domain: 13, usdc: "0x29219dd400f2Bf60E5a23d13Be72B486D4038894", fastTransfer: false, logo: LLAMA_ICON("sonic") },
  { key: "worldchain", name: "World Chain", chain: worldchain, domain: 14, usdc: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1", fastTransfer: true, logo: LLAMA_ICON("world-chain") },
  { key: "monad", name: "Monad", chain: monad, domain: 15, usdc: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", fastTransfer: false, logo: LLAMA_ICON("monad") },
  { key: "sei", name: "Sei", chain: sei, domain: 16, usdc: "0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392", fastTransfer: false, logo: LLAMA_ICON("sei") },
  { key: "xdc", name: "XDC", chain: xdc, domain: 18, usdc: "0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1", fastTransfer: false, logo: LLAMA_ICON("xdc") },
  { key: "hyperevm", name: "HyperEVM", chain: hyperEvm, domain: 19, usdc: "0xb88339CB7199b77E23DB6E890353E22632Ba630f", fastTransfer: false, logo: LLAMA_ICON("hyperliquid") },
  { key: "ink", name: "Ink", chain: ink, domain: 21, usdc: "0x2D270e6886d130D724215A266106e6832161EAEd", fastTransfer: true, logo: LLAMA_ICON("ink") },
  { key: "plume", name: "Plume", chain: plumeMainnet, domain: 22, usdc: "0x222365EF19F7947e5484218551B56bb3965Aa7aF", fastTransfer: true, logo: LLAMA_ICON("plume") },
  { key: "morph", name: "Morph", chain: morph, domain: 30, usdc: "0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B", fastTransfer: true, logo: LLAMA_ICON("morph") },
];
