// /v1/swap: builds a ready-to-sign swap transaction on Arc for the agent's own wallet.
// FlowFi never holds funds or keys: the agent signs and sends the transaction itself.
// Same safety rules as FlowFi's in-app Swap:
//  - the transaction must go to the known router of the chosen source (FlowFi route, KyberSwap or LI.FI), or nothing is returned
//  - output goes to the agent's own address (taker), never anywhere else
//  - the built route must still meet the quoted price within 0.5% slippage, and the transaction itself must enforce that
//    minimum onchain (read back from its calldata, see calldata.mjs)
//  - the exact transaction (with the approval, if still needed) is dry-run onchain first; one that can't be dry-run is never returned
//  - approvals are for the exact amount only, never unlimited
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult, erc20Abi, getAddress, isAddress, formatUnits } from "viem";
import { setFlowfiEnv, flowfiRouteQuote, buildFlowfiTx, FLOWFI_ROUTER, SIMULATOR_CODE, SIM_ABI } from "./flowfiRoute.mjs";
import { kyberMinOut, lifiMinOut } from "./calldata.mjs";

const ARC = { id: 5042, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: [process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io"] } } };
const pc = createPublicClient({ chain: ARC, transport: http(ARC.rpcUrls.default.http[0], { timeout: 10000 }) });

const SLIPPAGE_BPS = 50n; // 0.5%
const USDC = "0x3600000000000000000000000000000000000000";
const GAS_RESERVE_UNITS = 700000n; // room for approve + swap; on Arc gas is paid in USDC
const KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
// KyberSwap MetaAggregationRouterV2 on Arc (docs.kyberswap.com, same as FlowFi's app).
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
// LiFiDiamond on Arc (lifinance/contracts deployments/arc.json, same as FlowFi's app).
const LIFI_DIAMOND = "0xa4072583658fae592a3506a42431cb6316a8d40b";
const timeout = (ms) => AbortSignal.timeout(ms);
const minOf = (x) => (x * (10000n - SLIPPAGE_BPS)) / 10000n;
const UNI_API = "https://trade-api.gateway.uniswap.org/v1";

// FlowFi route (FlowFi's own split router on Arc), same code as the app: flowfiRoute.mjs is generated from
// src/components/flowfiRouteCore.ts. Here it reaches Uniswap and LI.FI directly with this server's own API keys.
const asJson = async (r) => ({ ok: r.ok, json: await r.json().catch(() => null) });
setFlowfiEnv({
  client: pc,
  uniswapQuote: async (body) => {
    if (!process.env.UNISWAP_API_KEY) return { ok: false, json: null };
    return fetch(`${UNI_API}/quote`, { method: "POST", signal: timeout(10000), body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "x-api-key": process.env.UNISWAP_API_KEY, "x-universal-router-version": "2.1.2" } }).then(asJson);
  },
  lifiQuote: (params) => fetch(`https://li.quest/v1/quote?${params}`, { signal: timeout(10000),
    headers: process.env.LIFI_API_KEY ? { "x-lifi-api-key": process.env.LIFI_API_KEY } : {} }).then(asJson),
  lifiDiamond: async () => LIFI_DIAMOND,
});

// For /v1/quote: the FlowFi route's real output and what each single source really paid when run onchain
// ({ out, verified } or null). The verified amounts cap the other sources' own quotes, so no source is listed
// above what it really delivers.
export async function flowfiQuoteOut(from, to, amt) {
  const q = await flowfiRouteQuote(from, to, amt).catch(() => null);
  return q ? { out: q.out, verified: q.verified ?? {} } : null;
}

async function flowfiBuild(from, to, amt, taker) {
  const q = await flowfiRouteQuote(from, to, amt);
  if (!q) return null;
  const tx = await buildFlowfiTx(q, from, to, amt, taker);
  return { source: "FlowFi", out: q.out, minOut: tx.minOut, to: FLOWFI_ROUTER, data: tx.data, spender: FLOWFI_ROUTER, readsOutput: true };
}

export function parseTaker(url) {
  const t = url.searchParams.get("taker") || "";
  if (!isAddress(t) || /^0x0{40}$/i.test(t)) return { error: "taker must be the agent's wallet address on Arc (0x...)" };
  return { taker: getAddress(t) };
}

// Checks that need no payment: the agent must hold the amount it wants to swap.
// When swapping USDC, gas (and the API fee, if paid from the same wallet) comes out of the same balance.
export async function precheck(from, amt, taker, feeDue = 0n) {
  try {
    const bal = await pc.readContract({ address: from.address, abi: erc20Abi, functionName: "balanceOf", args: [taker] });
    if (bal < amt) return `taker holds ${formatUnits(bal, from.decimals)}, less than the amount to swap`;
    if (from.address.toLowerCase() === USDC) {
      const gas = ((await pc.getGasPrice()) * GAS_RESERVE_UNITS) / 10n ** 12n + 1n; // 18 -> 6 decimals
      const need = amt + feeDue + gas;
      if (bal < need) return `taker holds ${formatUnits(bal, 6)} USDC but needs ${formatUnits(need, 6)} (amount, gas${feeDue ? " and the API fee" : ""})`;
    }
    return null;
  } catch { return "could not read the taker's balance on Arc, try again"; }
}

async function kyberBuild(from, to, amt, taker) {
  const r = await fetch(`${KYBER_API}/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amt}&gasInclude=true&excludeRFQSources=true`,
    { headers: { "x-client-id": "flowfi" }, signal: timeout(8000) });
  const d = await r.json();
  const rs = d?.data?.routeSummary;
  if (!r.ok || !rs?.amountOut || String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) return null;
  const quoted = BigInt(rs.amountOut);
  const b = await fetch(`${KYBER_API}/route/build`, {
    method: "POST", signal: timeout(8000), headers: { "Content-Type": "application/json", "x-client-id": "flowfi" },
    body: JSON.stringify({ routeSummary: rs, sender: taker, recipient: taker, slippageTolerance: Number(SLIPPAGE_BPS) }),
  });
  const bd = await b.json();
  const to_ = String(bd?.data?.routerAddress || "").toLowerCase();
  if (!b.ok || !bd?.data?.data || to_ !== KYBER_ROUTER) return null;
  if (BigInt(bd.data.transactionValue || 0) !== 0n) return null;
  const builtOut = BigInt(bd.data.amountOut ?? 0);
  if (builtOut < minOf(quoted)) return null;
  const minOut = kyberMinOut(bd.data.data, from, to, amt, taker);
  if (minOut === null || minOut < minOf(builtOut)) return null;
  return { source: "KyberSwap", out: builtOut, minOut, to: KYBER_ROUTER, data: bd.data.data, spender: KYBER_ROUTER, readsOutput: true };
}

async function lifiBuild(from, to, amt, taker) {
  const q = new URLSearchParams({ fromChain: "5042", toChain: "5042", fromToken: from.address, toToken: to.address,
    fromAmount: amt.toString(), fromAddress: taker, toAddress: taker, integrator: "flowfi", slippage: String(Number(SLIPPAGE_BPS) / 10000) });
  const headers = process.env.LIFI_API_KEY ? { "x-lifi-api-key": process.env.LIFI_API_KEY } : {};
  const r = await fetch(`https://li.quest/v1/quote?${q}`, { headers, signal: timeout(10000) });
  const d = await r.json();
  const tr = d?.transactionRequest;
  if (!r.ok || !tr?.data || !d?.estimate?.toAmount) return null;
  const to_ = String(tr.to || "").toLowerCase();
  const spender = String(d.estimate.approvalAddress ?? tr.to).toLowerCase();
  if (to_ !== LIFI_DIAMOND || spender !== LIFI_DIAMOND) return null;
  if (BigInt(tr.value || 0) !== 0n) return null;
  if (String(d.action?.toAddress || "").toLowerCase() !== taker.toLowerCase()) return null;
  const out = BigInt(d.estimate.toAmount);
  const minOut = lifiMinOut(tr.data, from, to, amt, taker);
  if (minOut === null || minOut < minOf(out)) return null;
  return { source: "LI.FI", out, minOut, to: LIFI_DIAMOND, data: tr.data, spender: LIFI_DIAMOND, readsOutput: false };
}

// Dry-run the exact transaction from the taker's own wallet, on live state, before it is returned.
// Arc's RPC has no eth_simulateV1, so this uses a plain eth_call with a state override: the RouteSimulator code
// (contracts/tools/RouteSimulator.sol) is placed at the taker's address for this call only. Running as the taker,
// with the taker's real balances, it approves exactly `amt` to the source's router (as the agent's approval tx
// will), sends the exact swap calldata, and reports what really moved. Nothing is signed or sent.
// Returns { status: "pass", received } when the taker receives at least minOut and spends no more than amt,
// { status: "fail" } when it doesn't, { status: "unavailable" } when it couldn't be simulated.
// The simulator approves and calls the same contract, so it only stands in for sources whose spender is the
// transaction target (true for the FlowFi route, KyberSwap and LI.FI); any other source is never returned.
async function simulate(b, from, to, amt, taker) {
  if (b.spender.toLowerCase() !== b.to.toLowerCase()) return { status: "unavailable" };
  try {
    const r = await pc.call({
      to: taker, gas: 15000000n,
      stateOverride: [{ address: taker, code: SIMULATOR_CODE }],
      data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [b.spender, from.address, to.address, amt, b.data] }),
    });
    if (!r.data) return { status: "unavailable" };
    const [ok, , inBefore, inAfter, outBefore, outAfter] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
    if (!ok) return { status: "fail" };
    const received = outAfter - outBefore;
    const spent = inBefore - inAfter;
    return received >= b.minOut && spent <= amt ? { status: "pass", received } : { status: "fail" };
  } catch { return { status: "unavailable" }; } // RPC error: treated as not verified
}

// Returns { ok, result } or { ok: false, status, error }. Nothing here is paid for until the caller settles.
export async function buildSwap({ f, t, a, amt }, taker, TOKENS, SYMBOL) {
  const from = TOKENS[f], to = TOKENS[t];
  // Most output first; on a tie the FlowFi route goes first (same amount for the agent).
  const builds = (await Promise.all([
    flowfiBuild(from, to, amt, taker).catch(() => null),
    kyberBuild(from, to, amt, taker).catch(() => null),
    lifiBuild(from, to, amt, taker).catch(() => null),
  ])).filter(Boolean).sort((x, y) => (y.out > x.out ? 1 : y.out < x.out ? -1 : x.source === "FlowFi" ? -1 : y.source === "FlowFi" ? 1 : 0));
  if (!builds.length) return { ok: false, status: 404, error: "No verified route found for this pair and amount." };

  // Every built route is dry-run from the taker's wallet in parallel; the one that really delivers the most wins, and
  // that real amount is what is returned as expectedOut (a source's own quote can be a little above what it pays).
  const runs = await Promise.all(builds.map((b) => simulate(b, from, to, amt, taker)));
  const passed = builds.map((b, i) => ({ b, received: runs[i].status === "pass" ? runs[i].received : null }))
    .filter((x) => x.received !== null)
    .sort((x, y) => (y.received > x.received ? 1 : y.received < x.received ? -1 : x.b.source === "FlowFi" ? -1 : y.b.source === "FlowFi" ? 1 : 0));
  if (passed.length) {
    const { b, received } = passed[0];
    let allowance = 0n;
    try { allowance = await pc.readContract({ address: from.address, abi: erc20Abi, functionName: "allowance", args: [taker, b.spender] }); } catch { /* treat as not approved */ }
    const approval = allowance >= amt ? null : {
      token: from.address, spender: getAddress(b.spender), amount: amt.toString(),
      tx: { to: from.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [b.spender, amt] }), value: "0", chainId: 5042 },
    };
    return { ok: true, result: {
      chain: "Arc mainnet", chainId: 5042, from: SYMBOL[f], to: SYMBOL[t], amountIn: a, taker,
      source: b.source, expectedOut: formatUnits(received, to.decimals), minOut: formatUnits(b.minOut, to.decimals), slippageBps: Number(SLIPPAGE_BPS),
      approval, // null if already approved; otherwise send this first (exact amount, never unlimited)
      tx: { to: getAddress(b.to), data: b.data, value: "0", chainId: 5042 },
      simulated: true, // the dry run from the taker's wallet passed with at least minOut
      validForSeconds: 30, timestamp: new Date().toISOString(),
      note: "Sign and send with the taker wallet. Output goes only to the taker. The router reverts if output is below minOut.",
    } };
  }
  return { ok: false, status: 409, error: "No route passed the onchain dry run. Try again." };
}
