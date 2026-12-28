// Tests for the route-list checks in bridgeExec.ts: a LI.FI, Relay or Eco route that wouldn't pass the check at send
// time is left out of the list, so the user never picks it. If a source's own chain list can't be loaded, the route
// stays listed (the send-time check still runs before anything is sent).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The wallet/SDK modules bridgeExec imports aren't used by these checks.
vi.mock("@lifi/sdk", () => ({ createClient: vi.fn(), executeRoute: vi.fn() }));
vi.mock("@lifi/sdk-provider-ethereum", () => ({ EthereumProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-solana", () => ({ SolanaProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-bitcoin", () => ({ BitcoinProvider: vi.fn() }));
vi.mock("./multiWallets", () => ({ getSolanaWallet: vi.fn(), bitcoinWalletClient: vi.fn() }));
vi.mock("../txTracking", () => ({ trackLifiRoute: vi.fn() }));

const NATIVE = "0x0000000000000000000000000000000000000000";
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const DIAMOND = "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae";
const RELAY_ROUTER = "0xaaaa6d4f3a7a6f4b1b2b3b4b5b6b7b8b9b0b1b2b";
const PORTAL = "0x399dbd5df04f83103f77a58cba2b7c4d3cdede97";
const EVIL = "0x000000000000000000000000000000000000bad1";
const USER = "0x000077d4cad5a94a505caea8d5a5c4c4eff969da";

type Lists = { lifi?: unknown; relay?: unknown; eco?: unknown };
let lists: Lists;

async function load(l: Lists) {
  lists = l;
  vi.resetModules(); // fresh module = fresh cached chain lists
  return import("./bridgeExec");
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.startsWith("/api/lifi-proxy/chains")
        ? lists.lifi
        : url.startsWith("/api/relay/chains")
          ? lists.relay
          : url.startsWith("/api/eco/v1/chains")
            ? lists.eco
            : undefined;
      if (body === undefined) throw new Error("network down");
      return { json: async () => body };
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const LIFI_CHAINS = {
  chains: [
    { id: 1, diamondAddress: DIAMOND },
    { id: 8453, diamondAddress: DIAMOND },
  ],
};
const RELAY_CHAINS = {
  chains: [
    {
      id: 1,
      currency: { symbol: "ETH" },
      contracts: { router: RELAY_ROUTER },
      featuredTokens: [{ symbol: "WETH", address: WETH }],
    },
  ],
};
const ECO_CHAINS = { chains: [{ chainId: 8453, status: "live", contracts: { portal: PORTAL } }] };

describe("lifiRouteAllowed", () => {
  it("keeps a route whose approvals all go to LI.FI's diamond", async () => {
    const { lifiRouteAllowed } = await load({ lifi: LIFI_CHAINS });
    expect(
      await lifiRouteAllowed({
        steps: [{ estimate: { approvalAddress: DIAMOND.toUpperCase().replace("0X", "0x") } }],
      }),
    ).toBe(true);
  });
  it("leaves out a route that would approve anything else", async () => {
    const { lifiRouteAllowed } = await load({ lifi: LIFI_CHAINS });
    expect(
      await lifiRouteAllowed({
        steps: [
          { estimate: { approvalAddress: DIAMOND } },
          { estimate: { approvalAddress: EVIL } },
        ],
      }),
    ).toBe(false);
  });
  it("ignores non-EVM approval fields (Solana, Bitcoin)", async () => {
    const { lifiRouteAllowed } = await load({ lifi: LIFI_CHAINS });
    expect(
      await lifiRouteAllowed({
        steps: [{ estimate: { approvalAddress: "1111111111111111111111111111111111111111" } }],
      }),
    ).toBe(true);
  });
  it("keeps the route listed when LI.FI's chain list can't be loaded", async () => {
    const { lifiRouteAllowed } = await load({});
    expect(await lifiRouteAllowed({ steps: [{ estimate: { approvalAddress: EVIL } }] })).toBe(true);
  });
});

describe("relayQuoteAllowed", () => {
  const wrapReq = {
    fromChainId: 1,
    toChainId: 1,
    fromToken: NATIVE,
    toToken: WETH,
    amountIn: 1_597_000_000_000_000n,
  };
  const wrapQuote = {
    steps: [
      {
        id: "swap",
        kind: "transaction",
        items: [
          {
            status: "incomplete",
            data: {
              to: WETH,
              data: "0xd0e30db03f2e24c6531d8ae2f6c09d8e7a6ad7f7e87a81cb75dfda61c9d83286",
              value: "1597000000000000",
              chainId: 1,
            },
          },
        ],
      },
    ],
  };

  it("keeps Relay's ETH → WETH wrap", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    expect(await relayQuoteAllowed(wrapQuote, wrapReq)).toBe(true);
  });
  it("keeps a route through Relay's own contracts, newer response shape included", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    const req = {
      fromChainId: 1,
      toChainId: 8453,
      fromToken: USDC,
      toToken: BASE_USDC,
      amountIn: 1_000_000n,
    };
    expect(
      await relayQuoteAllowed(
        {
          steps: [
            {
              kind: "transaction",
              data: { to: RELAY_ROUTER, data: "0x12", value: "0", chainId: 1 },
            },
          ],
        },
        req,
      ),
    ).toBe(true);
  });
  it("leaves out a route with a transaction to an unknown address", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    const bad = {
      steps: [
        {
          kind: "transaction",
          items: [
            { data: { to: EVIL, data: "0xd0e30db0", value: "1597000000000000", chainId: 1 } },
          ],
        },
      ],
    };
    expect(await relayQuoteAllowed(bad, wrapReq)).toBe(false);
  });
  it("leaves out a route that needs a signature step FlowFi can't send", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    expect(
      await relayQuoteAllowed(
        { steps: [{ kind: "signature", items: [{ data: { to: RELAY_ROUTER, chainId: 1 } }] }] },
        wrapReq,
      ),
    ).toBe(false);
  });
  it("skips steps Relay already marks complete", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    const q = {
      steps: [
        {
          kind: "transaction",
          items: [
            { status: "complete", data: { to: EVIL, chainId: 1 } },
            ...wrapQuote.steps[0].items,
          ],
        },
      ],
    };
    expect(await relayQuoteAllowed(q, wrapReq)).toBe(true);
  });
  it("keeps the route listed when Relay's chain list can't be loaded", async () => {
    const { relayQuoteAllowed } = await load({});
    expect(
      await relayQuoteAllowed(
        { steps: [{ kind: "transaction", items: [{ data: { to: EVIL, chainId: 1 } }] }] },
        wrapReq,
      ),
    ).toBe(true);
  });
});

describe("askEco", () => {
  const req = { fromChainId: 8453, fromToken: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", amount: "1000000", funder: USER, toChainId: 5042, toToken: "0x3600000000000000000000000000000000000000", recipient: USER };
  const GOOD = { destination: { amountOut: "999870" }, execution: { transaction: { to: PORTAL } } };
  const BUSY = { status: 429, retryAfterSeconds: 3, code: "rate-limit-exceeded" };
  /** Answers in order: [status, body], or "down" / "hangs". */
  const eco = async (...answers: ([number, unknown] | "down" | "hangs")[]) => {
    const asked: number[] = [];
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
      asked.push(Date.now());
      const a = answers[asked.length - 1];
      if (a === "down") return Promise.reject(new TypeError("Failed to fetch"));
      if (a === "hangs") return new Promise((_ok, no) => init.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
      return Promise.resolve({ ok: a[0] === 200, status: a[0], json: async () => a[1] });
    }));
    const { askEco } = await load({});
    const run = async (signal?: AbortSignal) => { let q: unknown = "waiting"; void askEco(req, signal).then((v) => (q = v)); await vi.advanceTimersByTimeAsync(12_000); return q; };
    return { run, asked };
  };
  afterEach(() => vi.useRealTimers());

  it("waits as long as Eco says after a 429, and has the route then", async () => {
    const { run, asked } = await eco([429, BUSY], [200, GOOD]);
    expect(await run()).toEqual(GOOD);
    expect(asked).toEqual([0, 3000]);
  });
  it.each([["a server error", [502, null]], ["no answer", "down"]] as const)("asks once more after %s", async (_n, first) => {
    const { run, asked } = await eco(first as [number, unknown] | "down", [200, GOOD]);
    expect(await run()).toEqual(GOOD);
    expect(asked).toEqual([0, 1000]);
  });
  it("gives up after the second try", async () => {
    const { run, asked } = await eco([429, BUSY], [429, BUSY]);
    expect(await run()).toBeNull();
    expect(asked).toHaveLength(2);
  });
  it("never waits longer than 3 seconds, whatever Eco says", async () => {
    const { run, asked } = await eco([429, { retryAfterSeconds: 600 }], [200, GOOD]);
    expect(await run()).toEqual(GOOD);
    expect(asked[1]).toBe(3000);
  });
  it("takes a refusal as final, and a stalled answer too", async () => {
    const no = await eco([422, { code: "chain-not-supported" }]);
    expect(await no.run()).toBeNull();
    expect(no.asked).toHaveLength(1);
    const slow = await eco("hangs");
    expect(await slow.run()).toBeNull();
    expect(slow.asked).toHaveLength(1);
  });
  it("doesn't ask again once the user has typed another amount", async () => {
    const { run, asked } = await eco([429, BUSY], [200, GOOD]);
    const c = new AbortController();
    setTimeout(() => c.abort(), 500);
    expect(await run(c.signal)).toBeNull();
    expect(asked).toHaveLength(1);
  });
});

describe("ecoQuoteAllowed", () => {
  const req = {
    fromChainId: 8453,
    fromToken: BASE_USDC,
    amount: "1000000",
    funder: USER,
    toChainId: 1,
    toToken: USDC,
    recipient: USER,
  };
  const quote = (over: Record<string, unknown> = {}) => ({
    source: { chainId: 8453, token: BASE_USDC, amount: "1000000", funder: USER },
    destination: { chainId: 1, token: USDC, recipient: USER, amountOut: "990000" },
    execution: {
      transaction: { type: "evm", chainId: 8453, to: PORTAL, data: "0xabcd", value: "0" },
      intent: { reward: { tokens: [{ token: BASE_USDC, amount: "1000000" }] } },
    },
    ...over,
  });

  it("keeps a quote that matches the request and goes to Eco's Portal", async () => {
    const { ecoQuoteAllowed } = await load({ eco: ECO_CHAINS });
    expect(await ecoQuoteAllowed(quote(), req)).toBe(true);
  });
  it.each([
    [
      "a transaction to another contract",
      {
        execution: {
          transaction: { type: "evm", chainId: 8453, to: EVIL, data: "0xabcd" },
          intent: { reward: { tokens: [] } },
        },
      },
    ],
    ["a different recipient", { destination: { chainId: 1, token: USDC, recipient: EVIL } }],
    [
      "a different amount",
      { source: { chainId: 8453, token: BASE_USDC, amount: "2000000", funder: USER } },
    ],
    [
      "a reward in another token",
      {
        execution: {
          transaction: { type: "evm", chainId: 8453, to: PORTAL, data: "0xabcd" },
          intent: { reward: { tokens: [{ token: EVIL, amount: "1" }] } },
        },
      },
    ],
  ])("leaves out %s", async (_name, over) => {
    const { ecoQuoteAllowed } = await load({ eco: ECO_CHAINS });
    expect(await ecoQuoteAllowed(quote(over), req)).toBe(false);
  });
  it("keeps the route listed when Eco's chain list can't be loaded", async () => {
    const { ecoQuoteAllowed } = await load({});
    expect(await ecoQuoteAllowed(quote({ execution: { transaction: { to: EVIL } } }), req)).toBe(
      true,
    );
  });
});
