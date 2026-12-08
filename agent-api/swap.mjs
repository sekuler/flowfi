// /v1/swap: builds a ready-to-sign swap transaction on Arc for the agent's own wallet.
// FlowFi never holds funds or keys: the agent signs and sends the transaction itself.
// Same safety rules as FlowFi's in-app Swap:
//  - the transaction must go to the known router of the chosen source (KyberSwap or LI.FI), or nothing is returned
//  - output goes to the agent's own address (taker), never anywhere else
//  - the built route must still meet the quoted price within 0.5% slippage
//  - the exact transaction (with the approval, if still needed) is dry-run onchain first, when the RPC supports it
//  - approvals are for the exact amount only, never unlimited
import { createPublicClient, http, encodeFunctionData, erc20Abi, getAddress, isAddress, formatUnits } from "viem";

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
  return { source: "KyberSwap", out: builtOut, minOut: minOf(builtOut), to: KYBER_ROUTER, data: bd.data.data, spender: KYBER_ROUTER, readsOutput: true };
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
  const minOut = BigInt(d.estimate.toAmountMin ?? 0);
  if (minOut < minOf(out)) return null;
  return { source: "LI.FI", out, minOut, to: LIFI_DIAMOND, data: tr.data, spender: LIFI_DIAMOND, readsOutput: false };
}

// Dry-run the exact transaction from the taker (adding the approval first if it isn't there yet).
// "pass": the taker receives at least minOut and spends no more than amt. "fail": it doesn't.
// "unavailable": this couldn't be simulated.
async function simulate(b, from, to, amt, taker, approved) {
  const balanceOf = (token) => ({ from: taker, to: token.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [taker] }) });
  const approve = approved ? [] : [{ from: taker, to: from.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [b.spender, amt] }) }];
  const calls = [balanceOf(to), balanceOf(from), ...approve, { from: taker, to: b.to, data: b.data, value: "0x0" }, balanceOf(to), balanceOf(from)];
  try {
    const res = await pc.request({ method: "eth_simulateV1", params: [{ blockStateCalls: [{ calls }] }, "latest"] });
    const c = res?.[0]?.calls;
    if (c && c.length === calls.length) {
      if (!c.every((x) => x.status === "0x1")) return "fail";
      const n = c.length;
      const received = BigInt(c[n - 2].returnData) - BigInt(c[0].returnData);
      const spent = BigInt(c[1].returnData) - BigInt(c[n - 1].returnData);
      return received >= b.minOut && spent <= amt ? "pass" : "fail";
    }
  } catch { /* RPC may not support eth_simulateV1 */ }
  if (!approved) return "unavailable"; // without the approval a plain eth_call would always revert
  try {
    const sim = await pc.call({ account: taker, to: b.to, data: b.data, value: 0n });
    if (!b.readsOutput) return "pass"; // no revert = the router's own minimum-output check passed
    return !!sim.data && sim.data.length >= 66 && BigInt(sim.data.slice(0, 66)) >= b.minOut ? "pass" : "fail";
  } catch { return "fail"; }
}

// Returns { ok, result } or { ok: false, status, error }. Nothing here is paid for until the caller settles.
export async function buildSwap({ f, t, a, amt }, taker, TOKENS, SYMBOL) {
  const from = TOKENS[f], to = TOKENS[t];
  const builds = (await Promise.all([
    kyberBuild(from, to, amt, taker).catch(() => null),
    lifiBuild(from, to, amt, taker).catch(() => null),
  ])).filter(Boolean).sort((x, y) => (y.out > x.out ? 1 : y.out < x.out ? -1 : 0));
  if (!builds.length) return { ok: false, status: 404, error: "No verified route found for this pair and amount." };

  for (const b of builds) {
    let allowance = 0n;
    try { allowance = await pc.readContract({ address: from.address, abi: erc20Abi, functionName: "allowance", args: [taker, b.spender] }); } catch { /* treat as not approved */ }
    const approved = allowance >= amt;
    const dryRun = await simulate(b, from, to, amt, taker, approved);
    if (dryRun === "fail") continue; // would fail or give less: try the next source
    const approval = approved ? null : {
      token: from.address, spender: getAddress(b.spender), amount: amt.toString(),
      tx: { to: from.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [b.spender, amt] }), value: "0", chainId: 5042 },
    };
    return { ok: true, result: {
      chain: "Arc mainnet", chainId: 5042, from: SYMBOL[f], to: SYMBOL[t], amountIn: a, taker,
      source: b.source, expectedOut: formatUnits(b.out, to.decimals), minOut: formatUnits(b.minOut, to.decimals), slippageBps: Number(SLIPPAGE_BPS),
      approval, // null if already approved; otherwise send this first (exact amount, never unlimited)
      tx: { to: getAddress(b.to), data: b.data, value: "0", chainId: 5042 },
      simulated: dryRun === "pass", // true: dry-run onchain passed with at least minOut
      validForSeconds: 30, timestamp: new Date().toISOString(),
      note: "Sign and send with the taker wallet. Output goes only to the taker. The router reverts if output is below minOut.",
    } };
  }
  return { ok: false, status: 409, error: "Routes failed the onchain dry run. Try again." };
}
