// @vitest-environment happy-dom
// The route list before a wallet is connected: Relay's and Eco's prices are there too, asked with addresses nobody owns,
// and with a wallet they are asked for that wallet only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ME, close, hasButton, json, open, text, type, wait } from "../test/bridgeHarness";

vi.mock("@lifi/sdk", () => ({}));
vi.mock("./lifiRead", () => ({ balancesOf: async () => ({}) }));
vi.mock("./multiWallets", () => ({ useSolanaWallet: () => ({}), useBitcoinWallet: () => ({}), listSolanaWallets: () => [], listBitcoinWallets: () => [], bitcoinWalletClient: async () => null }));
vi.mock("./flowfiRoute", () => ({ flowfiRouteQuote: async () => null, runFlowfiRoute: async () => { throw new Error("not here"); } }));
import AnyRouteBridge from "./AnyRouteBridge";

const DEAD = "0x000000000000000000000000000000000000dEaD", INCINERATOR = "1nc1nerator11111111111111111111111111111111";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", ARC_USDC = "0x3600000000000000000000000000000000000000", SOL = "11111111111111111111111111111111", SOLANA = 1151111081099710;
const usdc = (chainId: number, address: string) => ({ chainId, address, symbol: "USDC", name: "USDC", decimals: 6, priceUSD: "1" });
let asked: { to: string; body: any }[];
beforeEach(() => {
  vi.useFakeTimers(); asked = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, o?: { body?: string }) => {
    if (o?.body) asked.push({ to: u, body: JSON.parse(o.body) });
    if (u.includes("/lifi-proxy/chains")) return json({ chains: [{ id: 8453, name: "Base", chainType: "EVM" }, { id: 5042, name: "Arc", chainType: "EVM" }, { id: SOLANA, name: "Solana", chainType: "SVM" }] });
    if (u.includes("/lifi-proxy/tokens")) return json({ tokens: { 8453: [usdc(8453, BASE_USDC)], 5042: [usdc(5042, ARC_USDC)], [SOLANA]: [{ chainId: SOLANA, address: SOL, symbol: "SOL", name: "SOL", decimals: 9, priceUSD: "60" }] } });
    if (u.includes("/advanced/routes")) return json({ routes: [{ id: "a", toAmount: "99700000", steps: [{ tool: "across", toolDetails: { key: "across", name: "Across" }, estimate: { executionDuration: 5 } }] }] });
    if (u === "/api/relay/quote/v3") return json({ steps: [], details: { currencyOut: { amount: "99950000", minimumAmount: "99900000" }, timeEstimate: 1 } });
    if (u === "/api/eco/v1/quotes") return json({ execution: { transaction: {} }, destination: { amountOut: "99980000" } });
    return json({});
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const show = async (props: object = {}) => { await open(AnyRouteBridge as never, props as never); await wait(0); };
const bodies = (to: string) => asked.filter((a) => a.to === to).map((a) => a.body);

describe("prices without a wallet", () => {
  it("Relay and Eco are in the list next to LI.FI, and nothing can be sent", async () => {
    await show(); await type("100"); await wait(1000);
    for (const n of ["Across", "Relay", "Eco"]) expect(text()).toContain(n);
    expect(bodies("/api/relay/quote/v3").at(-1)).toMatchObject({ user: DEAD, originChainId: 8453, destinationChainId: 5042, amount: "100000000" });
    expect(bodies("/api/eco/v1/quotes").at(-1)).toMatchObject({ source: { funder: DEAD }, destination: { recipient: DEAD } });
    expect(bodies("/api/lifi-proxy/advanced/routes").at(-1)).not.toHaveProperty("fromAddress");
    expect(text()).toContain("Connect your wallet"); expect(hasButton(/^Bridge/)).toBe(false);
  });
  it("from Solana with only the Arc wallet connected: the receiver is the user, the sender a placeholder", async () => {
    await show({ address: ME, provider: {}, defaults: { fromChainId: SOLANA, fromToken: SOL, toChainId: 5042, toToken: ARC_USDC } }); await type("2"); await wait(1000);
    expect(bodies("/api/relay/quote/v3").at(-1)).toMatchObject({ user: INCINERATOR, recipient: ME, originChainId: 792703809 }); expect(text()).toContain("Relay");
  });
  it("with the wallet connected, only that wallet is asked for", async () => {
    await show({ address: ME, provider: {} }); await type("100"); await wait(1000);
    expect(bodies("/api/relay/quote/v3").length).toBeGreaterThan(0); expect(JSON.stringify(asked)).not.toMatch(/dEaD/); expect(bodies("/api/eco/v1/quotes").at(-1)).toMatchObject({ source: { funder: ME }, destination: { recipient: ME } });
  });
});
