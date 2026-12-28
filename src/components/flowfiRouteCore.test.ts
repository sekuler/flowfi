// Tests for the FlowFi route (Best price → FlowFi route): how quotes become legs, how each leg's calldata is checked,
// how the single router transaction is built, and how the onchain simulation decides what is shown.
// The Agent API runs the same code (agent-api/flowfiRoute.mjs is generated from this file's module), and the last
// test checks that the generated copy is up to date.
//
// Nothing here touches the network: the RPC client, the Uniswap / LI.FI proxies and fetch (KyberSwap, De¹) are mocked.
// The router ABI below is written from the Solidity signature, independently of the module, so an encoding mistake
// on either side fails the tests.
import { build } from "esbuild";
import {
  concatHex,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  toFunctionSelector,
  type PublicClient,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLOWFI_ROUTER,
  SIM_ABI,
  buildFlowfiTx,
  flowfiRouteQuote,
  setFlowfiEnv,
  uniPlan,
  type FTok,
  type FlowfiRouteQuote,
  type KnownQuote,
} from "./flowfiRouteCore";
// The committed Agent API copy, as text (Vite's ?raw import).
import committedAgentRoute from "../../agent-api/flowfiRoute.mjs?raw";

// ---------------------------------------------------------------- fixtures

const USDC: FTok = { address: "0x3600000000000000000000000000000000000000", decimals: 6 };
const EURC: FTok = { address: "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", decimals: 6 };
const CIRBTC = "0x171a4217b86a807a64eb94757db6849fb4bdbaa0";

const KYBER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const DE1 = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
const UNI = "0x8702463e73f74d0b6765abceb314ef07acb92650";
const LIFI = "0xa4072583658fae592a3506a42431cb6316a8d40b";
const SIM_ADDR = "0x00000000000000000000000000000000f10f1000";
const EVIL = "0x000000000000000000000000000000000000bad1";

const SLIPPAGE = (x: bigint) => (x * 9950n) / 10000n;

// FlowFiSplitRouter.swap, written from contracts/mainnet/FlowFiSplitRouter.sol.
const SWAP_SIGNATURE =
  "swap(address,address,uint256,uint256,(address,address,uint256,bytes,uint8)[],address,uint256)";
const ROUTER_SWAP_ABI = [
  {
    type: "function",
    name: "swap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" },
      { name: "tokenOut", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "minAmountOut", type: "uint256" },
      {
        name: "legs",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "spender", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "data", type: "bytes" },
          { name: "mode", type: "uint8" },
        ],
      },
      { name: "recipient", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;
// Uniswap Universal Router execute(bytes commands, bytes[] inputs, uint256 deadline).
const UR_EXECUTE_ABI = [
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

const lc = (a: string) => a.toLowerCase();
const decodeSwap = (data: `0x${string}`) => decodeFunctionData({ abi: ROUTER_SWAP_ABI, data }).args;

// A Uniswap Trading API "classic" route: one path of pools of one version.
function uniPool(
  type: string,
  tokenIn: string,
  tokenOut: string,
  extra: Record<string, unknown> = {},
) {
  return { type, tokenIn: { address: tokenIn }, tokenOut: { address: tokenOut }, ...extra };
}
function v3Path(amountIn: bigint, amountOut: bigint, from = USDC.address, to = EURC.address) {
  return [
    uniPool("v3-pool", from, to, {
      fee: 500,
      amountIn: String(amountIn),
      amountOut: String(amountOut),
    }),
  ];
}
const uniRaw = (route: unknown, out: bigint) => ({
  routing: "CLASSIC",
  quote: { route, output: { amount: String(out) } },
});

// ---------------------------------------------------------------- mocked environment

type Src = "KyberSwap" | "De¹" | "LI.FI" | "Uniswap";
type World = {
  paused: boolean;
  allowed: Record<string, boolean>; // target (lowercase) -> allowlisted (pair for Approve, transfer for Uniswap)
  quote: Partial<Record<Src, (amount: bigint) => bigint>>; // what each source quotes
  real: Partial<Record<Src, (amount: bigint) => bigint>>; // what each source really pays in the simulation
  kyberBuild?: (body: { routeSummary: { amountIn?: string } }) => Record<string, unknown>;
  de1Swap?: (amount: bigint) => Record<string, unknown>;
  lifiTx?: (amount: bigint) => Record<string, unknown>;
  // Optional tampering of the simulator's measured balances.
  simOverride?: (r: SimResult) => SimResult;
  simCalls: number;
  /** De¹ on this visitor's computer: "hangs" never answers, "blocked" is what an antivirus program makes of it. */
  de1?: { quote?: "hangs" | "blocked"; swap?: "hangs" };
  de1Asked: number;
};
type SimResult = {
  ok: boolean;
  routerOut: bigint;
  inBefore: bigint;
  inAfter: bigint;
  outBefore: bigint;
  outAfter: bigint;
  rInBefore: bigint;
  rInAfter: bigint;
  rOutBefore: bigint;
  rOutAfter: bigint;
};

let world: World;
const SRC_BY_TARGET: Record<string, Src> = {
  [KYBER]: "KyberSwap",
  [DE1]: "De¹",
  [LIFI]: "LI.FI",
  [UNI]: "Uniswap",
};

function freshWorld(): World {
  return {
    paused: false,
    allowed: { [KYBER]: true, [DE1]: true, [LIFI]: true, [UNI]: true },
    quote: {},
    real: {},
    simCalls: 0,
    de1Asked: 0,
  };
}

// The RouteSimulator, as the app calls it inside eth_call: decode which legs the router would run and report the
// balances it would measure.
function simulate(data: `0x${string}`): `0x${string}` {
  world.simCalls++;
  const { args } = decodeFunctionData({ abi: SIM_ABI, data });
  const [router, , , amt, routerCall] = args;
  expect(lc(router)).toBe(FLOWFI_ROUTER);
  const s = decodeSwap(routerCall);
  expect(s[5]).toBe(SIM_ADDR); // the simulator itself receives the output
  expect(s[3]).toBe(0n); // and measures it with no minimum
  let out = 0n;
  for (const leg of s[4]) {
    const src = SRC_BY_TARGET[lc(leg.target)];
    const real = world.real[src] ?? world.quote[src];
    if (!real) throw new Error(`no simulated source for ${leg.target}`);
    out += real(leg.amountIn);
  }
  let r: SimResult = {
    ok: true,
    routerOut: out,
    inBefore: amt,
    inAfter: 0n,
    outBefore: 0n,
    outAfter: out,
    rInBefore: 7n,
    rInAfter: 7n,
    rOutBefore: 3n,
    rOutAfter: 3n,
  };
  if (world.simOverride) r = world.simOverride(r);
  return encodeFunctionResult({
    abi: SIM_ABI,
    functionName: "run",
    result: [
      r.ok,
      encodeAbiParameters([{ type: "uint256" }], [r.routerOut]),
      r.inBefore,
      r.inAfter,
      r.outBefore,
      r.outAfter,
      r.rInBefore,
      r.rInAfter,
      r.rOutBefore,
      r.rOutAfter,
    ],
  });
}

function installEnv() {
  const client = {
    readContract: vi.fn(
      async ({ functionName, args }: { functionName: string; args?: string[] }) => {
        if (functionName === "paused") return world.paused;
        if (functionName === "allowed") {
          expect(lc(args![0])).toBe(lc(args![1])); // FlowFi always approves the router it calls
          return !!world.allowed[lc(args![0])] && lc(args![0]) !== UNI;
        }
        if (functionName === "transferAllowed") return lc(args![0]) === UNI && !!world.allowed[UNI];
        throw new Error(`unexpected read ${functionName}`);
      },
    ),
    getGasPrice: vi.fn(async () => 160_000_000_000n),
    call: vi.fn(async ({ to, data }: { to: string; data: `0x${string}` }) => {
      expect(lc(to)).toBe(SIM_ADDR);
      return { data: simulate(data) };
    }),
  } as unknown as PublicClient;

  setFlowfiEnv({
    client,
    uniswapQuote: async (body) => {
      const q = world.quote.Uniswap;
      if (!q) return { ok: false, json: null };
      const amount = BigInt(body.amount as string);
      const out = q(amount);
      return {
        ok: true,
        json: uniRaw([v3Path(amount, out, body.tokenIn as string, body.tokenOut as string)], out),
      };
    },
    lifiQuote: async (params) => {
      const q = world.quote["LI.FI"];
      if (!q) return { ok: false, json: null };
      expect(lc(params.get("fromAddress")!)).toBe(FLOWFI_ROUTER);
      expect(lc(params.get("toAddress")!)).toBe(FLOWFI_ROUTER);
      const amount = BigInt(params.get("fromAmount")!);
      const tx = world.lifiTx?.(amount) ?? {
        estimate: {
          toAmount: String(q(amount)),
          approvalAddress: LIFI,
          gasCosts: [{ estimate: "200000" }],
        },
        transactionRequest: { to: LIFI, data: "0x1f1f", value: "0" },
      };
      return { ok: true, json: tx };
    },
    lifiDiamond: async () => LIFI,
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
      const url = new URL(input);
      const json = (body: unknown, ok = true) => ({ ok, json: async () => body });
      if (url.hostname === "aggregator-api.kyberswap.com") {
        if (url.pathname.endsWith("/routes")) {
          const q = world.quote.KyberSwap;
          const amount = BigInt(url.searchParams.get("amountIn")!);
          return q
            ? json({
                data: {
                  routerAddress: KYBER,
                  routeSummary: {
                    amountIn: String(amount),
                    amountOut: String(q(amount)),
                    gas: "180000",
                  },
                },
              })
            : json({}, false);
        }
        if (url.pathname.endsWith("/route/build")) {
          const body = JSON.parse(init!.body!);
          expect(lc(body.sender)).toBe(FLOWFI_ROUTER);
          expect(lc(body.recipient)).toBe(FLOWFI_ROUTER);
          const built = world.kyberBuild?.(body) ?? {
            data: {
              data: "0x1a1a",
              routerAddress: KYBER,
              transactionValue: "0",
              amountOut: body.routeSummary.amountOut,
            },
          };
          return json(built);
        }
      }
      if (url.hostname === "open-api.de1.exchange") {
        world.de1Asked++;
        const how = url.pathname.endsWith("/swap") ? world.de1?.swap : world.de1?.quote;
        if (how === "blocked") throw new TypeError("Failed to fetch");
        if (how === "hangs") return new Promise(() => {});
        const q = world.quote["De¹"];
        const amount = BigInt(url.searchParams.get("amountDecimals")!);
        if (!q) return json({}, false);
        if (url.pathname.endsWith("/quote"))
          return json({ code: 200, data: { outAmount: String(q(amount)), exchange: DE1 } });
        if (url.pathname.endsWith("/swap")) {
          expect(lc(url.searchParams.get("account")!)).toBe(FLOWFI_ROUTER);
          return json(
            world.de1Swap?.(amount) ?? {
              code: 200,
              data: { data: "0x2b2b", to: DE1, value: "0", outAmount: String(q(amount)) },
            },
          );
        }
      }
      throw new Error(`unexpected fetch ${input}`);
    }),
  );
}

beforeEach(() => {
  world = freshWorld();
  installEnv();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---------------------------------------------------------------- router ABI

describe("when the user has moved on", () => {
  const fetches = () => vi.mocked(fetch).mock.calls.length;
  it.each([
    ["before the split is priced", 0, 2],
    ["before anything is run onchain", 1, 8],
  ])("stops asking %s", async (_when, keepFor, requests) => {
    world.quote = { KyberSwap: (a) => (a * 93n) / 100n, "De¹": (a) => (a * 92n) / 100n };
    let asked = 0;
    expect(await flowfiRouteQuote(USDC, EURC, 1_000_000000n, {}, () => asked++ < keepFor)).toBeNull();
    expect(fetches()).toBe(requests);
    expect(world.simCalls).toBe(0);
    expect(await flowfiRouteQuote(USDC, EURC, 1_000_000000n)).not.toBeNull();
    expect(world.simCalls).toBeGreaterThan(0);
  });
});

describe("router ABI", () => {
  it("encodes swap() with the selector of the deployed FlowFiSplitRouter", async () => {
    world.quote.KyberSwap = (a) => a;
    const q: FlowfiRouteQuote = {
      out: 100n,
      legs: [
        { src: "KyberSwap", amount: 100n, out: 100n, raw: { amountIn: "100", amountOut: "100" } },
      ],
    };
    const tx = await buildFlowfiTx(
      q,
      USDC,
      EURC,
      100n,
      "0x00000000000000000000000000000000000000aa",
    );
    expect(tx.data.slice(0, 10)).toBe(toFunctionSelector(SWAP_SIGNATURE));
    expect(toFunctionSelector(SWAP_SIGNATURE)).toBe("0x3a94a4ec"); // FlowFiSplitRouter on Arc Mainnet
    expect(lc(tx.to)).toBe(lc("0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6"));
  });
});

// ---------------------------------------------------------------- Uniswap plan

describe("uniPlan (Uniswap leg in Transfer mode)", () => {
  const decodeV3 = (input: `0x${string}`) =>
    decodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "bytes" },
        { type: "bool" },
        { type: "uint256[]" },
      ],
      input,
    );
  const decodeV2 = (input: `0x${string}`) =>
    decodeAbiParameters(
      [
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "address[]" },
        { type: "bool" },
        { type: "uint256[]" },
      ],
      input,
    );
  const decodeSweep = (input: `0x${string}`) =>
    decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], input);

  it("v3: pays the output to FlowFi's router with the slippage minimum, then sweeps unused input back", () => {
    const plan = uniPlan([v3Path(1_000_000n, 900_000n)], USDC, EURC, 1_000_000n)!;
    expect(plan).not.toBeNull();
    expect(plan.commands).toBe("0x0004"); // V3_SWAP_EXACT_IN, SWEEP
    const [recipient, amountIn, minOut, path, payerIsUser, minHop] = decodeV3(plan.inputs[0]);
    expect(lc(recipient)).toBe(FLOWFI_ROUTER);
    expect(amountIn).toBe(1_000_000n);
    expect(minOut).toBe(SLIPPAGE(900_000n));
    expect(path).toBe(
      concatHex([USDC.address as `0x${string}`, "0x0001f4", EURC.address as `0x${string}`]),
    );
    expect(payerIsUser).toBe(false); // swaps from the Universal Router's own balance (Transfer mode)
    expect(minHop).toEqual([]);
    const [token, to, min] = decodeSweep(plan.inputs[1]);
    expect(lc(token)).toBe(USDC.address);
    expect(lc(to)).toBe(FLOWFI_ROUTER);
    expect(min).toBe(0n);
  });

  it("v2: token list from input to output, then sweep", () => {
    const route = [
      [
        uniPool("v2-pool", USDC.address, CIRBTC, { amountIn: "500", amountOut: "7" }),
        uniPool("v2-pool", CIRBTC, EURC.address, { amountOut: "450" }),
      ],
    ];
    const plan = uniPlan(route, USDC, EURC, 500n)!;
    expect(plan.commands).toBe("0x0804");
    const [recipient, amountIn, minOut, tokens, payerIsUser] = decodeV2(plan.inputs[0]);
    expect(lc(recipient)).toBe(FLOWFI_ROUTER);
    expect(amountIn).toBe(500n);
    expect(minOut).toBe(SLIPPAGE(450n));
    expect(tokens.map(lc)).toEqual([USDC.address, CIRBTC, EURC.address]);
    expect(payerIsUser).toBe(false);
  });

  it("v4: swap, settle from the Universal Router's balance, take the output to FlowFi's router, then sweep", () => {
    const route = [
      [
        uniPool("v4-pool", USDC.address, EURC.address, {
          fee: 100,
          tickSpacing: 1,
          amountIn: "1000",
          amountOut: "990",
        }),
      ],
    ];
    const plan = uniPlan(route, USDC, EURC, 1000n)!;
    expect(plan.commands).toBe("0x1004");
    const [actions, params] = decodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes[]" }],
      plan.inputs[0],
    );
    expect(actions).toBe("0x070b0e"); // SWAP_EXACT_IN, SETTLE, TAKE
    const [settleCurrency, settleAmount, payerIsUser] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "bool" }],
      params[1],
    );
    expect(lc(settleCurrency)).toBe(USDC.address);
    expect(settleAmount).toBe(0n);
    expect(payerIsUser).toBe(false);
    const [takeCurrency, takeTo] = decodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint256" }],
      params[2],
    );
    expect(lc(takeCurrency)).toBe(EURC.address);
    expect(lc(takeTo)).toBe(FLOWFI_ROUTER);
    const [swap] = decodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { name: "currencyIn", type: "address" },
            {
              name: "path",
              type: "tuple[]",
              components: [
                { name: "intermediateCurrency", type: "address" },
                { name: "fee", type: "uint24" },
                { name: "tickSpacing", type: "int24" },
                { name: "hooks", type: "address" },
                { name: "hookData", type: "bytes" },
              ],
            },
            { name: "minHopPriceX36", type: "uint256[]" },
            { name: "amountIn", type: "uint128" },
            { name: "amountOutMinimum", type: "uint128" },
          ],
        },
      ],
      params[0],
    );
    expect(swap.amountIn).toBe(1000n);
    expect(swap.amountOutMinimum).toBe(SLIPPAGE(990n));
  });

  it("several paths: each pays FlowFi's router, and one sweep comes last", () => {
    const route = [
      v3Path(600n, 590n),
      [uniPool("v2-pool", USDC.address, EURC.address, { amountIn: "400", amountOut: "395" })],
    ];
    const plan = uniPlan(route, USDC, EURC, 1000n)!;
    expect(plan.commands).toBe("0x000804");
    expect(plan.inputs).toHaveLength(3);
  });

  it.each([
    ["not a route", "nope", 100n],
    ["empty route", [], 100n],
    ["an empty path", [[]], 100n],
    ["paths that spend less than the leg", [v3Path(99n, 90n)], 100n],
    ["paths that spend more than the leg", [v3Path(101n, 90n)], 100n],
    ["a zero input", [v3Path(0n, 90n)], 0n],
    [
      "a path that doesn't start with the input token",
      [v3Path(100n, 90n, CIRBTC, EURC.address)],
      100n,
    ],
    [
      "a path that doesn't end with the output token",
      [v3Path(100n, 90n, USDC.address, CIRBTC)],
      100n,
    ],
    [
      "a native-token hop",
      [
        [
          uniPool("v3-pool", USDC.address, "0x0000000000000000000000000000000000000000", {
            fee: 500,
            amountIn: "100",
            amountOut: "1",
          }),
        ],
      ],
      100n,
    ],
    [
      "mixed pool versions in one path",
      [
        [
          uniPool("v3-pool", USDC.address, CIRBTC, { fee: 500, amountIn: "100" }),
          uniPool("v2-pool", CIRBTC, EURC.address, { amountOut: "90" }),
        ],
      ],
      100n,
    ],
    [
      "an unknown pool type",
      [[uniPool("v9-pool", USDC.address, EURC.address, { amountIn: "100", amountOut: "90" })]],
      100n,
    ],
    [
      "a negative fee",
      [
        [
          uniPool("v3-pool", USDC.address, EURC.address, {
            fee: -1,
            amountIn: "100",
            amountOut: "90",
          }),
        ],
      ],
      100n,
    ],
    [
      "a fee that doesn't fit uint24",
      [
        [
          uniPool("v3-pool", USDC.address, EURC.address, {
            fee: 1 << 24,
            amountIn: "100",
            amountOut: "90",
          }),
        ],
      ],
      100n,
    ],
    [
      "a fractional fee",
      [
        [
          uniPool("v3-pool", USDC.address, EURC.address, {
            fee: 0.5,
            amountIn: "100",
            amountOut: "90",
          }),
        ],
      ],
      100n,
    ],
    [
      "a v4 pool with a malformed hooks address",
      [
        [
          uniPool("v4-pool", USDC.address, EURC.address, {
            fee: 100,
            tickSpacing: 1,
            hooks: "0x1234",
            amountIn: "100",
            amountOut: "90",
          }),
        ],
      ],
      100n,
    ],
    [
      "a v4 pool with no tick spacing",
      [
        [
          uniPool("v4-pool", USDC.address, EURC.address, {
            fee: 100,
            amountIn: "100",
            amountOut: "90",
          }),
        ],
      ],
      100n,
    ],
    [
      "a malformed token address",
      [[uniPool("v3-pool", "0x36", EURC.address, { fee: 500, amountIn: "100", amountOut: "90" })]],
      100n,
    ],
    [
      "a missing output amount",
      [[uniPool("v3-pool", USDC.address, EURC.address, { fee: 500, amountIn: "100" })]],
      100n,
    ],
  ])("refuses %s", (_name, route, leg) => {
    expect(uniPlan(route, USDC, EURC, leg as bigint)).toBeNull();
  });
});

// ---------------------------------------------------------------- building the transaction

describe("buildFlowfiTx", () => {
  const recipient = "0x00000000000000000000000000000000000000aa";

  it("builds one router call: exact leg budgets, Approve legs for KyberSwap / De¹ / LI.FI, a Transfer leg with sweep for Uniswap", async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date"] });
    world.quote = { KyberSwap: (a) => a, "De¹": (a) => a, "LI.FI": (a) => a, Uniswap: (a) => a };
    const legs = [
      {
        src: "KyberSwap" as const,
        amount: 400n,
        out: 399n,
        raw: { amountIn: "400", amountOut: "399" },
      },
      { src: "De¹" as const, amount: 300n, out: 299n, raw: {} },
      { src: "LI.FI" as const, amount: 200n, out: 199n, raw: {} },
      { src: "Uniswap" as const, amount: 100n, out: 99n, raw: uniRaw([v3Path(100n, 99n)], 99n) },
    ];
    const q: FlowfiRouteQuote = { out: 996n, routerOut: 996n, legs };
    const tx = await buildFlowfiTx(q, USDC, EURC, 1000n, recipient);
    const [tokenIn, tokenOut, amountIn, minOut, built, to, deadline] = decodeSwap(tx.data);
    expect(lc(tokenIn)).toBe(USDC.address);
    expect(lc(tokenOut)).toBe(EURC.address);
    expect(amountIn).toBe(1000n);
    expect(minOut).toBe(SLIPPAGE(996n));
    expect(tx.minOut).toBe(minOut);
    expect(lc(to)).toBe(recipient);
    expect(deadline).toBe(1_800_000_000n + 600n);
    expect(built.map((l) => [lc(l.target), lc(l.spender), l.amountIn, l.mode])).toEqual([
      [KYBER, KYBER, 400n, 0],
      [DE1, DE1, 300n, 0],
      [LIFI, LIFI, 200n, 0],
      [UNI, UNI, 100n, 1],
    ]);
    expect(built.reduce((s, l) => s + l.amountIn, 0n)).toBe(amountIn);
    const ur = decodeFunctionData({ abi: UR_EXECUTE_ABI, data: built[3].data }).args;
    expect(ur[0].endsWith("04")).toBe(true); // the Uniswap leg always ends with SWEEP back to the router
    const [sweepToken, sweepTo] = decodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint256" }],
      ur[1][ur[1].length - 1],
    );
    expect(lc(sweepToken)).toBe(USDC.address);
    expect(lc(sweepTo)).toBe(FLOWFI_ROUTER);
  });

  it("sets the minimum on the router's own received amount when it differs from the user's", async () => {
    world.quote.KyberSwap = (a) => a;
    const q: FlowfiRouteQuote = {
      out: 990n,
      routerOut: 1000n,
      legs: [
        {
          src: "KyberSwap",
          amount: 1000n,
          out: 1000n,
          raw: { amountIn: "1000", amountOut: "1000" },
        },
      ],
    };
    const tx = await buildFlowfiTx(q, USDC, EURC, 1000n, recipient);
    expect(decodeSwap(tx.data)[3]).toBe(SLIPPAGE(1000n));
  });

  it("uses the given minimum for the pre-show simulation", async () => {
    world.quote.KyberSwap = (a) => a;
    const q: FlowfiRouteQuote = {
      out: 100n,
      legs: [
        { src: "KyberSwap", amount: 100n, out: 100n, raw: { amountIn: "100", amountOut: "100" } },
      ],
    };
    const tx = await buildFlowfiTx(q, USDC, EURC, 100n, SIM_ADDR, 0n);
    expect(decodeSwap(tx.data)[3]).toBe(0n);
  });

  const one = (src: Src, amount = 100n, out = 100n): FlowfiRouteQuote => ({
    out,
    legs: [
      {
        src,
        amount,
        out,
        raw:
          src === "Uniswap"
            ? uniRaw([v3Path(amount, out)], out)
            : { amountIn: String(amount), amountOut: String(out) },
      },
    ],
  });

  it("refuses while the router is paused", async () => {
    world.paused = true;
    await expect(buildFlowfiTx(one("KyberSwap"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /paused/,
    );
  });

  it("refuses a source the router no longer allowlists", async () => {
    world.quote.KyberSwap = (a) => a;
    world.allowed[KYBER] = false;
    await expect(buildFlowfiTx(one("KyberSwap"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /route changed/,
    );
  });

  it("refuses legs that don't add up to the input", async () => {
    world.quote.KyberSwap = (a) => a;
    await expect(buildFlowfiTx(one("KyberSwap", 99n), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /route changed/,
    );
    await expect(
      buildFlowfiTx(one("KyberSwap", 101n), USDC, EURC, 100n, recipient),
    ).rejects.toThrow(/route changed/);
  });

  it("refuses KyberSwap calldata for another router or with native value", async () => {
    world.quote.KyberSwap = (a) => a;
    world.kyberBuild = () => ({
      data: { data: "0x1a", routerAddress: EVIL, transactionValue: "0", amountOut: "100" },
    });
    await expect(buildFlowfiTx(one("KyberSwap"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected KyberSwap route/,
    );
    world.kyberBuild = () => ({
      data: { data: "0x1a", routerAddress: KYBER, transactionValue: "1", amountOut: "100" },
    });
    await expect(buildFlowfiTx(one("KyberSwap"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected KyberSwap route/,
    );
  });

  it("refuses De¹ calldata for another router or with native value", async () => {
    world.quote["De¹"] = (a) => a;
    world.de1Swap = () => ({
      code: 200,
      data: { data: "0x2b", to: EVIL, value: "0", outAmount: "100" },
    });
    await expect(buildFlowfiTx(one("De¹"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected De¹ route/,
    );
    world.de1Swap = () => ({
      code: 200,
      data: { data: "0x2b", to: DE1, value: "5", outAmount: "100" },
    });
    await expect(buildFlowfiTx(one("De¹"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected De¹ route/,
    );
  });

  it("refuses LI.FI calldata that targets or approves anything but the LI.FI Diamond, or sends native value", async () => {
    world.quote["LI.FI"] = (a) => a;
    const tx =
      (to: string, approval: string, value = "0") =>
      () => ({
        estimate: { toAmount: "100", approvalAddress: approval },
        transactionRequest: { to, data: "0x1f", value },
      });
    world.lifiTx = tx(EVIL, LIFI);
    await expect(buildFlowfiTx(one("LI.FI"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected LI.FI route/,
    );
    world.lifiTx = tx(LIFI, EVIL);
    await expect(buildFlowfiTx(one("LI.FI"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected LI.FI route/,
    );
    world.lifiTx = tx(LIFI, LIFI, "1");
    await expect(buildFlowfiTx(one("LI.FI"), USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Unexpected LI.FI route/,
    );
  });

  it("refuses a Uniswap route that no longer fits the leg", async () => {
    const q: FlowfiRouteQuote = {
      out: 99n,
      legs: [{ src: "Uniswap", amount: 100n, out: 99n, raw: uniRaw([v3Path(90n, 99n)], 99n) }],
    };
    await expect(buildFlowfiTx(q, USDC, EURC, 100n, recipient)).rejects.toThrow(
      /Uniswap's route changed/,
    );
  });

  it("refuses when the freshly built legs pay less than the minimum", async () => {
    world.quote.KyberSwap = (a) => a;
    world.kyberBuild = () => ({
      data: { data: "0x1a", routerAddress: KYBER, transactionValue: "0", amountOut: "900" },
    });
    const q: FlowfiRouteQuote = {
      out: 1000n,
      legs: [
        {
          src: "KyberSwap",
          amount: 1000n,
          out: 1000n,
          raw: { amountIn: "1000", amountOut: "1000" },
        },
      ],
    };
    await expect(buildFlowfiTx(q, USDC, EURC, 1000n, recipient)).rejects.toThrow(/price changed/);
  });
});

// ---------------------------------------------------------------- quoting (with the onchain check)

describe("flowfiRouteQuote", () => {
  const AMOUNT = 1_000_000n;

  it("returns nothing for a zero amount or the same token", async () => {
    world.quote.KyberSwap = (a) => a;
    expect(await flowfiRouteQuote(USDC, EURC, 0n)).toBeNull();
    expect(await flowfiRouteQuote(USDC, { ...USDC }, AMOUNT)).toBeNull();
  });

  it("returns nothing while the router is paused or no source is allowlisted", async () => {
    world.quote.KyberSwap = (a) => a;
    world.paused = true;
    expect(await flowfiRouteQuote(USDC, EURC, AMOUNT)).toBeNull();
    world = { ...freshWorld(), allowed: {}, quote: { KyberSwap: (a) => a } };
    installEnv();
    expect(await flowfiRouteQuote(USDC, EURC, AMOUNT)).toBeNull();
  });

  it("only uses sources the router allowlists onchain", async () => {
    world.allowed = { [DE1]: true };
    world.quote = { KyberSwap: (a) => a * 2n, "De¹": (a) => a };
    const q = await flowfiRouteQuote(USDC, EURC, AMOUNT);
    expect(q!.legs.map((l) => l.src)).toEqual(["De¹"]);
  });

  it("shows what the simulation really pays when it is less than the quote", async () => {
    world.allowed = { [KYBER]: true };
    world.quote.KyberSwap = (a) => a;
    world.real.KyberSwap = (a) => a - 1000n;
    const q = await flowfiRouteQuote(USDC, EURC, AMOUNT);
    expect(q!.out).toBe(AMOUNT - 1000n);
    expect(q!.routerOut).toBe(AMOUNT - 1000n);
    expect(q!.verified).toEqual({ KyberSwap: AMOUNT - 1000n });
    expect(q!.gasUsd).toBeGreaterThan(0);
  });

  it("never shows more than the quote, even if the simulation pays more", async () => {
    world.allowed = { [KYBER]: true };
    world.quote.KyberSwap = (a) => a;
    world.real.KyberSwap = (a) => a + 5n;
    expect((await flowfiRouteQuote(USDC, EURC, AMOUNT))!.out).toBe(AMOUNT);
  });

  it("picks the source that really pays more, not the one that quotes more", async () => {
    world.allowed = { [KYBER]: true, [DE1]: true };
    world.quote = { KyberSwap: (a) => (a * 102n) / 100n, "De¹": (a) => a };
    world.real = { KyberSwap: (a) => (a * 90n) / 100n, "De¹": (a) => a };
    // Split quotes are worse than Kyber alone here, so only the single sources are candidates.
    const q = await flowfiRouteQuote(USDC, EURC, AMOUNT);
    expect(q!.legs.map((l) => l.src)).toEqual(["De¹"]);
    expect(q!.out).toBe(AMOUNT);
  });

  it("splits between the two best sources only when the split pays more than 0.01% over the best single one", async () => {
    world.allowed = { [KYBER]: true, [DE1]: true };
    // Each source gets worse the more it is given, so a split pays more.
    const curve = (a: bigint) => a - (a * a) / 10_000_000n;
    world.quote = { KyberSwap: curve, "De¹": curve };
    const q = await flowfiRouteQuote(USDC, EURC, AMOUNT);
    expect(q!.legs).toHaveLength(2);
    expect(q!.legs.reduce((s, l) => s + l.amount, 0n)).toBe(AMOUNT);
    expect(q!.out).toBeGreaterThan(curve(AMOUNT));

    // A split that pays only a hair more than the best single source isn't worth its extra gas.
    world = { ...freshWorld(), allowed: { [KYBER]: true, [DE1]: true } };
    installEnv();
    world.quote = { KyberSwap: (a) => a + (a === AMOUNT ? 0n : 1n), "De¹": (a) => a };
    const single = await flowfiRouteQuote(USDC, EURC, AMOUNT);
    expect(single!.legs).toHaveLength(1);
  });

  const rejected: [string, (r: SimResult) => SimResult][] = [
    ["the route reverts", (r) => ({ ...r, ok: false })],
    ["the router keeps some input", (r) => ({ ...r, rInAfter: r.rInBefore + 1n })],
    ["the router pays out tokens it already held", (r) => ({ ...r, rOutAfter: r.rOutBefore - 1n })],
    ["the router keeps some output", (r) => ({ ...r, rOutAfter: r.rOutBefore + 1n })],
    ["more than the input is spent", (r) => ({ ...r, inBefore: r.inBefore + 1n })],
    ["nothing arrives", (r) => ({ ...r, outAfter: r.outBefore })],
    [
      "the router reports less than the user received",
      (r) => ({ ...r, routerOut: r.outAfter - r.outBefore - 1n }),
    ],
  ];
  it.each(rejected)("drops a route whose simulation shows %s", async (_name, tamper) => {
    world.allowed = { [KYBER]: true };
    world.quote.KyberSwap = (a) => a;
    world.simOverride = tamper;
    expect(await flowfiRouteQuote(USDC, EURC, AMOUNT)).toBeNull();
    expect(world.simCalls).toBeGreaterThan(0);
  });

  it("runs every shown candidate through the simulation", async () => {
    world.allowed = { [KYBER]: true, [DE1]: true, [UNI]: true, [LIFI]: true };
    world.quote = { KyberSwap: (a) => a, "De¹": (a) => a, Uniswap: (a) => a, "LI.FI": (a) => a };
    const known: Partial<Record<Src, KnownQuote>> = {};
    const q = await flowfiRouteQuote(USDC, EURC, AMOUNT, known);
    expect(q).not.toBeNull();
    expect(world.simCalls).toBe(4); // the four single sources (no split beats them)
  });
});

// ---------------------------------------------------------------- Agent API copy

// The app shows its list after 8 seconds, with or without this route. In December 2026 it went missing for visitors whose
// connection to De¹ was slow, because one source could use up all of that time.
describe("a source that doesn't answer", () => {
  const IN = 100_000_000n;
  const inTime = async (p: Promise<FlowfiRouteQuote | null>) => {
    let q: FlowfiRouteQuote | null | undefined;
    void p.then((v) => (q = v));
    await vi.advanceTimersByTimeAsync(7900);
    return q;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    world.quote = { KyberSwap: (a) => (a * 93n) / 100n, "De¹": (a) => (a * 94n) / 100n, Uniswap: (a) => (a * 92n) / 100n };
  });

  it.each(["hangs", "blocked"] as const)("De¹'s price %s: the route is shown in time, from the others", async (quote) => {
    world.de1 = { quote };
    const q = await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(q?.out).toBe(93_000_000n);
    expect(q?.legs.map((l) => l.src)).toEqual(["KyberSwap"]);
  });
  it("De¹ gives a price but hangs while preparing: the route is still shown in time", async () => {
    world.de1 = { swap: "hangs" };
    const q = await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(q?.legs.map((l) => l.src)).toEqual(["KyberSwap"]);
  });
  it("isn't asked again for half a minute, and then it is", async () => {
    world.de1 = { quote: "blocked" };
    await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(world.de1Asked).toBe(1);
    world.de1 = undefined;
    await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(world.de1Asked).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    const q = await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(world.de1Asked).toBeGreaterThan(1);
    expect(q?.legs.map((l) => l.src)).toEqual(["De¹"]);
  });
  it("having no route is an answer: it is asked again next time", async () => {
    world.quote["De¹"] = undefined;
    await inTime(flowfiRouteQuote(USDC, EURC, IN));
    await inTime(flowfiRouteQuote(USDC, EURC, IN));
    expect(world.de1Asked).toBe(2);
  });
});

describe("Agent API", () => {
  it("runs the same route code: agent-api/flowfiRoute.mjs matches a fresh build of this module", async () => {
    const banner =
      "// GENERATED from src/components/flowfiRouteCore.ts by 'npm run build:agent-route'. Do not edit by hand.";
    const r = await build({
      entryPoints: ["src/components/flowfiRouteCore.ts"],
      bundle: true,
      platform: "node",
      format: "esm",
      external: ["viem"],
      target: "node20",
      legalComments: "none",
      banner: { js: banner },
      write: false,
      outfile: "agent-api/flowfiRoute.mjs",
    });
    const fresh = r.outputFiles[0].text;
    // Line endings aside (Git may check files out with CRLF on Windows).
    const lf = (t: string) => t.replace(/\r\n/g, "\n");
    expect(
      lf(committedAgentRoute),
      "agent-api/flowfiRoute.mjs is out of date: run npm run build:agent-route",
    ).toBe(lf(fresh));
  });
});
