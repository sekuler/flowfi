import { erc20Abi, encodeFunctionData, decodeFunctionResult, encodeAbiParameters, encodePacked, concatHex, keccak256, pad, toHex, type PublicClient, type StateOverride } from "viem";

// FlowFi route core: the one place the route's logic lives. It has no app imports, so the same code runs in the
// browser (flowfiRoute.ts: Best price and the FlowFi Swap tab) and on the Agent API server (agent-api/flowfiRoute.mjs,
// generated from this file with `npm run build:agent-route`). Each side passes its own RPC client and API access.
//
// FlowFiSplitRouter on Arc Mainnet (contracts/mainnet/FlowFiSplitRouter.sol, verified on Arcscan) pulls the input
// once, runs up to 4 allowlisted DEX calls, checks the total output and sends it to the user. It keeps nothing
// between transactions. A source is used only if the router has it allowlisted onchain right now.
//   KyberSwap, De¹, LI.FI: Approve mode (the router approves the source's router for exactly its leg).
//   Uniswap: Transfer mode (the router sends the leg to the Universal Router, which swaps from its own balance,
//            pays the output to the router and sweeps any unused input back).

export const FLOWFI_ROUTER = "0x053bd67670f6c85facbdff65721ecfb5a3ef50a6";
// KyberSwap MetaAggregationRouterV2 on Arc (docs.kyberswap.com, Contracts & Addresses).
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
// De¹ Exchange router on Arc (docs.de1.exchange).
const DE1_ROUTER = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
const DE1_API = "https://open-api.de1.exchange/v4/arc";
// Uniswap Universal Router 2.1.2 on Arc (Uniswap/universal-router deploy-addresses/arc.json). Quotes come from the
// Uniswap Trading API through FlowFi's server (/api/uniswap), which adds the API key.
const UNI_ROUTER = "0x8702463e73f74d0b6765abceb314ef07acb92650";
const SLIPPAGE_BPS = 50; // 0.5%
const SPLITS = [2500n, 5000n, 7500n];
// Every source request gives up after this, so a stalled API can't hold a quote or a paid Agent API request.
const API_TIMEOUT_MS = 8000;
// The app shows its list after 8 seconds, with this route or without it. So one slow source can't have all of that time:
// it is left out after this long, and the route goes on with the others.
const SOURCE_WAIT_MS = 3000;
const CHECK_WAIT_MS = 3500;
const within = <T,>(p: Promise<T>, ms: number, late?: () => void): Promise<T | null> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<null>((r) => { t = setTimeout(() => { late?.(); r(null); }, ms); })]).finally(() => clearTimeout(t));
};

const ROUTER_ABI = [
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "allowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "transferAllowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  {
    type: "function", name: "swap", stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" },
      { name: "amountIn", type: "uint256" }, { name: "minAmountOut", type: "uint256" },
      { name: "legs", type: "tuple[]", components: [
        { name: "target", type: "address" }, { name: "spender", type: "address" },
        { name: "amountIn", type: "uint256" }, { name: "data", type: "bytes" }, { name: "mode", type: "uint8" },
      ] },
      { name: "recipient", type: "address" }, { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;
const MODE_APPROVE = 0;
const MODE_TRANSFER = 1;

const ARC_MAINNET_CHAIN_ID = 5042;

// What differs between the browser and the server: the RPC client and how Uniswap / LI.FI are reached (the browser
// goes through FlowFi's server, which adds the API keys; the Agent API holds its own keys). KyberSwap is asked
// directly unless `kyber` is given (the browser's way around its request limit, see kyberApi.ts).
type KyberCall = (path: string, init?: { method?: "GET" | "POST"; body?: string }) => Promise<Response>;
export type FlowfiEnv = {
  client: PublicClient;
  kyber?: KyberCall;
  uniswapQuote: (body: Record<string, unknown>) => Promise<{ ok: boolean; json: unknown }>;
  lifiQuote: (params: URLSearchParams) => Promise<{ ok: boolean; json: unknown }>;
  lifiDiamond: () => Promise<string | null>;
};
let env: FlowfiEnv | null = null;
export function setFlowfiEnv(e: FlowfiEnv) { env = e; routerState = null; restUntil.clear(); }
const need = () => { if (!env) throw new Error("FlowFi route is not configured."); return env; };
const kyber: KyberCall = (path, init = {}) => (need().kyber ?? kyberDirect)(path, init);
const kyberDirect: KyberCall = (path, { method = "GET", body } = {}) => fetch(KYBER_API + path, {
  method, body, signal: AbortSignal.timeout(API_TIMEOUT_MS), headers: { ...(body ? { "Content-Type": "application/json" } : {}), "x-client-id": "flowfi" },
});
// The RPC client of the current environment, read on use.
const pc = new Proxy({} as PublicClient, { get: (_t, k) => (need().client as unknown as Record<string | symbol, unknown>)[k] });

export type FTok = { address: string; decimals: number };
export type LegSource = "KyberSwap" | "De¹" | "LI.FI" | "Uniswap";
// A source that didn't answer at all (down, too slow, or blocked on the visitor's computer, as some antivirus programs do
// with De¹) isn't asked again for half a minute, so the next lists don't wait for it. "No route" is an answer.
const REST_MS = 30_000;
const restUntil = new Map<LegSource, number>();
/** What fetch throws when there was no answer at all (Chrome, Firefox, Safari and Node each word it their way). */
export const noAnswer = (e: unknown) => e instanceof TypeError && /fetch|network|load failed/i.test(e.message);
export const restSource = (src: LegSource) => { restUntil.set(src, Date.now() + REST_MS); };
export const isResting = (src: LegSource) => (restUntil.get(src) ?? 0) > Date.now();
type LegQuote = { src: LegSource; amount: bigint; out: bigint; raw: unknown; gas?: bigint };
// gasUsd: estimated network cost of the whole router transaction, in $ (Arc gas is paid in USDC).
// verified: what each single source really paid when run through the router (no fee is added there, so it is what a
// direct swap with that source pays too). The app uses it to cap any source whose quote is higher than that.
// out: what the user really receives. routerOut: what the router itself receives from the legs (the same unless the
// output token takes a transfer tax on the router -> user transfer); the router's minimum is checked on that amount.
export type FlowfiRouteQuote = { out: bigint; legs: LegQuote[]; gasUsd?: number; routerOut?: bigint; verified?: Partial<Record<LegSource, bigint>> };
// A full-amount quote the caller already has from a source, reused so the source isn't asked twice.
export type KnownQuote = { out: bigint; raw: unknown };

// Gas the router itself adds on top of the legs (input pull, approvals, checks, output transfer), and a fallback per
// leg when the source gives no estimate. Only used for the "Network cost" shown before sending.
const ROUTER_GAS = 120000n;
const LEG_GAS_FALLBACK = 300000n;
const toBig = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : typeof v === "number" && Number.isFinite(v) ? BigInt(Math.round(v)) : undefined);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------- router state ----------

// Which leg sources the router accepts right now (read onchain, cached for 5 minutes; retried after a failure).
type RouterState = { paused: boolean; ready: LegSource[]; lifiDiamond: string | null };
// A complete read is kept for 5 minutes; one where any call failed (e.g. a rate-limited RPC) only for 15 seconds,
// so a passing hiccup doesn't hide the route for long.
let routerState: { at: number; ttl: number; p: Promise<RouterState> } | null = null;
function loadRouterState(): Promise<RouterState> {
  if (!routerState || Date.now() - routerState.at > routerState.ttl) {
    const entry = { at: Date.now(), ttl: 5 * 60_000, p: null as unknown as Promise<RouterState> };
    const failed = <T,>(v: T) => () => { entry.ttl = 15_000; return v; };
    entry.p = (async () => {
      const lifiDiamond = (await need().lifiDiamond().catch(failed(null)))?.toLowerCase() ?? null;
      const isAllowed = (a: string) => pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "allowed", args: [a as `0x${string}`, a as `0x${string}`] }).catch(failed(false));
      const [paused, kyber, de1, lifi, uni] = await Promise.all([
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "paused" }).catch(failed(true)),
        isAllowed(KYBER_ROUTER), isAllowed(DE1_ROUTER), lifiDiamond ? isAllowed(lifiDiamond) : Promise.resolve(false),
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "transferAllowed", args: [UNI_ROUTER] }).catch(failed(false)),
      ]);
      const ready: LegSource[] = [];
      if (kyber) ready.push("KyberSwap");
      if (de1) ready.push("De¹");
      if (lifi) ready.push("LI.FI");
      if (uni) ready.push("Uniswap");
      return { paused, ready, lifiDiamond };
    })().catch(failed({ paused: true, ready: [] as LegSource[], lifiDiamond: null }));
    routerState = entry;
  }
  return routerState.p;
}

// ---------- sources ----------

const de1Gas = () => pc.getGasPrice().catch(() => 160000000000n);
function de1Params(from: FTok, to: FTok, amount: bigint, gasPrice: bigint) {
  return new URLSearchParams({
    inTokenAddress: from.address, outTokenAddress: to.address,
    amountDecimals: amount.toString(), gasPriceDecimals: gasPrice.toString(),
    slippage: String(SLIPPAGE_BPS / 100), // in percent; the router's own minTotalOut decides in the end
  });
}

function lifiParams(from: FTok, to: FTok, amount: bigint) {
  return new URLSearchParams({
    fromChain: String(ARC_MAINNET_CHAIN_ID), toChain: String(ARC_MAINNET_CHAIN_ID),
    fromToken: from.address, toToken: to.address, fromAmount: amount.toString(),
    fromAddress: FLOWFI_ROUTER, toAddress: FLOWFI_ROUTER, integrator: "flowfi", slippage: String(SLIPPAGE_BPS / 10000),
  });
}

// ----- Uniswap (Universal Router commands, swapping from the router's own balance) -----
// Command and action ids: Uniswap/universal-router contracts/libraries/Commands.sol and
// Uniswap/v4-periphery src/libraries/Actions.sol + ActionConstants.sol.
const CMD_V3_SWAP_EXACT_IN = 0x00;
const CMD_SWEEP = 0x04;
const CMD_V2_SWAP_EXACT_IN = 0x08;
const CMD_V4_SWAP = 0x10;
const ACT_SWAP_EXACT_IN = 0x07;
const ACT_SETTLE = 0x0b;
const ACT_TAKE = 0x0e;
const OPEN_DELTA = 0n; // settle / take the full open amount

type UniPool = {
  type?: string; address?: string;
  tokenIn?: { address?: string }; tokenOut?: { address?: string };
  fee?: string | number; tickSpacing?: string | number; hooks?: string;
  amountIn?: string; amountOut?: string;
};
type UniPlan = { commands: `0x${string}`; inputs: `0x${string}`[] };

// Turns a Trading API classic route (one or more paths, each a list of pools of one Uniswap version) into Universal
// Router commands that pay the output to FlowFi's router. Any route it can't express exactly is refused (null), and
// that quote is then not used as a leg.
export function uniPlan(route: unknown, from: FTok, to: FTok, legAmount: bigint): UniPlan | null {
  if (!Array.isArray(route) || route.length === 0) return null;
  const cmds: number[] = [];
  const inputs: `0x${string}`[] = [];
  let total = 0n;
  for (const path of route as UniPool[][]) {
    if (!Array.isArray(path) || path.length === 0) return null;
    const kind = path[0]?.type;
    if (!path.every((p) => p?.type === kind)) return null; // mixed-version path: not supported
    // The path must start with our input, chain hop to hop, and end with our output. Native (address 0) is refused.
    let cur = from.address;
    for (const p of path) {
      const a = p.tokenIn?.address ?? "", b = p.tokenOut?.address ?? "";
      if (!/^0x[0-9a-fA-F]{40}$/.test(a) || !/^0x[0-9a-fA-F]{40}$/.test(b) || !same(a, cur) || /^0x0{40}$/.test(b)) return null;
      cur = b;
    }
    if (!same(cur, to.address)) return null;
    const amtIn = toBig(path[0].amountIn);
    const out = toBig(path[path.length - 1].amountOut);
    if (!amtIn || !out || amtIn <= 0n) return null;
    total += amtIn;
    const minOut = (out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
    if (kind === "v2-pool") {
      const tokens = [from.address, ...path.map((p) => p.tokenOut!.address!)] as `0x${string}`[];
      cmds.push(CMD_V2_SWAP_EXACT_IN);
      inputs.push(encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }, { type: "uint256[]" }],
        [FLOWFI_ROUTER, amtIn, minOut, tokens, false, []]));
    } else if (kind === "v3-pool") {
      const parts: `0x${string}`[] = [from.address as `0x${string}`];
      for (const p of path) {
        const fee = Number(p.fee);
        if (!Number.isInteger(fee) || fee < 0 || fee >= 1 << 24) return null;
        parts.push(encodePacked(["uint24"], [fee]), p.tokenOut!.address! as `0x${string}`);
      }
      cmds.push(CMD_V3_SWAP_EXACT_IN);
      inputs.push(encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }, { type: "uint256[]" }],
        [FLOWFI_ROUTER, amtIn, minOut, concatHex(parts), false, []]));
    } else if (kind === "v4-pool") {
      const keys = [];
      for (const p of path) {
        const fee = Number(p.fee), ts = Number(p.tickSpacing);
        const hooks = p.hooks ?? "0x0000000000000000000000000000000000000000";
        if (!Number.isInteger(fee) || fee < 0 || fee >= 1 << 24 || !Number.isInteger(ts) || !/^0x[0-9a-fA-F]{40}$/.test(hooks)) return null;
        keys.push({ intermediateCurrency: p.tokenOut!.address! as `0x${string}`, fee, tickSpacing: ts, hooks: hooks as `0x${string}`, hookData: "0x" as `0x${string}` });
      }
      const actions = encodePacked(["uint8", "uint8", "uint8"], [ACT_SWAP_EXACT_IN, ACT_SETTLE, ACT_TAKE]);
      const swap = encodeV4ExactIn(from.address as `0x${string}`, keys, amtIn, minOut);
      // Pay the pool from the Universal Router's own balance (payerIsUser = false), take the output to FlowFi's router.
      const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], [from.address as `0x${string}`, OPEN_DELTA, false]);
      const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [to.address as `0x${string}`, FLOWFI_ROUTER, OPEN_DELTA]);
      cmds.push(CMD_V4_SWAP);
      inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, [swap, settle, take]]));
    } else return null;
  }
  // The paths must spend exactly this leg (the Universal Router gets exactly legAmount from FlowFi's router).
  if (total !== legAmount) return null;
  // Anything not spent goes back to FlowFi's router, which refunds it to the user.
  cmds.push(CMD_SWEEP);
  inputs.push(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [from.address as `0x${string}`, FLOWFI_ROUTER, 0n]));
  return { commands: concatHex(cmds.map((c) => encodePacked(["uint8"], [c]))), inputs };
}

// Universal Router 2.1.2 on Arc takes a per-hop minimum price list (minHopPriceX36) in V2, V3 and V4 swap inputs
// (universal-router contracts/base/Dispatcher.sol, v4-periphery IV4Router.sol). FlowFi passes it empty: the
// per-path amountOutMinimum and the router's total minimum already protect the user. Layouts were confirmed by
// simulating each against the deployed Universal Router on Arc Mainnet.
type PathKey = { intermediateCurrency: `0x${string}`; fee: number; tickSpacing: number; hooks: `0x${string}`; hookData: `0x${string}` };
const PATH_KEY = { type: "tuple[]", components: [
  { name: "intermediateCurrency", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" },
  { name: "hooks", type: "address" }, { name: "hookData", type: "bytes" },
] } as const;
function encodeV4ExactIn(currencyIn: `0x${string}`, path: PathKey[], amountIn: bigint, minOut: bigint): `0x${string}` {
  return encodeAbiParameters(
    [{ type: "tuple", components: [{ name: "currencyIn", type: "address" }, { name: "path", ...PATH_KEY }, { name: "minHopPriceX36", type: "uint256[]" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }] }],
    [{ currencyIn, path, minHopPriceX36: [], amountIn, amountOutMinimum: minOut }]);
}

async function uniQuoteForRouter(from: FTok, to: FTok, amount: bigint): Promise<{ out: bigint; raw: unknown; gas?: bigint } | null> {
  const r = await need().uniswapQuote({
    type: "EXACT_INPUT", amount: amount.toString(), tokenIn: from.address, tokenOut: to.address,
    tokenInChainId: String(ARC_MAINNET_CHAIN_ID), tokenOutChainId: String(ARC_MAINNET_CHAIN_ID),
    swapper: FLOWFI_ROUTER, slippageTolerance: SLIPPAGE_BPS / 100, routingPreference: "BEST_PRICE", protocols: ["V2", "V3", "V4"],
  });
  const d = r.json as { routing?: string; quote?: { output?: { amount?: string }; gasUseEstimate?: string } } | null;
  if (!r.ok || d?.routing !== "CLASSIC" || !d?.quote?.output?.amount) return null;
  return { out: BigInt(d.quote.output.amount), raw: d, gas: toBig(d.quote.gasUseEstimate) };
}

// A quote for one leg, sized for the router. `known` is a full-amount quote the caller already has.
async function legQuote(src: LegSource, from: FTok, to: FTok, amount: bigint, known?: KnownQuote): Promise<LegQuote | null> {
  if (!known && isResting(src)) return null;
  return within(askLeg(src, from, to, amount, known), SOURCE_WAIT_MS, () => restSource(src));
}
async function askLeg(src: LegSource, from: FTok, to: FTok, amount: bigint, known?: KnownQuote): Promise<LegQuote | null> {
  try {
    if (src === "KyberSwap") {
      if (known) { const rs = known.raw as { gas?: string }; return { src, amount, out: known.out, raw: known.raw, gas: toBig(rs?.gas) }; }
      const r = await kyber(`/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amount}&gasInclude=true&excludeRFQSources=true`);
      const d = await r.json();
      const rs = d?.data?.routeSummary;
      if (!r.ok || !rs?.amountOut || !same(String(d.data.routerAddress), KYBER_ROUTER)) return null;
      return { src, amount, out: BigInt(rs.amountOut), raw: rs, gas: toBig(rs.gas) };
    }
    if (src === "De¹") {
      if (known) return { src, amount, out: known.out, raw: known.raw };
      const r = await fetch(`${DE1_API}/quote?${de1Params(from, to, amount, await de1Gas())}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
      const d = await r.json();
      if (!r.ok || d?.code !== 200 || !d?.data?.outAmount || !same(String(d.data.exchange), DE1_ROUTER)) return null;
      return { src, amount, out: BigInt(d.data.outAmount), raw: d.data };
    }
    if (src === "Uniswap") {
      const q = known ? { out: known.out, raw: known.raw, gas: toBig((known.raw as { quote?: { gasUseEstimate?: string } })?.quote?.gasUseEstimate) } : await uniQuoteForRouter(from, to, amount);
      if (!q) return null;
      // Only routes the router can execute exactly are used.
      if (!uniPlan((q.raw as { quote?: { route?: unknown } })?.quote?.route, from, to, amount)) return null;
      return { src, amount, out: q.out, raw: q.raw, gas: q.gas };
    }
    // LI.FI's quote depends on the sender, so it is always asked with the router as sender and receiver.
    const r = await need().lifiQuote(lifiParams(from, to, amount));
    const d = r.json as { estimate?: { toAmount?: string; gasCosts?: { estimate?: unknown }[] }; transactionRequest?: unknown } | null;
    if (!r.ok || !d?.estimate?.toAmount || !d?.transactionRequest) return null;
    const costs: { estimate?: unknown }[] = Array.isArray(d.estimate.gasCosts) ? d.estimate.gasCosts : [];
    const units = costs.map((c) => toBig(c.estimate));
    return { src, amount, out: BigInt(d.estimate.toAmount), raw: d, gas: units.length && units.every((u) => u !== undefined) ? units.reduce((a, b) => a! + b!, 0n) : undefined };
  } catch (e) {
    if (noAnswer(e)) restSource(src);
    return null;
  }
}

// ---------- onchain check before showing a quote ----------
// Every FlowFi route is run on live Arc state before it is shown, with nothing signed or sent: the RouteSimulator
// code (contracts/tools/RouteSimulator.sol) is placed at a throwaway address inside an eth_call, given the input
// token, and calls FlowFi's router exactly as the user would. The amount it really receives is what the app shows.
// This catches sources whose quote is higher than what arrives (e.g. tokens with a transfer tax), routes that no
// longer execute, and any leg that leaves funds behind.
const SIM_ADDR = "0x00000000000000000000000000000000f10f1000";
export const SIMULATOR_CODE = "0x6080806040526004361015610012575f80fd5b5f3560e01c6385c2a25014610025575f80fd5b3461034e5760a036600319011261034e57600435906001600160a01b03821680830361034e576024356001600160a01b038116939084900361034e576044356001600160a01b038116929083900361034e576084359067ffffffffffffffff821161034e573660238301121561034e5781600401359267ffffffffffffffff841161034e57366024858501011161034e576370a0823160e01b86523060048701526020866024818a5afa95861561035a575f966104fe575b506040516370a0823160e01b815230600482015290602082602481895afa91821561035a575f926104ca575b506040516370a0823160e01b815260048101849052936020856024818c5afa94851561035a575f95610496575b506040516370a0823160e01b815260048101859052956020876024818b5afa96871561035a575f97610462575b5060405163095ea7b360e01b81526004810186905260643560248201526020816044815f8f5af1801561035a57610421575b509160245f809493848295604051948593018337810182815203925af13d15610419573d9667ffffffffffffffff881161040557604051976101e1601f8201601f19166020018a610532565b88523d5f60208a013e5b6040516370a0823160e01b8152306004820152916020836024818d5afa92831561035a575f936103d1575b506040516370a0823160e01b8152306004820152946020866024818c5afa95861561035a575f9661039a575b50602060249b6040519c8d80926370a0823160e01b82528560048301525afa9a8b1561035a575f9b610365575b506020906024604051809b81936370a0823160e01b835260048301525afa97881561035a575f9861030b575b50926101609897959261014097959260209b956040519c8d9b8c92151583528b828401528051809c81940152018c8c015e5f8a8a018c015260408a01526060890152608088015260a087015260c086015260e0850152610100840152610120830152601f01601f19168101030190f35b969491989750949198926020873d602011610352575b8161032e60209383610532565b8101031261034e579551929896979296939591949093919290602061029b565b5f80fd5b3d9150610321565b6040513d5f823e3d90fd5b909a506020813d602011610392575b8161038160209383610532565b8101031261034e575199602061026f565b3d9150610374565b9a955060208b3d6020116103c9575b816103b660209383610532565b8101031261034e57995194996020610242565b3d91506103a9565b9092506020813d6020116103fd575b816103ed60209383610532565b8101031261034e5751915f610216565b3d91506103e0565b634e487b7160e01b5f52604160045260245ffd5b6060966101eb565b6020939193813d60201161045a575b8161043d60209383610532565b8101031261034e575192831515840361034e579092506024610195565b3d9150610430565b9096506020813d60201161048e575b8161047e60209383610532565b8101031261034e5751955f610163565b3d9150610471565b9094506020813d6020116104c2575b816104b260209383610532565b8101031261034e5751935f610136565b3d91506104a5565b9091506020813d6020116104f6575b816104e660209383610532565b8101031261034e5751905f610109565b3d91506104d9565b9095506020813d60201161052a575b8161051a60209383610532565b8101031261034e5751945f6100dd565b3d915061050d565b90601f8019910116810190811067ffffffffffffffff8211176104055760405256fea2646970667358221220babf71baf97737642b7645ef8c7a405c055d0fec476e4cde4b91a0d771eec8ac64736f6c634300081c0033";
export const SIM_ABI = [{
  type: "function", name: "run", stateMutability: "nonpayable",
  inputs: [{ name: "router", type: "address" }, { name: "tin", type: "address" }, { name: "tout", type: "address" }, { name: "amt", type: "uint256" }, { name: "data", type: "bytes" }],
  outputs: [{ name: "ok", type: "bool" }, { name: "ret", type: "bytes" }, { name: "inBefore", type: "uint256" }, { name: "inAfter", type: "uint256" },
    { name: "outBefore", type: "uint256" }, { name: "outAfter", type: "uint256" },
    { name: "rInBefore", type: "uint256" }, { name: "rInAfter", type: "uint256" }, { name: "rOutBefore", type: "uint256" }, { name: "rOutAfter", type: "uint256" }],
}] as const;
const ARC_USDC = "0x3600000000000000000000000000000000000000";
// Storage slot of the balances mapping (keccak256(holder, slot)), read from the token contracts on Arc Mainnet.
// Any other token's slot is found once with a few eth_calls and cached.
const BALANCE_SLOT: Record<string, number> = {
  "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1": 9, // EURC
  "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": 9, // cirBTC
  "0x8a5d989bbb96929f689b0200f435f53da42bf490": 3, // USYC
};
const slotKey = (holder: string, slot: number) => keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder as `0x${string}`, BigInt(slot)]));
const slotSearch = new Map<string, Promise<number | null>>();
function balanceSlot(token: string): Promise<number | null> {
  const t = token.toLowerCase();
  if (t in BALANCE_SLOT) return Promise.resolve(BALANCE_SLOT[t]);
  if (!slotSearch.has(t)) {
    const probe = 0x5eed5eedn;
    slotSearch.set(t, (async () => {
      let errors = 0;
      const hits = await Promise.all(Array.from({ length: 16 }, async (_, slot) => {
        try {
          const r = await pc.call({ to: t as `0x${string}`, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [SIM_ADDR] }),
            stateOverride: [{ address: t as `0x${string}`, stateDiff: [{ slot: slotKey(SIM_ADDR, slot), value: pad(toHex(probe)) }] }] });
          return r.data && BigInt(r.data) === probe ? slot : null;
        } catch { errors++; return null; }
      }));
      const found = hits.find((h) => h !== null) ?? null;
      if (found === null && errors > 0) slotSearch.delete(t); // a failed probe is asked again next time
      // Kept when all 16 answered and none fits: the token keeps its balances elsewhere, which doesn't change.
      return found;
    })());
  }
  return slotSearch.get(t)!;
}

// What a FlowFi route really does on live state: the user's received amount and the router's own received amount
// (its return value), or null if it fails, spends more than the input, or changes the router's balances. Dust that
// anyone sent to the router earlier doesn't matter: only a change during the swap does.
async function simulateRoute(q: FlowfiRouteQuote, from: FTok, to: FTok, amountIn: bigint): Promise<{ got: bigint; routerOut: bigint } | null> {
  try {
    const override: StateOverride = [{ address: SIM_ADDR, code: SIMULATOR_CODE, balance: same(from.address, ARC_USDC) ? amountIn * 10n ** 12n + 10n ** 18n : 10n ** 18n }];
    if (!same(from.address, ARC_USDC)) {
      const slot = await balanceSlot(from.address);
      if (slot === null) return null;
      override.push({ address: from.address as `0x${string}`, stateDiff: [{ slot: slotKey(SIM_ADDR, slot), value: pad(toHex(amountIn)) }] });
    }
    const tx = await buildFlowfiTx(q, from, to, amountIn, SIM_ADDR, 0n);
    const r = await pc.call({
      account: "0x000000000000000000000000000000000000f10f", to: SIM_ADDR, gas: 15_000_000n, stateOverride: override,
      data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [FLOWFI_ROUTER, from.address as `0x${string}`, to.address as `0x${string}`, amountIn, tx.data] }),
    });
    if (!r.data) return null;
    const [ok, ret, inBefore, inAfter, outBefore, outAfter, rInBefore, rInAfter, rOutBefore, rOutAfter] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
    if (!ok || rInAfter !== rInBefore || rOutAfter !== rOutBefore || ret.length < 66) return null;
    const spent = inBefore - inAfter; // less than amountIn only if extra input was refunded to the user
    const got = outAfter - outBefore;
    const routerOut = BigInt(ret.slice(0, 66));
    if (spent > amountIn || got <= 0n || routerOut < got) return null;
    return { got, routerOut };
  } catch { return null; }
}

// ---------- quote ----------

// FlowFi route's quote: the best router-ready source on its own, or a split between the two best ones
// (25/75, 50/50, 75/25), whichever gives the most output. Arc -> Arc only.
// wanted: false once the user has moved on (another amount or token). The remaining requests are then not made.
export async function flowfiRouteQuote(from: FTok, to: FTok, amountIn: bigint, known: Partial<Record<LegSource, KnownQuote>> = {}, wanted: () => boolean = () => true): Promise<FlowfiRouteQuote | null> {
  if (amountIn <= 0n || same(from.address, to.address)) return null;
  const st = await loadRouterState();
  if (st.paused || st.ready.length === 0) return null;
  const singles = (await Promise.all(st.ready.map((s) => legQuote(s, from, to, amountIn, known[s]))))
    .filter((q): q is LegQuote => !!q)
    .sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : 0));
  if (singles.length === 0 || !wanted()) return null;
  const a = singles[0];
  let split: FlowfiRouteQuote | null = null;
  if (singles.length > 1) {
    const b = singles[1];
    const tries = await Promise.all(SPLITS.map(async (bps) => {
      const amtA = (amountIn * bps) / 10000n;
      const amtB = amountIn - amtA;
      if (amtA === 0n || amtB === 0n) return null;
      const [qa, qb] = await Promise.all([legQuote(a.src, from, to, amtA), legQuote(b.src, from, to, amtB)]);
      return qa && qb ? { out: qa.out + qb.out, legs: [qa, qb] } : null;
    }));
    for (const t of tries) if (t && (!split || t.out > split.out)) split = t;
  }
  if (!wanted()) return null;
  // Candidates by quoted output: the best split (only if it beats the best single by more than 0.01%, about what its
  // extra gas costs), then the single sources. Each is run onchain before it is shown; the first one that really
  // executes is checked against the next, and the one that really pays more wins, at the amount it really pays.
  const cands: FlowfiRouteQuote[] = [
    ...(split && split.out > a.out + a.out / 10000n ? [split] : []),
    ...singles.map((s) => ({ out: s.out, legs: [s] })),
  ];
  // Every candidate (at most the split and the 4 single sources) is run in parallel, so checking adds about one
  // round trip.
  const top = cands.slice(0, 5);
  const reals = await Promise.all(top.map((c) => within(simulateRoute(c, from, to, amountIn), CHECK_WAIT_MS)));
  let best: FlowfiRouteQuote | null = null;
  const verified: Partial<Record<LegSource, bigint>> = {};
  top.forEach((c, i) => {
    const real = reals[i];
    if (real === null) return;
    // What the source pays straight to a wallet: the router's own received amount (no FlowFi fee in between).
    if (c.legs.length === 1 && c.legs[0].amount === amountIn) verified[c.legs[0].src] = real.routerOut;
    const shown: FlowfiRouteQuote = { ...c, out: real.got < c.out ? real.got : c.out, routerOut: real.routerOut };
    if (!best || shown.out > best.out) best = shown;
  });
  if (!best) return null;
  const chosen: FlowfiRouteQuote = { ...(best as FlowfiRouteQuote), verified };
  const gasPrice = await pc.getGasPrice().catch(() => null);
  if (gasPrice !== null) {
    const units = chosen.legs.reduce((s, l) => s + (l.gas ?? LEG_GAS_FALLBACK), ROUTER_GAS);
    chosen.gasUsd = Number(units * gasPrice) / 1e18;
  }
  return chosen;
}

// ---------- build ----------

// Builds one leg's calldata with the router as sender and recipient, and checks it targets that source's known router.
// What is inside that calldata isn't read, because nothing depends on it: the router hands a leg only its own part of this
// swap's input, holds nothing else, and pays out at least minTotalOut or undoes everything. The finished transaction is
// also run on live state before anybody signs it.
async function buildLeg(leg: LegQuote, from: FTok, to: FTok, lifiDiamond: string | null): Promise<{ target: `0x${string}`; data: `0x${string}`; out: bigint; mode: number }> {
  if (leg.src === "KyberSwap") {
    const r = await kyber("/route/build", {
      method: "POST",
      body: JSON.stringify({ routeSummary: leg.raw, sender: FLOWFI_ROUTER, recipient: FLOWFI_ROUTER, slippageTolerance: SLIPPAGE_BPS }),
    });
    const d = await r.json();
    if (!r.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build its part of the route.");
    if (!same(String(d.data.routerAddress), KYBER_ROUTER) || BigInt(d.data.transactionValue || 0) !== 0n) throw new Error("Unexpected KyberSwap route. Nothing was sent.");
    return { target: KYBER_ROUTER, data: d.data.data, out: BigInt(d.data.amountOut ?? 0), mode: MODE_APPROVE };
  }
  if (leg.src === "De¹") {
    const q = de1Params(from, to, leg.amount, await de1Gas());
    q.set("account", FLOWFI_ROUTER);
    const r = await fetch(`${DE1_API}/swap?${q}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De¹ couldn't build its part of the route.");
    if (!same(String(d.data.to), DE1_ROUTER) || BigInt(d.data.value || 0) !== 0n) throw new Error("Unexpected De¹ route. Nothing was sent.");
    return { target: DE1_ROUTER, data: d.data.data, out: BigInt(d.data.outAmount ?? 0), mode: MODE_APPROVE };
  }
  if (leg.src === "Uniswap") {
    const plan = uniPlan((leg.raw as { quote?: { route?: unknown } })?.quote?.route, from, to, leg.amount);
    if (!plan) throw new Error("Uniswap's route changed. Nothing was sent.");
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const data = encodeFunctionData({
      abi: [{ type: "function", name: "execute", stateMutability: "payable", inputs: [{ name: "commands", type: "bytes" }, { name: "inputs", type: "bytes[]" }, { name: "deadline", type: "uint256" }], outputs: [] }],
      functionName: "execute", args: [plan.commands, plan.inputs, deadline],
    });
    return { target: UNI_ROUTER, data, out: leg.out, mode: MODE_TRANSFER };
  }
  const q = await askLeg("LI.FI", from, to, leg.amount); // chosen already, so it gets the full time to answer
  const tr = q?.raw as { transactionRequest?: { to: string; data: `0x${string}`; value?: string }; estimate?: { approvalAddress?: string } } | undefined;
  if (!q || !tr?.transactionRequest || !lifiDiamond) throw new Error("LI.FI couldn't build its part of the route.");
  const t = tr.transactionRequest.to.toLowerCase();
  if (t !== lifiDiamond || String(tr.estimate?.approvalAddress ?? t).toLowerCase() !== lifiDiamond || BigInt(tr.transactionRequest.value || 0) !== 0n) throw new Error("Unexpected LI.FI route. Nothing was sent.");
  return { target: lifiDiamond as `0x${string}`, data: tr.transactionRequest.data, out: q.out, mode: MODE_APPROVE };
}

// Fresh calldata for every leg and the single router transaction that runs them. The router reverts unless the
// user receives at least `minOut` (the shown amount minus 0.5%).
// `minOutOverride` is only for the pre-show simulation (0 there, so the real output can be measured).
export async function buildFlowfiTx(q: FlowfiRouteQuote, from: FTok, to: FTok, amountIn: bigint, recipient: string, minOutOverride?: bigint): Promise<{ to: `0x${string}`; data: `0x${string}`; minOut: bigint }> {
  const st = await loadRouterState();
  if (st.paused) throw new Error("The FlowFi route is paused right now. Please pick another route.");
  if (q.legs.some((l) => !st.ready.includes(l.src))) throw new Error("The FlowFi route changed. Nothing was sent. Review the routes again.");
  if (q.legs.reduce((s, l) => s + l.amount, 0n) !== amountIn) throw new Error("The FlowFi route changed. Nothing was sent. Review the routes again.");
  const built = await Promise.all(q.legs.map((l) => buildLeg(l, from, to, st.lifiDiamond)));
  // The router checks its own received amount, so the minimum is set on that (measured before the quote was shown).
  // With a transfer tax on the output token, the user then gets at least the shown amount minus 0.5% as well.
  const minOut = minOutOverride ?? ((q.routerOut ?? q.out) * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
  if (minOutOverride === undefined && built.reduce((s, b) => s + b.out, 0n) < minOut) throw new Error("The FlowFi route's price changed. Nothing was sent. Review the routes again.");
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const data = encodeFunctionData({
    abi: ROUTER_ABI, functionName: "swap",
    args: [from.address as `0x${string}`, to.address as `0x${string}`, amountIn, minOut,
      q.legs.map((l, i) => ({ target: built[i].target, spender: built[i].target, amountIn: l.amount, data: built[i].data, mode: built[i].mode })),
      recipient as `0x${string}`, deadline],
  });
  return { to: FLOWFI_ROUTER, data, minOut };
}

