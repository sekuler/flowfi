// A route through LI.FI or Relay is only offered through a contract FlowFi has recorded (bridgeContracts.ts), and a
// Relay bridge deposit is only offered when the quote's order pays the connected wallet and the deposit's own calldata
// carries that order's id. These checks run on the quote before it is ever shown, using the same code the send path
// uses, so a route that wouldn't deliver to the user is simply never listed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@lifi/sdk", () => ({ createClient: vi.fn(), executeRoute: vi.fn() }));
vi.mock("@lifi/sdk-provider-ethereum", () => ({ EthereumProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-solana", () => ({ SolanaProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-bitcoin", () => ({ BitcoinProvider: vi.fn() }));
vi.mock("./multiWallets", () => ({ getSolanaWallet: vi.fn(), bitcoinWalletClient: vi.fn() }));
vi.mock("../txTracking", () => ({ trackLifiRoute: vi.fn() }));

// Recorded (pinned) addresses — the real ones from bridgeContracts.ts.
const LIFI_DIAMOND = "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae";
const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
const ERC20_ROUTER = "0x0729e2a4716d9f7dd17858d5d504426d228697f7";
const APPROVAL_PROXY = "0x5567954cd026cebfe486062cb75848e0f1c12e58";
// An address only ever seen in a live list, never recorded in the app.
const UNRECORDED = "0x00000000000000000000000000000000deadbeef";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const USER = "0x000077d4cad5a94a505caea8d5a5c4c4eff969da";
const OTHER = "0x00000000000000000000000000000000000000ff";

let lists: { lifi?: unknown; relay?: unknown };
async function load(l: { lifi?: unknown; relay?: unknown }) {
  lists = l; vi.resetModules();
  return import("./bridgeExec");
}
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  const b = url.startsWith("/api/lifi-proxy/chains") ? lists.lifi : url.startsWith("/api/relay/chains") ? lists.relay : undefined;
  if (b === undefined) throw new Error("network down");
  return { json: async () => b };
})));
afterEach(() => vi.unstubAllGlobals());

const ORDER_ID = `0x${"cd".repeat(32)}`;
const orderPaying = (who: string, currency: string, min = "1") => ({
  protocol: { v2: { orderId: ORDER_ID, orderData: { inputs: [{ payment: {}, refunds: [{ recipient: who }] }], output: { payments: [{ recipient: who, currency, minimumAmount: min }], calls: [] } } } },
  details: { currencyOut: { minimumAmount: min } },
});

describe("LI.FI diamond is taken from the recorded set, not the live list", () => {
  it("offers a route that approves the recorded diamond", async () => {
    const { lifiRouteAllowed } = await load({ lifi: { chains: [{ id: 1, diamondAddress: LIFI_DIAMOND }] } });
    expect(await lifiRouteAllowed({ steps: [{ estimate: { approvalAddress: LIFI_DIAMOND } }] })).toBe(true);
  });
  it("ignores a diamond the live list adds but the app hasn't recorded", async () => {
    // The live list carries both the recorded diamond and an unrecorded one; only the recorded one is honored.
    const { lifiRouteAllowed } = await load({ lifi: { chains: [{ id: 1, diamondAddress: LIFI_DIAMOND }, { id: 999, diamondAddress: UNRECORDED }] } });
    expect(await lifiRouteAllowed({ steps: [{ estimate: { approvalAddress: UNRECORDED } }] })).toBe(false);
    expect(await lifiRouteAllowed({ steps: [{ estimate: { approvalAddress: LIFI_DIAMOND } }] })).toBe(true);
  });
});

describe("Relay targets are taken from the recorded set, not the live list", () => {
  const relayList = (extra: Record<string, unknown> = {}) => ({ relay: { chains: [{
    id: 8453, currency: { symbol: "ETH" },
    contracts: { erc20Router: ERC20_ROUTER, approvalProxy: APPROVAL_PROXY, ...extra }, protocol: { v2: { depository: DEPOSITORY } },
  }, { id: 1, currency: { symbol: "ETH" }, contracts: { erc20Router: ERC20_ROUTER }, protocol: { v2: { depository: DEPOSITORY } } }] } });
  const req = { fromChainId: 8453, toChainId: 1, fromToken: BASE_USDC, toToken: USDC, amountIn: 1_000_000n, user: USER, recipient: USER };
  const approve = (spender: string, amount: bigint) => `0x095ea7b3${spender.slice(2).padStart(64, "0")}${amount.toString(16).padStart(64, "0")}`;
  const depositStep = (to: string, data: string) => ({ kind: "transaction", items: [{ status: "incomplete", data: { to, data, value: "0", chainId: 8453 } }] });
  const bridgeQuote = (to: string, who = USER) => ({ steps: [depositStep(BASE_USDC, approve(DEPOSITORY, 1_000_000n)), depositStep(to, `0x12${ORDER_ID.slice(2)}`)], ...orderPaying(who, USDC) });

  it("offers a deposit to the recorded depository", async () => {
    const { relayQuoteAllowed } = await load(relayList());
    expect(await relayQuoteAllowed(bridgeQuote(DEPOSITORY), req)).toBe(true);
  });
  it("leaves out a deposit to an address the live list adds but the app hasn't recorded", async () => {
    // Even though the live list names UNRECORDED under contracts, it is dropped, so a deposit there is never offered.
    const { relayQuoteAllowed } = await load(relayList({ extraRouter: UNRECORDED }));
    expect(await relayQuoteAllowed(bridgeQuote(UNRECORDED), req)).toBe(false);
  });

  describe("a bridge deposit must deliver to the connected wallet", () => {
    it("offers it when the order pays the wallet and the deposit carries that order's id", async () => {
      const { relayQuoteAllowed } = await load(relayList());
      expect(await relayQuoteAllowed(bridgeQuote(DEPOSITORY, USER), req)).toBe(true);
    });
    it("leaves it out when the order pays someone else", async () => {
      const { relayQuoteAllowed } = await load(relayList());
      expect(await relayQuoteAllowed(bridgeQuote(DEPOSITORY, OTHER), req)).toBe(false);
    });
    it("leaves it out when the deposit calldata doesn't carry the order's id", async () => {
      const { relayQuoteAllowed } = await load(relayList());
      const quote = { steps: [depositStep(BASE_USDC, approve(DEPOSITORY, 1_000_000n)), depositStep(DEPOSITORY, "0x12")], ...orderPaying(USER, USDC) };
      expect(await relayQuoteAllowed(quote, req)).toBe(false);
    });
  });
});
