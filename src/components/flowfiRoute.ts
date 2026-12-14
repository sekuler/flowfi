import { createPublicClient, createWalletClient, custom, http, erc20Abi, encodeFunctionData, parseEventLogs, type EIP1193Provider } from "viem";
import { arcMainnet, ARC_MAINNET_CHAIN_ID, ARC_MAINNET_CHAIN_ID_HEX } from "../chains";
import { loadLifiDiamond } from "./txUtils";

// FlowFi for screens other than Best price (the FlowFi Swap tab, AnyRouteBridge.tsx).
// FlowFiSplitRouter on Arc Mainnet (contracts/mainnet/FlowFiSplitRouter.sol, verified on Arcscan): it pulls the
// input once, runs up to 4 allowlisted DEX calls, checks the total output and sends it to the user. It keeps nothing
// between transactions. A source is only used if the router has it allowlisted onchain. Same logic as BestPriceSwap.tsx.

export const FLOWFI_ROUTER = "0x053bd67670f6c85facbdff65721ecfb5a3ef50a6";
// KyberSwap MetaAggregationRouterV2 on Arc (docs.kyberswap.com, Contracts & Addresses).
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
// De¹ Exchange router on Arc (docs.de1.exchange).
const DE1_ROUTER = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
const DE1_API = "https://open-api.de1.exchange/v4/arc";
const SLIPPAGE_BPS = 50; // 0.5%
const SPLITS = [2500n, 5000n, 7500n];

const ROUTER_ABI = [
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "allowed", stateMutability: "view", inputs: [{ name: "target", type: "address" }, { name: "spender", type: "address" }], outputs: [{ name: "", type: "bool" }] },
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

const pc = createPublicClient({ chain: arcMainnet, transport: http() });

export type FTok = { address: string; decimals: number };
type LegSource = "KyberSwap" | "De¹" | "LI.FI";
type LegQuote = { src: LegSource; amount: bigint; out: bigint; raw: unknown; gas?: bigint };
// gasUsd: estimated network cost of the whole router transaction, in $ (Arc gas is paid in USDC).
export type FlowfiRouteQuote = { out: bigint; legs: LegQuote[]; gasUsd?: number };
// Gas the router itself adds on top of the legs (input pull, approvals, checks, output transfer), and a fallback per leg
// when the source gives no gas estimate. Only used for the "Network cost" shown before sending.
const ROUTER_GAS = 120000n;
const LEG_GAS_FALLBACK = 300000n;
const toBig = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : typeof v === "number" && Number.isFinite(v) ? BigInt(Math.round(v)) : undefined);

// Which leg sources the router accepts right now (read onchain, cached for the session; retried after a failure).
let routerState: Promise<{ paused: boolean; ready: LegSource[]; lifiDiamond: string | null }> | null = null;
function loadRouterState() {
  if (!routerState) {
    routerState = (async () => {
      const lifiDiamond = (await loadLifiDiamond().catch(() => null))?.toLowerCase() ?? null;
      const isAllowed = (a: string) => pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "allowed", args: [a as `0x${string}`, a as `0x${string}`] }).catch(() => false);
      const [paused, kyber, de1, lifi] = await Promise.all([
        pc.readContract({ address: FLOWFI_ROUTER, abi: ROUTER_ABI, functionName: "paused" }).catch(() => true),
        isAllowed(KYBER_ROUTER), isAllowed(DE1_ROUTER), lifiDiamond ? isAllowed(lifiDiamond) : Promise.resolve(false),
      ]);
      const ready: LegSource[] = [];
      if (kyber) ready.push("KyberSwap");
      if (de1) ready.push("De¹");
      if (lifi) ready.push("LI.FI");
      return { paused, ready, lifiDiamond };
    })().catch(() => { routerState = null; return { paused: true, ready: [] as LegSource[], lifiDiamond: null }; });
  }
  return routerState;
}

const de1Gas = () => pc.getGasPrice().catch(() => 160000000000n);
function de1Params(from: FTok, to: FTok, amount: bigint, gasPrice: bigint) {
  return new URLSearchParams({
    inTokenAddress: from.address, outTokenAddress: to.address,
    amountDecimals: amount.toString(), gasPriceDecimals: gasPrice.toString(),
    slippage: String(SLIPPAGE_BPS / 100),
  });
}

function lifiParams(from: FTok, to: FTok, amount: bigint) {
  return new URLSearchParams({
    fromChain: String(ARC_MAINNET_CHAIN_ID), toChain: String(ARC_MAINNET_CHAIN_ID),
    fromToken: from.address, toToken: to.address, fromAmount: amount.toString(),
    fromAddress: FLOWFI_ROUTER, toAddress: FLOWFI_ROUTER, integrator: "flowfi", slippage: String(SLIPPAGE_BPS / 10000),
  });
}

// A quote for one leg, sized for the router (LI.FI is asked with the router as sender and receiver).
async function legQuote(src: LegSource, from: FTok, to: FTok, amount: bigint): Promise<LegQuote | null> {
  try {
    if (src === "KyberSwap") {
      const r = await fetch(`${KYBER_API}/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amount}&gasInclude=true&excludeRFQSources=true`, { headers: { "x-client-id": "flowfi" } });
      const d = await r.json();
      const rs = d?.data?.routeSummary;
      if (!r.ok || !rs?.amountOut || String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) return null;
      return { src, amount, out: BigInt(rs.amountOut), raw: rs, gas: toBig(rs.gas) };
    }
    if (src === "De¹") {
      const r = await fetch(`${DE1_API}/quote?${de1Params(from, to, amount, await de1Gas())}`);
      const d = await r.json();
      if (!r.ok || d?.code !== 200 || !d?.data?.outAmount || String(d.data.exchange).toLowerCase() !== DE1_ROUTER) return null;
      return { src, amount, out: BigInt(d.data.outAmount), raw: d.data };
    }
    const r = await fetch(`/api/lifi-proxy/quote?${lifiParams(from, to, amount)}`, { headers: { "x-lifi-integrator": "flowfi" } });
    const d = await r.json();
    if (!r.ok || !d?.estimate?.toAmount || !d?.transactionRequest) return null;
    const costs: { estimate?: unknown }[] = Array.isArray(d.estimate.gasCosts) ? d.estimate.gasCosts : [];
    const units = costs.map((c) => toBig(c.estimate));
    return { src, amount, out: BigInt(d.estimate.toAmount), raw: d, gas: units.length && units.every((u) => u !== undefined) ? units.reduce((a, b) => a! + b!, 0n) : undefined };
  } catch { return null; }
}

// FlowFi's quote: the best router-ready source on its own, or a split between the two best ones
// (25/75, 50/50, 75/25), whichever gives the most output. Arc -> Arc only.
export async function flowfiRouteQuote(from: FTok, to: FTok, amountIn: bigint): Promise<FlowfiRouteQuote | null> {
  if (amountIn <= 0n || from.address.toLowerCase() === to.address.toLowerCase()) return null;
  const st = await loadRouterState();
  if (st.paused || st.ready.length === 0) return null;
  const singles = (await Promise.all(st.ready.map((s) => legQuote(s, from, to, amountIn))))
    .filter((q): q is LegQuote => !!q)
    .sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : 0));
  if (singles.length === 0) return null;
  const a = singles[0];
  let best: FlowfiRouteQuote = { out: a.out, legs: [a] };
  if (singles.length > 1) {
    const b = singles[1];
    const tries = await Promise.all(SPLITS.map(async (bps) => {
      const amtA = (amountIn * bps) / 10000n;
      const amtB = amountIn - amtA;
      if (amtA === 0n || amtB === 0n) return null;
      const [qa, qb] = await Promise.all([legQuote(a.src, from, to, amtA), legQuote(b.src, from, to, amtB)]);
      return qa && qb ? { out: qa.out + qb.out, legs: [qa, qb] } : null;
    }));
    for (const t of tries) if (t && t.out > best.out) best = t;
  }
  // Network cost: legs' gas (source estimate or fallback) + the router's own, at the current Arc gas price.
  const gasPrice = await pc.getGasPrice().catch(() => null);
  if (gasPrice !== null) {
    const units = best.legs.reduce((s, l) => s + (l.gas ?? LEG_GAS_FALLBACK), ROUTER_GAS);
    best.gasUsd = Number(units * gasPrice) / 1e18;
  }
  return best;
}

// Builds one leg's calldata with the router as sender and recipient, and checks it targets that source's known router.
async function buildLeg(leg: LegQuote, from: FTok, to: FTok, lifiDiamond: string | null): Promise<{ target: `0x${string}`; data: `0x${string}`; out: bigint }> {
  if (leg.src === "KyberSwap") {
    const r = await fetch(`${KYBER_API}/route/build`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-client-id": "flowfi" },
      body: JSON.stringify({ routeSummary: leg.raw, sender: FLOWFI_ROUTER, recipient: FLOWFI_ROUTER, slippageTolerance: SLIPPAGE_BPS }),
    });
    const d = await r.json();
    if (!r.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build its part of the route.");
    if (String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER || BigInt(d.data.transactionValue || 0) !== 0n) throw new Error("Unexpected KyberSwap route. Nothing was sent.");
    return { target: KYBER_ROUTER, data: d.data.data, out: BigInt(d.data.amountOut ?? 0) };
  }
  if (leg.src === "De¹") {
    const q = de1Params(from, to, leg.amount, await de1Gas());
    q.set("account", FLOWFI_ROUTER);
    const r = await fetch(`${DE1_API}/swap?${q}`);
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De¹ couldn't build its part of the route.");
    if (String(d.data.to).toLowerCase() !== DE1_ROUTER || BigInt(d.data.value || 0) !== 0n) throw new Error("Unexpected De¹ route. Nothing was sent.");
    return { target: DE1_ROUTER, data: d.data.data, out: BigInt(d.data.outAmount ?? 0) };
  }
  const q = await legQuote("LI.FI", from, to, leg.amount);
  const tr = q?.raw as { transactionRequest?: { to: string; data: `0x${string}`; value?: string }; estimate?: { approvalAddress?: string } } | undefined;
  if (!q || !tr?.transactionRequest || !lifiDiamond) throw new Error("LI.FI couldn't build its part of the route.");
  const t = tr.transactionRequest.to.toLowerCase();
  if (t !== lifiDiamond || String(tr.estimate?.approvalAddress ?? t).toLowerCase() !== lifiDiamond || BigInt(tr.transactionRequest.value || 0) !== 0n) throw new Error("Unexpected LI.FI route. Nothing was sent.");
  return { target: lifiDiamond as `0x${string}`, data: tr.transactionRequest.data, out: q.out };
}

async function switchToArc(provider: EIP1193Provider) {
  const cur = (await provider.request({ method: "eth_chainId" })) as string;
  if (cur.toLowerCase() === ARC_MAINNET_CHAIN_ID_HEX.toLowerCase()) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX }] });
  } catch (e: unknown) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX, chainName: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.arc.io"], blockExplorerUrls: ["https://arc.etherscan.io"] }] });
  }
}

const txLink = (h: string) => `https://arc.etherscan.io/tx/${h}`;

// Sends a FlowFi swap from the user's own wallet: fresh leg calldata, exact approval to the router (only if
// needed), a dry run that must reach the minimum, then one transaction. Returns what the user really received.
export async function runFlowfiRoute(
  q: FlowfiRouteQuote, from: FTok, to: FTok, amountIn: bigint,
  provider: EIP1193Provider, address: string,
  onStatus: (text: string, explorer?: string) => void,
): Promise<{ hash: string; out: bigint }> {
  await switchToArc(provider);
  const me = address as `0x${string}`;
  const wc = createWalletClient({ account: me, chain: arcMainnet, transport: custom(provider) });

  onStatus("Preparing the FlowFi route...");
  const st = await loadRouterState();
  if (st.paused) throw new Error("The FlowFi route is paused right now. Please pick another route.");
  if (q.legs.some((l) => !st.ready.includes(l.src))) throw new Error("The FlowFi route changed. Nothing was sent. Review the routes again.");
  const built = await Promise.all(q.legs.map((l) => buildLeg(l, from, to, st.lifiDiamond)));
  const minOut = (q.out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
  if (built.reduce((s, b) => s + b.out, 0n) < minOut) throw new Error("The FlowFi route's price changed. Nothing was sent. Review the routes again.");

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const data = encodeFunctionData({
    abi: ROUTER_ABI, functionName: "swap",
    args: [from.address as `0x${string}`, to.address as `0x${string}`, amountIn, minOut,
      q.legs.map((l, i) => ({ target: built[i].target, spender: built[i].target, amountIn: l.amount, data: built[i].data, mode: 0 })),
      me, deadline],
  });

  // Approve exactly the amount being swapped, only if needed.
  const allowance = await pc.readContract({ address: from.address as `0x${string}`, abi: erc20Abi, functionName: "allowance", args: [me, FLOWFI_ROUTER] });
  if (allowance < amountIn) {
    onStatus("Approve the token in your wallet...");
    const a = await wc.writeContract({ address: from.address as `0x${string}`, abi: erc20Abi, functionName: "approve", args: [FLOWFI_ROUTER, amountIn] });
    if ((await pc.waitForTransactionReceipt({ hash: a })).status === "reverted") throw new Error("The approval reverted. Nothing was swapped.");
    onStatus("Approval confirmed", txLink(a));
  }

  // Dry run of the exact transaction: the router returns the output it would send, and reverts below the minimum.
  onStatus("Checking the real output onchain...");
  let simOut: bigint | null = null;
  try {
    const sim = await pc.call({ account: me, to: FLOWFI_ROUTER, data });
    if (sim.data && sim.data.length >= 66) simOut = BigInt(sim.data.slice(0, 66));
  } catch { simOut = null; }
  if (simOut === null || simOut < minOut) throw new Error("The FlowFi route couldn't be verified onchain right now. Nothing was sent. Please pick another route.");

  onStatus("Confirm the swap in your wallet...");
  const hash = await wc.sendTransaction({ to: FLOWFI_ROUTER, data });
  onStatus("Swap sent", txLink(hash));
  const receipt = await pc.waitForTransactionReceipt({ hash });
  if (receipt.status === "reverted") throw new Error("The swap reverted (price moved more than 0.5%). Nothing was swapped.");

  // What really arrived: the router's transfer of the output token to the user.
  const got = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter((l) => l.address.toLowerCase() === to.address.toLowerCase() && l.args.to.toLowerCase() === me.toLowerCase())
    .reduce((s, l) => s + l.args.value, 0n);
  onStatus("Swap confirmed", txLink(hash));
  return { hash, out: got > 0n ? got : simOut };
}
