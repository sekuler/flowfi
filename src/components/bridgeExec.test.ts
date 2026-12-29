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
const RELAY_ROUTER = "0x0729e2a4716d9f7dd17858d5d504426d228697f7"; // Relay's recorded erc20Router (bridgeContracts.ts)
// A Relay order that pays only `who`, in `currency`, at least `min` — and its id, to embed in the deposit calldata.
const ORDER_ID = `0x${"cd".repeat(32)}`;
const relayOrder = (who: string, currency: string, min = "1") => ({
  protocol: { v2: { orderId: ORDER_ID, orderData: { inputs: [{ payment: {}, refunds: [{ recipient: who }] }], output: { payments: [{ recipient: who, currency, minimumAmount: min }], calls: [] } } } },
  details: { currencyOut: { minimumAmount: min } },
});
const withOrder = (data: string) => `${data}${ORDER_ID.slice(2)}`; // the deposit calldata carries the order id
const PORTAL = "0xec000769a73b70e16f361a442292500b3bcf4a85"; // ECO_PORTAL in bridgeExec.ts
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
    user: USER,
    recipient: USER,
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
      user: USER,
      recipient: USER,
    };
    expect(
      await relayQuoteAllowed(
        {
          steps: [
            {
              kind: "transaction",
              data: { to: RELAY_ROUTER, data: withOrder("0x12"), value: "0", chainId: 1 },
            },
          ],
          ...relayOrder(USER, BASE_USDC),
        },
        req,
      ),
    ).toBe(true);
  });
  it("leaves out a bridge deposit whose order pays someone else", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    const req = { fromChainId: 1, toChainId: 8453, fromToken: USDC, toToken: BASE_USDC, amountIn: 1_000_000n, user: USER, recipient: USER };
    const quote = { steps: [{ kind: "transaction", data: { to: RELAY_ROUTER, data: withOrder("0x12"), value: "0", chainId: 1 } }], ...relayOrder(EVIL, BASE_USDC) };
    expect(await relayQuoteAllowed(quote, req)).toBe(false);
  });
  it("leaves out a bridge deposit whose calldata doesn't carry the order id", async () => {
    const { relayQuoteAllowed } = await load({ relay: RELAY_CHAINS });
    const req = { fromChainId: 1, toChainId: 8453, fromToken: USDC, toToken: BASE_USDC, amountIn: 1_000_000n, user: USER, recipient: USER };
    const quote = { steps: [{ kind: "transaction", data: { to: RELAY_ROUTER, data: "0x12", value: "0", chainId: 1 } }], ...relayOrder(USER, BASE_USDC) };
    expect(await relayQuoteAllowed(quote, req)).toBe(false);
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
  // What a broken-into Eco could answer (audit of Dec 28, 2026: N10).
  const pays = (value: string | undefined, ...amounts: string[]) => ({
    execution: {
      transaction: { type: "evm", chainId: 8453, to: PORTAL, data: "0xabcd", value },
      intent: { reward: { tokens: amounts.map((amount) => ({ token: BASE_USDC, amount })) } },
    },
  });
  it.each([
    ["an unlimited approval", pays("0", String(2n ** 256n - 1n))],
    ["one unit too many", pays("0", "1000001")],
    ["the amount twice", pays("0", "1000000", "1000000")],
    ["a negative amount next to a large one", pays("0", "-9000000", "10000000")],
    ["something that isn't an amount", pays("0", "all")],
    ["99 ETH along with a token", pays("99000000000000000000", "1000000")],
    ["a value that isn't a number", pays("lots", "1000000")],
  ])("leaves out %s", async (_name, over) => {
    const { ecoQuoteAllowed } = await load({ eco: ECO_CHAINS });
    expect(await ecoQuoteAllowed(quote(over), req)).toBe(false);
  });
  it("carries the network's own coin when that is what is sent, up to the amount", async () => {
    const { ecoQuoteAllowed } = await load({ eco: ECO_CHAINS });
    const eth = { ...req, fromToken: NATIVE }, q = (value: string) => quote({ ...pays(value), source: { chainId: 8453, token: NATIVE, amount: "1000000", funder: USER } });
    expect(await ecoQuoteAllowed(q("1000000"), eth)).toBe(true);
    expect(await ecoQuoteAllowed(q("1000001"), eth)).toBe(false);
  });
  it("goes only to the Portal written in the app, whatever Eco's list says", async () => {
    const { ecoQuoteAllowed } = await load({ eco: { chains: [{ chainId: 8453, status: "live", contracts: { portal: EVIL } }] } });
    const q = quote(pays("0", "1000000"));
    q.execution.transaction.to = EVIL;
    expect(await ecoQuoteAllowed(q, req)).toBe(false);
    expect(await ecoQuoteAllowed(quote(), req)).toBe(false);
  });
  it("keeps the route listed when Eco's chain list can't be loaded", async () => {
    const { ecoQuoteAllowed } = await load({});
    expect(await ecoQuoteAllowed(quote({ execution: { transaction: { to: EVIL } } }), req)).toBe(
      true,
    );
  });
});

// Sending: what reaches the wallet, and what never does, when a source answers with something else than was asked.
describe("sending", () => {
  const MAX = 2n ** 256n - 1n;
  const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
  const LISTS = { lifi: LIFI_CHAINS, eco: ECO_CHAINS, relay: { chains: [{ id: 8453, currency: { symbol: "ETH" }, contracts: { erc20Router: RELAY_ROUTER }, protocol: { v2: { depository: DEPOSITORY } } }] } };
  const approve = (spender: string, amount: bigint) => `0x095ea7b3${spender.slice(2).padStart(64, "0")}${amount.toString(16).padStart(64, "0")}`;
  const CHAIN = [{ id: 8453, name: "Base", chainType: "EVM", metamask: { rpcUrls: [] } }];
  const wallet = () => {
    const sent: { to: string; data?: string; value?: string }[] = [];
    const request = vi.fn(async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_sendTransaction") { sent.push((params as typeof sent)[0]); return `0x${"ab".repeat(32)}`; }
      if (method === "eth_accounts") return [USER];
      throw new Error(`unexpected ${method}`);
    });
    return { sent, provider: { request } as never };
  };
  const STATUS = `/intents/status/v3?requestId=0x${"12".repeat(32)}`;

  describe("Relay", () => {
    const req = { fromChainId: 8453, toChainId: 1, fromToken: BASE_USDC, toToken: USDC, amountIn: 1_000_000n, user: USER, recipient: USER };
    const order = relayOrder(USER, USDC);
    const step = (to: string, data: string, value = "0", endpoint?: string) => ({ kind: "transaction", items: [{ status: "incomplete", data: { to, data, value, chainId: 8453 }, ...(endpoint ? { check: { endpoint } } : {}) }] });
    it("asks for nothing at all when a later step wouldn't be sent", async () => {
      const { runRelay } = await load(LISTS), w = wallet();
      const quote = { steps: [step(BASE_USDC, approve(DEPOSITORY, 1_000_000n)), step(DEPOSITORY, "0x12", "99000000000000000000")] };
      await expect(runRelay(quote, req, w.provider, USER, CHAIN, () => {})).rejects.toThrow(/nothing was sent/);
      expect(w.sent).toEqual([]);
    });
    it("never asks for an unlimited approval", async () => {
      const { runRelay } = await load(LISTS), w = wallet();
      await expect(runRelay({ steps: [step(BASE_USDC, approve(DEPOSITORY, MAX)), step(DEPOSITORY, "0x12")] }, req, w.provider, USER, CHAIN, () => {})).rejects.toThrow(/nothing was sent/);
      expect(w.sent).toEqual([]);
    });
    it("sends an honest quote, and follows it only at Relay's status address", async () => {
      const { runRelay } = await load(LISTS), w = wallet(), follow: unknown[] = [];
      const quote = (endpoint: string) => ({ steps: [step(BASE_USDC, approve(DEPOSITORY, 1_000_000n)), step(DEPOSITORY, withOrder("0x12"), "0", endpoint)], ...order });
      expect(await runRelay(quote("/../stats?x=1"), req, w.provider, USER, CHAIN, (u) => { if (u.sent) follow.push(u.follow); })).toBe(false);
      expect(w.sent.map((t) => t.to)).toEqual([BASE_USDC, DEPOSITORY]);
      expect(follow).toEqual([{ by: "chain", chainId: 8453, tx: `0x${"ab".repeat(32)}` }]);
      const stop = runRelay(quote(STATUS), req, w.provider, USER, CHAIN, (u) => { if (u.sent) follow.push(u.follow); });
      await vi.waitFor(() => expect(follow).toHaveLength(2));
      expect(follow[1]).toEqual({ by: "relay", path: STATUS });
      void stop.catch(() => {});
    });
  });

  it("Eco: nothing is asked for when the quote takes more than was typed", async () => {
    const { runEco } = await load(LISTS), w = wallet();
    const req = { fromChainId: 8453, fromToken: BASE_USDC, amount: "1000000", funder: USER, toChainId: 1, toToken: USDC, recipient: USER };
    const quote = (amount: string, value: string) => ({
      source: { chainId: 8453, token: BASE_USDC, amount: "1000000", funder: USER }, destination: { chainId: 1, token: USDC, recipient: USER },
      execution: { transaction: { type: "evm", chainId: 8453, to: PORTAL, data: "0xabcd", value }, intent: { reward: { tokens: [{ token: BASE_USDC, amount }] } } },
    });
    for (const q of [quote(String(MAX), "0"), quote("1000000", "99000000000000000000")]) await expect(runEco(q, req, w.provider, USER, CHAIN, () => {})).rejects.toThrow(/nothing was sent/);
    expect(w.sent).toEqual([]);
    expect(await runEco(quote("1000000", "0"), req, w.provider, USER, CHAIN, () => {})).toBe(false);
    expect(w.sent.map((t) => [t.to, t.data])).toEqual([[BASE_USDC, approve(PORTAL, 1_000_000n)], [PORTAL, "0xabcd"]]);
  });

  describe("LI.FI", () => {
    const fee = (amount: string, over = {}) => ({ amount, included: false, token: { address: NATIVE, chainId: 8453 }, ...over });
    const route = (from: string, ...feeCosts: unknown[]) => ({ fromChainId: 8453, fromAmount: "1000000", fromToken: { address: from }, steps: [{ action: { fromChainId: 8453, fromToken: { address: from }, fromAmount: "1000000" }, estimate: { feeCosts } }] });
    async function hook(r: unknown) {
      const { runLifi } = await load(LISTS), sdk = await import("@lifi/sdk"), { trackLifiRoute } = await import("../txTracking");
      void trackLifiRoute;
      let ask: ((tx: Record<string, unknown>) => Promise<unknown>) | undefined;
      vi.mocked(sdk.executeRoute).mockImplementation((async (_c: unknown, x: unknown, o: { updateTransactionRequestHook: typeof ask }) => { ask = o.updateTransactionRequestHook; return x; }) as never);
      await runLifi(r as never, { provider: wallet().provider, address: USER }, CHAIN, () => {});
      return (tx: Record<string, unknown>) => ask!({ chainId: 8453, data: "0x1234", to: DIAMOND, ...tx }).then(() => true, () => false);
    }
    it("approves LI.FI's contract for no more than the amount typed", async () => {
      vi.stubGlobal("window", { location: { origin: "https://flowfi.test" } });
      const ok = await hook(route(BASE_USDC)), ask = (spender: string, amount: bigint, to = BASE_USDC) => ok({ requestType: "approve", to, data: approve(spender, amount), chainId: undefined });
      expect(await ask(DIAMOND, 1_000_000n)).toBe(true);
      expect(await ask(DIAMOND, 0n)).toBe(true);
      expect(await ask(DIAMOND, 1_000_001n)).toBe(false);
      expect(await ask(DIAMOND, MAX)).toBe(false);
      expect(await ask(EVIL, 1n)).toBe(false);
      expect(await ask(DIAMOND, 1n, EVIL)).toBe(false);
    });
    it("carries the network's own coin only for what is sent and the fees that were shown", async () => {
      vi.stubGlobal("window", { location: { origin: "https://flowfi.test" } });
      const token = await hook(route(BASE_USDC));
      expect(await token({ value: 0n })).toBe(true);
      expect(await token({ value: undefined })).toBe(true);
      expect(await token({ value: 1n })).toBe(false);
      const withFee = await hook(route(BASE_USDC, fee("1000"), fee("500", { included: true }), fee("500", { token: { address: USDC, chainId: 8453 } }), fee("500", { token: { address: NATIVE, chainId: 1 } })));
      expect(await withFee({ value: 1300n })).toBe(true);
      expect(await withFee({ value: 1301n })).toBe(false);
      const eth = await hook(route(NATIVE, fee("1000")));
      expect(await eth({ value: 1_001_300n })).toBe(true);
      expect(await eth({ value: 1_001_301n })).toBe(false);
      expect(await eth({ value: 1n, chainId: 1 })).toBe(false); // a network that isn't part of the route
    });
    it("from Arc, where USDC is the native coin too: approved or sent along, never both", async () => {
      vi.stubGlobal("window", { location: { origin: "https://flowfi.test" } });
      const USDC_ARC = "0x3600000000000000000000000000000000000000", arc = (from: string) => { const r = route(from); return { ...r, fromChainId: 5042, steps: [{ ...r.steps[0], action: { ...r.steps[0].action, fromChainId: 5042 } }] }; };
      const ONE = 10n ** 18n, a = await hook(arc(USDC_ARC)); // 1000000 units, 1 USDC
      expect(await a({ chainId: 5042, value: ONE })).toBe(true); expect(await a({ chainId: 5042, value: ONE + 1n })).toBe(false);
      expect(await a({ chainId: 5042, requestType: "approve", to: USDC_ARC, data: approve(DIAMOND, 1_000_000n) })).toBe(true);
      expect(await a({ chainId: 5042, value: 0n })).toBe(true); expect(await a({ chainId: 5042, value: 1n })).toBe(false); expect(await a({ chainId: 5042, value: ONE })).toBe(false);
      expect(await (await hook(arc("0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1")))({ chainId: 5042, value: 1n })).toBe(false);
    });
  });
});
