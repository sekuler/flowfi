// GENERATED from src/components/flowfiRouteCore.ts by 'npm run build:agent-route'. Do not edit by hand.

// src/components/flowfiRouteCore.ts
import { erc20Abi, encodeFunctionData, decodeFunctionResult, encodeAbiParameters, encodePacked, concatHex, keccak256, pad, toHex } from "viem";
var FLOWFI_ROUTER = "0x053bd67670f6c85facbdff65721ecfb5a3ef50a6";
var KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
var KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
var DE1_ROUTER = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
var DE1_API = "https://open-api.de1.exchange/v4/arc";
var UNI_ROUTER = "0x8702463e73f74d0b6765abceb314ef07acb92650";
var SLIPPAGE_BPS = 50;
var SPLITS = [2500n, 5000n, 7500n];
var API_TIMEOUT_MS = 8e3;
var SOURCE_WAIT_MS = 3e3;
var CHECK_WAIT_MS = 3500;
var within = (p, ms, late) => {
  let t;
  return Promise.race([p, new Promise((r) => {
    t = setTimeout(() => {
      late?.();
      r(null);
    }, ms);
  })]).finally(() => clearTimeout(t));
};
var ROUTER_ABI = [
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "allowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "transferAllowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }], outputs: [{ name: "", type: "bool" }] },
  {
    type: "function",
    name: "swap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" },
      { name: "tokenOut", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "minAmountOut", type: "uint256" },
      { name: "legs", type: "tuple[]", components: [
        { name: "target", type: "address" },
        { name: "spender", type: "address" },
        { name: "amountIn", type: "uint256" },
        { name: "data", type: "bytes" },
        { name: "mode", type: "uint8" }
      ] },
      { name: "recipient", type: "address" },
      { name: "deadline", type: "uint256" }
    ],
    outputs: [{ name: "amountOut", type: "uint256" }]
  }
];
var MODE_APPROVE = 0;
var MODE_TRANSFER = 1;
var ARC_MAINNET_CHAIN_ID = 5042;
var env = null;
function setFlowfiEnv(e) {
  env = e;
  routerState = null;
  restUntil.clear();
}
var need = () => {
  if (!env) throw new Error("FlowFi route is not configured.");
  return env;
};
var kyber = (path, init = {}) => (need().kyber ?? kyberDirect)(path, init);
var kyberDirect = (path, { method = "GET", body } = {}) => fetch(KYBER_API + path, {
  method,
  body,
  signal: AbortSignal.timeout(API_TIMEOUT_MS),
  headers: { ...body ? { "Content-Type": "application/json" } : {}, "x-client-id": "flowfi" }
});
var pc = new Proxy({}, { get: (_t, k) => need().client[k] });
var REST_MS = 3e4;
var restUntil = /* @__PURE__ */ new Map();
var noAnswer = (e) => e instanceof TypeError && /fetch|network|load failed/i.test(e.message);
var restSource = (src) => {
  restUntil.set(src, Date.now() + REST_MS);
};
var isResting = (src) => (restUntil.get(src) ?? 0) > Date.now();
var ROUTER_GAS = 120000n;
var LEG_GAS_FALLBACK = 300000n;
var toBig = (v) => typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : typeof v === "number" && Number.isFinite(v) ? BigInt(Math.round(v)) : void 0;
var same = (a, b) => a.toLowerCase() === b.toLowerCase();
var routerState = null;
function loadRouterState() {
  if (!routerState || Date.now() - routerState.at > routerState.ttl) {
    const entry = { at: Date.now(), ttl: 5 * 6e4, p: null };
    const failed = (v) => () => {
      entry.ttl = 15e3;
      return v;
    };
    entry.p = (async () => {
      const lifiDiamond = (await need().lifiDiamond().catch(failed(null)))?.toLowerCase() ?? null;
      const isAllowed = (a) => pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "allowed", args: [a, a] }).catch(failed(false));
      const [paused, kyber2, de1, lifi, uni] = await Promise.all([
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "paused" }).catch(failed(true)),
        isAllowed(KYBER_ROUTER),
        isAllowed(DE1_ROUTER),
        lifiDiamond ? isAllowed(lifiDiamond) : Promise.resolve(false),
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "transferAllowed", args: [UNI_ROUTER] }).catch(failed(false))
      ]);
      const ready = [];
      if (kyber2) ready.push("KyberSwap");
      if (de1) ready.push("De\xB9");
      if (lifi) ready.push("LI.FI");
      if (uni) ready.push("Uniswap");
      return { paused, ready, lifiDiamond };
    })().catch(failed({ paused: true, ready: [], lifiDiamond: null }));
    routerState = entry;
  }
  return routerState.p;
}
var de1Gas = () => pc.getGasPrice().catch(() => 160000000000n);
function de1Params(from, to, amount, gasPrice) {
  return new URLSearchParams({
    inTokenAddress: from.address,
    outTokenAddress: to.address,
    amountDecimals: amount.toString(),
    gasPriceDecimals: gasPrice.toString(),
    slippage: String(SLIPPAGE_BPS / 100)
    // in percent; the router's own minTotalOut decides in the end
  });
}
function lifiParams(from, to, amount) {
  return new URLSearchParams({
    fromChain: String(ARC_MAINNET_CHAIN_ID),
    toChain: String(ARC_MAINNET_CHAIN_ID),
    fromToken: from.address,
    toToken: to.address,
    fromAmount: amount.toString(),
    fromAddress: FLOWFI_ROUTER,
    toAddress: FLOWFI_ROUTER,
    integrator: "flowfi",
    slippage: String(SLIPPAGE_BPS / 1e4)
  });
}
var CMD_V3_SWAP_EXACT_IN = 0;
var CMD_SWEEP = 4;
var CMD_V2_SWAP_EXACT_IN = 8;
var CMD_V4_SWAP = 16;
var ACT_SWAP_EXACT_IN = 7;
var ACT_SETTLE = 11;
var ACT_TAKE = 14;
var OPEN_DELTA = 0n;
function uniPlan(route, from, to, legAmount) {
  if (!Array.isArray(route) || route.length === 0) return null;
  const cmds = [];
  const inputs = [];
  let total = 0n;
  for (const path of route) {
    if (!Array.isArray(path) || path.length === 0) return null;
    const kind = path[0]?.type;
    if (!path.every((p) => p?.type === kind)) return null;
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
    const minOut = out * BigInt(1e4 - SLIPPAGE_BPS) / 10000n;
    if (kind === "v2-pool") {
      const tokens = [from.address, ...path.map((p) => p.tokenOut.address)];
      cmds.push(CMD_V2_SWAP_EXACT_IN);
      inputs.push(encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }, { type: "uint256[]" }],
        [FLOWFI_ROUTER, amtIn, minOut, tokens, false, []]
      ));
    } else if (kind === "v3-pool") {
      const parts = [from.address];
      for (const p of path) {
        const fee = Number(p.fee);
        if (!Number.isInteger(fee) || fee < 0 || fee >= 1 << 24) return null;
        parts.push(encodePacked(["uint24"], [fee]), p.tokenOut.address);
      }
      cmds.push(CMD_V3_SWAP_EXACT_IN);
      inputs.push(encodeAbiParameters(
        [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }, { type: "uint256[]" }],
        [FLOWFI_ROUTER, amtIn, minOut, concatHex(parts), false, []]
      ));
    } else if (kind === "v4-pool") {
      const keys = [];
      for (const p of path) {
        const fee = Number(p.fee), ts = Number(p.tickSpacing);
        const hooks = p.hooks ?? "0x0000000000000000000000000000000000000000";
        if (!Number.isInteger(fee) || fee < 0 || fee >= 1 << 24 || !Number.isInteger(ts) || !/^0x[0-9a-fA-F]{40}$/.test(hooks)) return null;
        keys.push({ intermediateCurrency: p.tokenOut.address, fee, tickSpacing: ts, hooks, hookData: "0x" });
      }
      const actions = encodePacked(["uint8", "uint8", "uint8"], [ACT_SWAP_EXACT_IN, ACT_SETTLE, ACT_TAKE]);
      const swap = encodeV4ExactIn(from.address, keys, amtIn, minOut);
      const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], [from.address, OPEN_DELTA, false]);
      const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [to.address, FLOWFI_ROUTER, OPEN_DELTA]);
      cmds.push(CMD_V4_SWAP);
      inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, [swap, settle, take]]));
    } else return null;
  }
  if (total !== legAmount) return null;
  cmds.push(CMD_SWEEP);
  inputs.push(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [from.address, FLOWFI_ROUTER, 0n]));
  return { commands: concatHex(cmds.map((c) => encodePacked(["uint8"], [c]))), inputs };
}
var PATH_KEY = { type: "tuple[]", components: [
  { name: "intermediateCurrency", type: "address" },
  { name: "fee", type: "uint24" },
  { name: "tickSpacing", type: "int24" },
  { name: "hooks", type: "address" },
  { name: "hookData", type: "bytes" }
] };
function encodeV4ExactIn(currencyIn, path, amountIn, minOut) {
  return encodeAbiParameters(
    [{ type: "tuple", components: [{ name: "currencyIn", type: "address" }, { name: "path", ...PATH_KEY }, { name: "minHopPriceX36", type: "uint256[]" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }] }],
    [{ currencyIn, path, minHopPriceX36: [], amountIn, amountOutMinimum: minOut }]
  );
}
async function uniQuoteForRouter(from, to, amount) {
  const r = await need().uniswapQuote({
    type: "EXACT_INPUT",
    amount: amount.toString(),
    tokenIn: from.address,
    tokenOut: to.address,
    tokenInChainId: String(ARC_MAINNET_CHAIN_ID),
    tokenOutChainId: String(ARC_MAINNET_CHAIN_ID),
    swapper: FLOWFI_ROUTER,
    slippageTolerance: SLIPPAGE_BPS / 100,
    routingPreference: "BEST_PRICE",
    protocols: ["V2", "V3", "V4"]
  });
  const d = r.json;
  if (!r.ok || d?.routing !== "CLASSIC" || !d?.quote?.output?.amount) return null;
  return { out: BigInt(d.quote.output.amount), raw: d, gas: toBig(d.quote.gasUseEstimate) };
}
async function legQuote(src, from, to, amount, known) {
  if (!known && isResting(src)) return null;
  return within(askLeg(src, from, to, amount, known), SOURCE_WAIT_MS, () => restSource(src));
}
async function askLeg(src, from, to, amount, known) {
  try {
    if (src === "KyberSwap") {
      if (known) {
        const rs2 = known.raw;
        return { src, amount, out: known.out, raw: known.raw, gas: toBig(rs2?.gas) };
      }
      const r2 = await kyber(`/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amount}&gasInclude=true&excludeRFQSources=true`);
      const d2 = await r2.json();
      const rs = d2?.data?.routeSummary;
      if (!r2.ok || !rs?.amountOut || !same(String(d2.data.routerAddress), KYBER_ROUTER)) return null;
      return { src, amount, out: BigInt(rs.amountOut), raw: rs, gas: toBig(rs.gas) };
    }
    if (src === "De\xB9") {
      if (known) return { src, amount, out: known.out, raw: known.raw };
      const r2 = await fetch(`${DE1_API}/quote?${de1Params(from, to, amount, await de1Gas())}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
      const d2 = await r2.json();
      if (!r2.ok || d2?.code !== 200 || !d2?.data?.outAmount || !same(String(d2.data.exchange), DE1_ROUTER)) return null;
      return { src, amount, out: BigInt(d2.data.outAmount), raw: d2.data };
    }
    if (src === "Uniswap") {
      const q = known ? { out: known.out, raw: known.raw, gas: toBig(known.raw?.quote?.gasUseEstimate) } : await uniQuoteForRouter(from, to, amount);
      if (!q) return null;
      if (!uniPlan(q.raw?.quote?.route, from, to, amount)) return null;
      return { src, amount, out: q.out, raw: q.raw, gas: q.gas };
    }
    const r = await need().lifiQuote(lifiParams(from, to, amount));
    const d = r.json;
    if (!r.ok || !d?.estimate?.toAmount || !d?.transactionRequest) return null;
    const costs = Array.isArray(d.estimate.gasCosts) ? d.estimate.gasCosts : [];
    const units = costs.map((c) => toBig(c.estimate));
    return { src, amount, out: BigInt(d.estimate.toAmount), raw: d, gas: units.length && units.every((u) => u !== void 0) ? units.reduce((a, b) => a + b, 0n) : void 0 };
  } catch (e) {
    if (noAnswer(e)) restSource(src);
    return null;
  }
}
var SIM_ADDR = "0x00000000000000000000000000000000f10f1000";
var SIMULATOR_CODE = "0x6080806040526004361015610012575f80fd5b5f3560e01c6385c2a25014610025575f80fd5b3461034e5760a036600319011261034e57600435906001600160a01b03821680830361034e576024356001600160a01b038116939084900361034e576044356001600160a01b038116929083900361034e576084359067ffffffffffffffff821161034e573660238301121561034e5781600401359267ffffffffffffffff841161034e57366024858501011161034e576370a0823160e01b86523060048701526020866024818a5afa95861561035a575f966104fe575b506040516370a0823160e01b815230600482015290602082602481895afa91821561035a575f926104ca575b506040516370a0823160e01b815260048101849052936020856024818c5afa94851561035a575f95610496575b506040516370a0823160e01b815260048101859052956020876024818b5afa96871561035a575f97610462575b5060405163095ea7b360e01b81526004810186905260643560248201526020816044815f8f5af1801561035a57610421575b509160245f809493848295604051948593018337810182815203925af13d15610419573d9667ffffffffffffffff881161040557604051976101e1601f8201601f19166020018a610532565b88523d5f60208a013e5b6040516370a0823160e01b8152306004820152916020836024818d5afa92831561035a575f936103d1575b506040516370a0823160e01b8152306004820152946020866024818c5afa95861561035a575f9661039a575b50602060249b6040519c8d80926370a0823160e01b82528560048301525afa9a8b1561035a575f9b610365575b506020906024604051809b81936370a0823160e01b835260048301525afa97881561035a575f9861030b575b50926101609897959261014097959260209b956040519c8d9b8c92151583528b828401528051809c81940152018c8c015e5f8a8a018c015260408a01526060890152608088015260a087015260c086015260e0850152610100840152610120830152601f01601f19168101030190f35b969491989750949198926020873d602011610352575b8161032e60209383610532565b8101031261034e579551929896979296939591949093919290602061029b565b5f80fd5b3d9150610321565b6040513d5f823e3d90fd5b909a506020813d602011610392575b8161038160209383610532565b8101031261034e575199602061026f565b3d9150610374565b9a955060208b3d6020116103c9575b816103b660209383610532565b8101031261034e57995194996020610242565b3d91506103a9565b9092506020813d6020116103fd575b816103ed60209383610532565b8101031261034e5751915f610216565b3d91506103e0565b634e487b7160e01b5f52604160045260245ffd5b6060966101eb565b6020939193813d60201161045a575b8161043d60209383610532565b8101031261034e575192831515840361034e579092506024610195565b3d9150610430565b9096506020813d60201161048e575b8161047e60209383610532565b8101031261034e5751955f610163565b3d9150610471565b9094506020813d6020116104c2575b816104b260209383610532565b8101031261034e5751935f610136565b3d91506104a5565b9091506020813d6020116104f6575b816104e660209383610532565b8101031261034e5751905f610109565b3d91506104d9565b9095506020813d60201161052a575b8161051a60209383610532565b8101031261034e5751945f6100dd565b3d915061050d565b90601f8019910116810190811067ffffffffffffffff8211176104055760405256fea2646970667358221220babf71baf97737642b7645ef8c7a405c055d0fec476e4cde4b91a0d771eec8ac64736f6c634300081c0033";
var SIM_ABI = [{
  type: "function",
  name: "run",
  stateMutability: "nonpayable",
  inputs: [{ name: "router", type: "address" }, { name: "tin", type: "address" }, { name: "tout", type: "address" }, { name: "amt", type: "uint256" }, { name: "data", type: "bytes" }],
  outputs: [
    { name: "ok", type: "bool" },
    { name: "ret", type: "bytes" },
    { name: "inBefore", type: "uint256" },
    { name: "inAfter", type: "uint256" },
    { name: "outBefore", type: "uint256" },
    { name: "outAfter", type: "uint256" },
    { name: "rInBefore", type: "uint256" },
    { name: "rInAfter", type: "uint256" },
    { name: "rOutBefore", type: "uint256" },
    { name: "rOutAfter", type: "uint256" }
  ]
}];
var ARC_USDC = "0x3600000000000000000000000000000000000000";
var BALANCE_SLOT = {
  "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1": 9,
  // EURC
  "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": 9,
  // cirBTC
  "0x8a5d989bbb96929f689b0200f435f53da42bf490": 3
  // USYC
};
var slotKey = (holder, slot) => keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, BigInt(slot)]));
var slotSearch = /* @__PURE__ */ new Map();
function balanceSlot(token) {
  const t = token.toLowerCase();
  if (t in BALANCE_SLOT) return Promise.resolve(BALANCE_SLOT[t]);
  if (!slotSearch.has(t)) {
    const probe = 0x5eed5eedn;
    slotSearch.set(t, (async () => {
      let errors = 0;
      const hits = await Promise.all(Array.from({ length: 16 }, async (_, slot) => {
        try {
          const r = await pc.call({
            to: t,
            data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [SIM_ADDR] }),
            stateOverride: [{ address: t, stateDiff: [{ slot: slotKey(SIM_ADDR, slot), value: pad(toHex(probe)) }] }]
          });
          return r.data && BigInt(r.data) === probe ? slot : null;
        } catch {
          errors++;
          return null;
        }
      }));
      const found = hits.find((h) => h !== null) ?? null;
      if (found === null && errors > 0) slotSearch.delete(t);
      return found;
    })());
  }
  return slotSearch.get(t);
}
async function simulateRoute(q, from, to, amountIn) {
  try {
    const override = [{ address: SIM_ADDR, code: SIMULATOR_CODE, balance: same(from.address, ARC_USDC) ? amountIn * 10n ** 12n + 10n ** 18n : 10n ** 18n }];
    if (!same(from.address, ARC_USDC)) {
      const slot = await balanceSlot(from.address);
      if (slot === null) return null;
      override.push({ address: from.address, stateDiff: [{ slot: slotKey(SIM_ADDR, slot), value: pad(toHex(amountIn)) }] });
    }
    const tx = await buildFlowfiTx(q, from, to, amountIn, SIM_ADDR, 0n);
    const r = await pc.call({
      account: "0x000000000000000000000000000000000000f10f",
      to: SIM_ADDR,
      gas: 15000000n,
      stateOverride: override,
      data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [FLOWFI_ROUTER, from.address, to.address, amountIn, tx.data] })
    });
    if (!r.data) return null;
    const [ok, ret, inBefore, inAfter, outBefore, outAfter, rInBefore, rInAfter, rOutBefore, rOutAfter] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
    if (!ok || rInAfter !== rInBefore || rOutAfter !== rOutBefore || ret.length < 66) return null;
    const spent = inBefore - inAfter;
    const got = outAfter - outBefore;
    const routerOut = BigInt(ret.slice(0, 66));
    if (spent > amountIn || got <= 0n || routerOut < got) return null;
    return { got, routerOut };
  } catch {
    return null;
  }
}
async function flowfiRouteQuote(from, to, amountIn, known = {}, wanted = () => true) {
  if (amountIn <= 0n || same(from.address, to.address)) return null;
  const st = await loadRouterState();
  if (st.paused || st.ready.length === 0) return null;
  const singles = (await Promise.all(st.ready.map((s) => legQuote(s, from, to, amountIn, known[s])))).filter((q) => !!q).sort((a2, b) => b.out > a2.out ? 1 : b.out < a2.out ? -1 : 0);
  if (singles.length === 0 || !wanted()) return null;
  const a = singles[0];
  let split = null;
  if (singles.length > 1) {
    const b = singles[1];
    const tries = await Promise.all(SPLITS.map(async (bps) => {
      const amtA = amountIn * bps / 10000n;
      const amtB = amountIn - amtA;
      if (amtA === 0n || amtB === 0n) return null;
      const [qa, qb] = await Promise.all([legQuote(a.src, from, to, amtA), legQuote(b.src, from, to, amtB)]);
      return qa && qb ? { out: qa.out + qb.out, legs: [qa, qb] } : null;
    }));
    for (const t of tries) if (t && (!split || t.out > split.out)) split = t;
  }
  if (!wanted()) return null;
  const cands = [
    ...split && split.out > a.out + a.out / 10000n ? [split] : [],
    ...singles.map((s) => ({ out: s.out, legs: [s] }))
  ];
  const top = cands.slice(0, 5);
  const reals = await Promise.all(top.map((c) => within(simulateRoute(c, from, to, amountIn), CHECK_WAIT_MS)));
  let best = null;
  const verified = {};
  top.forEach((c, i) => {
    const real = reals[i];
    if (real === null) return;
    if (c.legs.length === 1 && c.legs[0].amount === amountIn) verified[c.legs[0].src] = real.routerOut;
    const shown = { ...c, out: real.got < c.out ? real.got : c.out, routerOut: real.routerOut };
    if (!best || shown.out > best.out) best = shown;
  });
  if (!best) return null;
  const chosen = { ...best, verified };
  const gasPrice = await pc.getGasPrice().catch(() => null);
  if (gasPrice !== null) {
    const units = chosen.legs.reduce((s, l) => s + (l.gas ?? LEG_GAS_FALLBACK), ROUTER_GAS);
    chosen.gasUsd = Number(units * gasPrice) / 1e18;
  }
  return chosen;
}
async function buildLeg(leg, from, to, lifiDiamond) {
  if (leg.src === "KyberSwap") {
    const r = await kyber("/route/build", {
      method: "POST",
      body: JSON.stringify({ routeSummary: leg.raw, sender: FLOWFI_ROUTER, recipient: FLOWFI_ROUTER, slippageTolerance: SLIPPAGE_BPS })
    });
    const d = await r.json();
    if (!r.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build its part of the route.");
    if (!same(String(d.data.routerAddress), KYBER_ROUTER) || BigInt(d.data.transactionValue || 0) !== 0n) throw new Error("Unexpected KyberSwap route. Nothing was sent.");
    return { target: KYBER_ROUTER, data: d.data.data, out: BigInt(d.data.amountOut ?? 0), mode: MODE_APPROVE };
  }
  if (leg.src === "De\xB9") {
    const q2 = de1Params(from, to, leg.amount, await de1Gas());
    q2.set("account", FLOWFI_ROUTER);
    const r = await fetch(`${DE1_API}/swap?${q2}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De\xB9 couldn't build its part of the route.");
    if (!same(String(d.data.to), DE1_ROUTER) || BigInt(d.data.value || 0) !== 0n) throw new Error("Unexpected De\xB9 route. Nothing was sent.");
    return { target: DE1_ROUTER, data: d.data.data, out: BigInt(d.data.outAmount ?? 0), mode: MODE_APPROVE };
  }
  if (leg.src === "Uniswap") {
    const plan = uniPlan(leg.raw?.quote?.route, from, to, leg.amount);
    if (!plan) throw new Error("Uniswap's route changed. Nothing was sent.");
    const deadline = BigInt(Math.floor(Date.now() / 1e3) + 600);
    const data = encodeFunctionData({
      abi: [{ type: "function", name: "execute", stateMutability: "payable", inputs: [{ name: "commands", type: "bytes" }, { name: "inputs", type: "bytes[]" }, { name: "deadline", type: "uint256" }], outputs: [] }],
      functionName: "execute",
      args: [plan.commands, plan.inputs, deadline]
    });
    return { target: UNI_ROUTER, data, out: leg.out, mode: MODE_TRANSFER };
  }
  const q = await askLeg("LI.FI", from, to, leg.amount);
  const tr = q?.raw;
  if (!q || !tr?.transactionRequest || !lifiDiamond) throw new Error("LI.FI couldn't build its part of the route.");
  const t = tr.transactionRequest.to.toLowerCase();
  if (t !== lifiDiamond || String(tr.estimate?.approvalAddress ?? t).toLowerCase() !== lifiDiamond || BigInt(tr.transactionRequest.value || 0) !== 0n) throw new Error("Unexpected LI.FI route. Nothing was sent.");
  return { target: lifiDiamond, data: tr.transactionRequest.data, out: q.out, mode: MODE_APPROVE };
}
async function buildFlowfiTx(q, from, to, amountIn, recipient, minOutOverride) {
  const st = await loadRouterState();
  if (st.paused) throw new Error("The FlowFi route is paused right now. Please pick another route.");
  if (q.legs.some((l) => !st.ready.includes(l.src))) throw new Error("The FlowFi route changed. Nothing was sent. Review the routes again.");
  if (q.legs.reduce((s, l) => s + l.amount, 0n) !== amountIn) throw new Error("The FlowFi route changed. Nothing was sent. Review the routes again.");
  const built = await Promise.all(q.legs.map((l) => buildLeg(l, from, to, st.lifiDiamond)));
  const minOut = minOutOverride ?? (q.routerOut ?? q.out) * BigInt(1e4 - SLIPPAGE_BPS) / 10000n;
  if (minOutOverride === void 0 && built.reduce((s, b) => s + b.out, 0n) < minOut) throw new Error("The FlowFi route's price changed. Nothing was sent. Review the routes again.");
  const deadline = BigInt(Math.floor(Date.now() / 1e3) + 600);
  const data = encodeFunctionData({
    abi: ROUTER_ABI,
    functionName: "swap",
    args: [
      from.address,
      to.address,
      amountIn,
      minOut,
      q.legs.map((l, i) => ({ target: built[i].target, spender: built[i].target, amountIn: l.amount, data: built[i].data, mode: built[i].mode })),
      recipient,
      deadline
    ]
  });
  return { to: FLOWFI_ROUTER, data, minOut };
}
export {
  FLOWFI_ROUTER,
  SIMULATOR_CODE,
  SIM_ABI,
  buildFlowfiTx,
  flowfiRouteQuote,
  isResting,
  noAnswer,
  restSource,
  setFlowfiEnv,
  uniPlan
};
