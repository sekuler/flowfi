import { createPublicClient, createWalletClient, custom, http, erc20Abi, formatUnits, parseUnits, type EIP1193Provider, type PublicClient } from "viem";
import { arcMainnet, ARC_MAINNET_CHAIN_ID, ARC_MAINNET_CHAIN_ID_HEX } from "../chains";
import { receiptOrUnknown } from "./UnconfirmedTx";
import { buildFlowfiTx, FLOWFI_ROUTER, isResting, noAnswer, restSource, type FlowfiRouteQuote } from "./flowfiRouteCore";
import { kyberFetch } from "./kyberApi";
import { de1MinOut, kyberMinOut, lifiMinOut, measureSwap, uniswapMinOut } from "./swapSafety";

// Best price swap: asking each source for a quote, and turning the chosen quote into one transaction from the user's
// own wallet. The screen (BestPriceSwap.tsx) only shows what happens here, so the whole way from quote to approval to
// sending is covered by tests (bestPriceExec.test.ts). Rules, in this order:
//  - the transaction must go to the known router of the chosen source, and carry no native value (Uniswap may carry
//    exactly the USDC being sold)
//  - what the calldata guarantees is read back: output to the user's own address, at a minimum close to the shown price
//  - the transaction is run on live state and the user's real balance change must reach the shown price minus 0.5%
//  - only then is the user asked to approve, for the exact amount, and to send

export type SwapTok = { symbol: string; address: `0x${string}`; decimals: number };

// KyberSwap MetaAggregationRouterV2 on Arc, from docs.kyberswap.com (Contracts & Addresses).
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
// De¹ Exchange router on Arc (returned by its own /quote as "exchange"), from docs.de1.exchange.
const DE1_ROUTER = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64";
const DE1_API = "https://open-api.de1.exchange/v4/arc";
// Uniswap Trading API, reached through FlowFi's server (/api/uniswap -> api/lifi-proxy.js), which adds the API key.
// Universal Router 2.1.2 and Permit2 on Arc: from Uniswap's supported-chains docs, both verified contracts on explorer.arc.io.
const UNI_ROUTER = "0x8702463e73f74d0b6765abceb314ef07acb92650";
const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
export const SLIPPAGE_BPS = 50; // 0.5%
export const QUOTE_ADDRESS = "0x000000000000000000000000000000000000dEaD"; // quotes before a wallet is connected

// LI.FI's router on Arc: LI.FI's public deployment list (lifinance/contracts, deployments/arc.json). Written here, not
// read from LI.FI's API, so an answer from that API can't choose where the user's tokens go.
const LIFI_DIAMOND = "0xa4072583658fae592a3506a42431cb6316a8d40b";

export type Source = "FlowFi" | "KyberSwap" | "De¹" | "Uniswap" | "LI.FI";
export interface Quote { source: Source; out: bigint; raw: unknown }

let pc: PublicClient | null = null;
const client = () => (pc ??= createPublicClient({ chain: arcMainnet, transport: http() }) as PublicClient);
export function setExecClient(c: PublicClient) { pc = c; } // tests

// ---------- quotes ----------

const DE1_WAIT_MS = 4000; // asked straight from the visitor's browser, where an antivirus program may hold it back

export async function kyberQuote(from: SwapTok, to: SwapTok, amountIn: bigint): Promise<Quote | null> {
  try {
    const r = await kyberFetch(`/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amountIn}&gasInclude=true&excludeRFQSources=true`);
    const d = await r.json();
    const rs = d?.data?.routeSummary;
    if (!r.ok || !rs?.amountOut) return null;
    if (String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) return null;
    return { source: "KyberSwap", out: BigInt(rs.amountOut), raw: rs };
  } catch { return null; }
}

function de1Params(from: SwapTok, to: SwapTok, amountIn: bigint, gasPrice: bigint) {
  return new URLSearchParams({
    inTokenAddress: from.address, outTokenAddress: to.address,
    amountDecimals: amountIn.toString(), gasPriceDecimals: gasPrice.toString(),
    slippage: String(SLIPPAGE_BPS / 100), // in percent; checkCalldata() reads the minimum De¹ really wrote into the transaction
  });
}

// Gas price only tunes De¹'s route estimate; if the RPC call fails, fall back so De¹ is still asked.
const de1Gas = () => client().getGasPrice().catch(() => 160000000000n);

export async function de1Quote(from: SwapTok, to: SwapTok, amountIn: bigint): Promise<Quote | null> {
  if (isResting("De¹")) return null;
  try {
    const gp = await de1Gas();
    const r = await fetch(`${DE1_API}/quote?${de1Params(from, to, amountIn, gp)}`, { signal: AbortSignal.timeout(DE1_WAIT_MS) });
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.outAmount) return null;
    if (String(d.data.exchange).toLowerCase() !== DE1_ROUTER) return null;
    return { source: "De¹", out: BigInt(d.data.outAmount), raw: d.data };
  } catch (e) {
    // Not asked again right away, here or by the FlowFi route, which would wait for it a second time.
    if (noAnswer(e) || (e as { name?: string })?.name === "TimeoutError") restSource("De¹");
    return null;
  }
}

export async function lifiQuote(from: SwapTok, to: SwapTok, amountIn: bigint, fromAddress: string, toAddress?: string, signal?: AbortSignal): Promise<Quote | null> {
  try {
    const q = new URLSearchParams({
      fromChain: String(ARC_MAINNET_CHAIN_ID), toChain: String(ARC_MAINNET_CHAIN_ID),
      fromToken: from.address, toToken: to.address, fromAmount: amountIn.toString(),
      fromAddress, integrator: "flowfi", slippage: String(SLIPPAGE_BPS / 10000),
    });
    if (toAddress) q.set("toAddress", toAddress);
    // Through FlowFi's server, which adds the LI.FI API key.
    const r = await fetch(`/api/lifi-proxy/quote?${q}`, { headers: { "x-lifi-integrator": "flowfi" }, signal });
    const d = await r.json();
    if (!r.ok || !d?.estimate?.toAmount || !d?.transactionRequest) return null;
    return { source: "LI.FI", out: BigInt(d.estimate.toAmount), raw: d };
  } catch { return null; }
}

// Classic (onchain pool) routes only: the V2/V3/V4 protocol list keeps UniswapX orders out, so the result is
// a normal transaction to the Universal Router that can be dry-run like the other sources.
export async function uniQuote(from: SwapTok, to: SwapTok, amountIn: bigint, swapper: string, signal?: AbortSignal): Promise<Quote | null> {
  try {
    const r = await fetch("/api/uniswap/quote", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({
        type: "EXACT_INPUT", amount: amountIn.toString(),
        tokenIn: from.address, tokenOut: to.address,
        tokenInChainId: String(ARC_MAINNET_CHAIN_ID), tokenOutChainId: String(ARC_MAINNET_CHAIN_ID),
        swapper, slippageTolerance: SLIPPAGE_BPS / 100, routingPreference: "BEST_PRICE", protocols: ["V2", "V3", "V4"],
        permitAmount: "EXACT", // the permit it asks for covers this swap only; the default is unlimited for 30 days
      }),
    });
    const d = await r.json();
    if (!r.ok || d?.routing !== "CLASSIC" || !d?.quote?.output?.amount) return null;
    return { source: "Uniswap", out: BigInt(d.quote.output.amount), raw: d };
  } catch { return null; }
}

// What this amount would bring without price impact: the rate of an ordinary swap of about $10. Not smaller: for thin
// tokens the price of a few cents can be 10% off either way (measured Dec 2026). usdPrice is only needed for tokens
// without a fixed size here. null when it can't be told; the amount itself is its own yardstick up to that size.
// `kept` (the screen's own list) holds each pair's rate for 45 seconds, so changing the amount doesn't ask for it again.
export type KeptRates = Map<string, { at: number; out: bigint }>;
const RATE_MS = 45_000;
const ORDINARY: Record<string, bigint> = { USDC: 10_000000n, EURC: 10_000000n, USYC: 10_000000n, cirBTC: 20_000n };
export async function fairOut(from: SwapTok, to: SwapTok, amountIn: bigint, usdPrice?: number, kept?: KeptRates): Promise<{ out: bigint } | "small" | null> {
  const size = ORDINARY[from.symbol] ?? (usdPrice && usdPrice > 0 && Number.isFinite(usdPrice) ? parseUnits((10 / usdPrice).toFixed(from.decimals), from.decimals) : 0n);
  if (size <= 0n) return null;
  if (amountIn <= size) return "small";
  const key = `${from.address}>${to.address}:${size}`, k = kept?.get(key);
  if (k && Date.now() - k.at < RATE_MS) return { out: (k.out * amountIn) / size };
  // One source being down must not silence the loss warning, so the next one is asked.
  const q = (await kyberQuote(from, to, size)) ?? (await uniQuote(from, to, size, QUOTE_ADDRESS)) ?? (await lifiQuote(from, to, size, QUOTE_ADDRESS));
  if (!q || q.out <= 0n) return null;
  kept?.set(key, { at: Date.now(), out: q.out });
  return { out: (q.out * amountIn) / size };
}

// Highest output first; on a tie FlowFi is listed first (same amount for the user).
export const byOut = (a: Quote, b: Quote) => (b.out > a.out ? 1 : b.out < a.out ? -1 : a.source === "FlowFi" ? -1 : b.source === "FlowFi" ? 1 : 0);


// ---------- from quote to sent transaction ----------

// The price moved between the quote and now. Nothing was sent; the screen refreshes its quotes.
export class PriceChanged extends Error {}
// This source can't be trusted for this swap right now. The screen drops it and offers the next best price.
export class SourceDropped extends Error {
  source: Source;
  constructor(source: Source, message: string) { super(message); this.source = source; }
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

type Built = { to: string; data: `0x${string}`; value: bigint; spender: string };
const floorOf = (out: bigint) => (out * BigInt(10000 - SLIPPAGE_BPS)) / 10000n;
const show = (v: bigint, t: SwapTok) => Number(formatUnits(v, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: t.decimals === 8 ? 8 : 4 });
type Args = { sel: Quote; from: SwapTok; to: SwapTok; amountIn: bigint; me: `0x${string}`; provider: EIP1193Provider; onStatus: (text: string) => void };

// Uniswap's Permit2: PermitSingle.sol / PermitHash.sol. The domain has a name, but no version and no salt.
const PERMIT_TYPES = {
  EIP712Domain: [{ name: "name", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
  PermitSingle: [{ name: "details", type: "PermitDetails" }, { name: "spender", type: "address" }, { name: "sigDeadline", type: "uint256" }],
  PermitDetails: [{ name: "token", type: "address" }, { name: "amount", type: "uint160" }, { name: "expiration", type: "uint48" }, { name: "nonce", type: "uint48" }],
};
const PERMIT_DAYS = 31; // Uniswap asks for 30. With the exact amount nothing is left of it after the swap
type PermitData = { domain: Record<string, unknown>; types: Record<string, unknown>; values: Record<string, unknown> };

/** The permit to sign, or null unless it lets Uniswap's router take exactly this swap's tokens through Permit2 on Arc. */
export function uniswapPermit(p: PermitData, token: string, amountIn: bigint, now = Math.floor(Date.now() / 1000)) {
  const { domain, values } = p, same = (a: unknown, b: string) => String(a).toLowerCase() === b.toLowerCase();
  const v = values as { details?: Record<string, unknown>; spender?: unknown; sigDeadline?: unknown }, d = v.details ?? {};
  const whole = (x: unknown) => (/^\d{1,78}$/.test(String(x)) ? BigInt(String(x)) : null);
  const amount = whole(d.amount), expiration = whole(d.expiration), nonce = whole(d.nonce), sigDeadline = whole(v.sigDeadline), latest = BigInt(now + PERMIT_DAYS * 86400);
  if (Object.keys(domain).sort().join() !== "chainId,name,verifyingContract" || domain.name !== "Permit2" || Number(domain.chainId) !== ARC_MAINNET_CHAIN_ID || !same(domain.verifyingContract, PERMIT2)) return null;
  if (Object.keys(p.types).filter((k) => k !== "EIP712Domain").sort().join() !== "PermitDetails,PermitSingle") return null;
  if (!same(v.spender, UNI_ROUTER) || !same(d.token, token) || amount !== amountIn) return null;
  if (expiration === null || expiration > latest || nonce === null || nonce >= 1n << 48n || sigDeadline === null || sigDeadline > latest) return null;
  return {
    types: PERMIT_TYPES, primaryType: "PermitSingle",
    domain: { name: "Permit2", chainId: ARC_MAINNET_CHAIN_ID, verifyingContract: PERMIT2 },
    message: { details: { token, amount: amount.toString(), expiration: expiration.toString(), nonce: nonce.toString() }, spender: UNI_ROUTER, sigDeadline: sigDeadline.toString() },
  };
}

const changed = (src: Source, now: bigint, to: SwapTok) => new PriceChanged(`${src}'s price changed to ${show(now, to)} ${to.symbol}. Nothing was sent. Prices are refreshed, please check them and try again.`);

// Asks the chosen source for the final transaction and checks where it goes and that the price still holds.
async function build({ sel, from, to, amountIn, me, provider, onStatus }: Args): Promise<Built> {
  if (sel.source === "FlowFi") {
    onStatus("Preparing the FlowFi route...");
    // One transaction to FlowFi's router: it pulls the input once, runs each leg, and reverts unless the total
    // output reaches the shown amount minus 0.5%. Output goes straight to the user.
    const tx = await buildFlowfiTx(sel.raw as FlowfiRouteQuote, from, to, amountIn, me).catch((e: Error) => { throw new PriceChanged(e.message); });
    return { to: tx.to, data: tx.data, value: 0n, spender: FLOWFI_ROUTER };
  }
  if (sel.source === "KyberSwap") {
    onStatus("Preparing the KyberSwap route...");
    const r = await kyberFetch("/route/build", {
      method: "POST",
      body: JSON.stringify({ routeSummary: sel.raw, sender: me, recipient: me, slippageTolerance: SLIPPAGE_BPS }),
    }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (!r?.ok || !d?.data?.data) throw new Error("KyberSwap couldn't build this route. Please try again.");
    if (String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) throw new Error("Unexpected KyberSwap router address. Nothing was sent.");
    // The built route must still be as good as the price we showed (within slippage).
    const out = BigInt(d.data.amountOut ?? 0);
    if (out < floorOf(sel.out)) throw changed("KyberSwap", out, to);
    return { to: KYBER_ROUTER, data: d.data.data, value: BigInt(d.data.transactionValue || 0), spender: KYBER_ROUTER };
  }
  if (sel.source === "De¹") {
    onStatus("Preparing the De¹ route...");
    const q = de1Params(from, to, amountIn, await de1Gas());
    q.set("account", me);
    const r = await fetch(`${DE1_API}/swap?${q}`);
    const d = await r.json();
    if (!r.ok || d?.code !== 200 || !d?.data?.data) throw new Error("De¹ couldn't build this route. Please try again.");
    if (String(d.data.to).toLowerCase() !== DE1_ROUTER) throw new Error("Unexpected De¹ router address. Nothing was sent.");
    const out = BigInt(d.data.outAmount ?? 0);
    if (out < floorOf(sel.out)) throw changed("De¹", out, to);
    return { to: DE1_ROUTER, data: d.data.data, value: BigInt(d.data.value || 0), spender: DE1_ROUTER };
  }
  if (sel.source === "Uniswap") {
    onStatus("Getting a fresh Uniswap quote...");
    const q = await uniQuote(from, to, amountIn, me);
    const d = q?.raw as { quote?: { output?: { amount?: string } }; permitData?: { domain: Record<string, unknown>; types: Record<string, { name: string; type: string }[]>; values: Record<string, unknown> } | null; permitTransaction?: unknown } | undefined;
    if (!q || !d) throw new Error("Uniswap couldn't quote this route right now. Please try again.");
    if (q.out < floorOf(sel.out)) throw changed("Uniswap", q.out, to);
    // Uniswap spends tokens through Permit2: when the quote asks for it, the user signs a permit (a signature,
    // not a transaction) that lets the Universal Router take exactly this swap's tokens from Permit2.
    // Every field of it is checked, and what is signed is put together here, so it can only be that permit.
    const { permitData, permitTransaction: _pt, ...quoteBody } = d;
    void _pt;
    let signature: string | undefined;
    if (permitData) {
      const typed = uniswapPermit(permitData, from.address, amountIn);
      if (!typed) throw new Error("Unexpected Uniswap permit. Nothing was signed.");
      onStatus("Sign the Uniswap permit in your wallet (no gas)...");
      signature = await provider.request({
        method: "eth_signTypedData_v4",
        params: [me, JSON.stringify(typed)],
      } as never) as string;
    }
    onStatus("Preparing the Uniswap route...");
    const r = await fetch("/api/uniswap/swap", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(permitData && signature ? { ...quoteBody, signature, permitData } : quoteBody),
    });
    const s = await r.json();
    if (!r.ok || !s?.swap?.data || s.swap.data === "0x") throw new Error("Uniswap couldn't build this route. Please try again.");
    if (String(s.swap.to).toLowerCase() !== UNI_ROUTER) throw new Error("Unexpected Uniswap router address. Nothing was sent.");
    return { to: UNI_ROUTER, data: s.swap.data, value: BigInt(s.swap.value || 0), spender: PERMIT2 };
  }
  onStatus("Getting a fresh LI.FI quote...");
  const q = await lifiQuote(from, to, amountIn, me);
  const d = q?.raw as { transactionRequest?: { to: string; data: `0x${string}`; value?: string }; estimate?: { approvalAddress?: string; toAmount?: string; toAmountMin?: string } } | undefined;
  if (!d?.transactionRequest) throw new Error("LI.FI couldn't quote this route right now. Please try again.");
  const tx = d.transactionRequest;
  if (tx.to.toLowerCase() !== LIFI_DIAMOND || String(d.estimate?.approvalAddress ?? tx.to).toLowerCase() !== LIFI_DIAMOND) throw new Error("Unexpected LI.FI router address. Nothing was sent.");
  // The fresh quote's guaranteed minimum must still meet the minimum we showed.
  if (BigInt(d.estimate?.toAmountMin ?? 0) < floorOf(sel.out)) throw changed("LI.FI", BigInt(d.estimate?.toAmount ?? 0), to);
  return { to: LIFI_DIAMOND, data: tx.data, value: BigInt(tx.value || 0), spender: LIFI_DIAMOND };
}

// What the transaction itself guarantees the user. The price may have moved 0.5% since it was shown, and the
// transaction allows another 0.5%; anything clearly below that isn't the swap that was shown. FlowFi's own transaction
// is built here, not by an outside API.
function checkCalldata(tx: Built, { sel, from, to, amountIn, me }: Args) {
  const drop = () => new SourceDropped(sel.source, `${sel.source}'s transaction isn't the swap you asked for, so we switched to the next best price. Nothing was sent. Check the new price and press Swap again.`);
  if (tx.value !== 0n && sel.source !== "Uniswap") throw drop(); // Uniswap's value is checked with its calldata
  if (sel.source === "FlowFi") return;
  const min = sel.source === "KyberSwap" ? kyberMinOut(tx.data, from, to, amountIn, me)
    : sel.source === "LI.FI" ? lifiMinOut(tx.data, from, to, amountIn, me)
    : sel.source === "De¹" ? de1MinOut(tx.data, from, to, amountIn, me)
    : uniswapMinOut(tx.data, tx.value, from, to, amountIn, me);
  if (min === null || (min + 1n) * 1000n < sel.out * 989n) throw drop();
}

// Runs the exact transaction on live state. The amount that really reaches the user decides, not the one a source reports.
async function checkOutput(tx: Built, { sel, from, to, amountIn, me, onStatus }: Args) {
  onStatus("Checking the real output onchain...");
  const switched = "so we switched to the next best price. Nothing was sent. Check the new price and press Swap again.";
  if (sel.source === "Uniswap") {
    // Pulled through Permit2 or paid as native USDC, which the measuring run can't do. Its calldata was read above, and
    // the router reverts below that minimum, so a plain dry run that succeeds proves it.
    const ok = await client().call({ account: me, to: tx.to as `0x${string}`, data: tx.data, value: tx.value }).then(() => true, () => false);
    if (!ok) throw new SourceDropped("Uniswap", `Uniswap's route couldn't be verified onchain, ${switched}`);
    return;
  }
  const real = await measureSwap(client(), me, tx.to, from, to, amountIn, tx.data);
  if (!real || real.spent > amountIn) throw new SourceDropped(sel.source, `${sel.source}'s route couldn't be verified onchain, ${switched}`);
  if (real.got < floorOf(sel.out)) throw new SourceDropped(sel.source, `${sel.source} would really give ${show(real.got > 0n ? real.got : 0n, to)} ${to.symbol}, less than shown, ${switched}`);
}

// The whole swap. Resolves with the transaction hash once it is confirmed. Throws TxOutcomeUnknown if it was sent but
// its result can't be read yet: the screen must then not offer to send it again.
export async function runBestPriceSwap(args: Args & { onSent?: (hash: `0x${string}`) => void }): Promise<`0x${string}`> {
  const { sel, from, amountIn, me, provider, onStatus } = args;
  await switchToArc(provider);
  const wc = createWalletClient({ account: me, chain: arcMainnet, transport: custom(provider) });
  // A request that got no answer is a TypeError in every browser ("Failed to fetch"). Nothing has been signed or sent here.
  const tx = await build(args).catch((e) => { throw e instanceof TypeError ? new Error(`${sel.source} didn't answer just now. Nothing was sent. Please try again.`) : e; });
  checkCalldata(tx, args);
  // Measured before the user is asked for anything. Uniswap's dry run needs the approval first.
  if (sel.source !== "Uniswap") await checkOutput(tx, args);

  // Approve exactly the amount being swapped, only if needed. Native USDC needs none.
  const approve = tx.value === 0n && (await client().readContract({ address: from.address, abi: erc20Abi, functionName: "allowance", args: [me, tx.spender as `0x${string}`] })) < amountIn;
  if (approve) {
    onStatus(`Approve ${from.symbol} in your wallet...`);
    const a = await wc.writeContract({ address: from.address, abi: erc20Abi, functionName: "approve", args: [tx.spender as `0x${string}`, amountIn] });
    if ((await client().waitForTransactionReceipt({ hash: a })).status === "reverted") throw new Error("The approval reverted. Nothing was swapped.");
  }
  if (approve || sel.source === "Uniswap") await checkOutput(tx, args); // time has passed since the first check

  onStatus(`Confirm the swap in your wallet (via ${sel.source})...`);
  const hash = await wc.sendTransaction({ to: tx.to as `0x${string}`, data: tx.data, value: tx.value });
  args.onSent?.(hash);
  if ((await receiptOrUnknown(client(), hash)).status === "reverted") throw new Error("The swap reverted (price moved more than 0.5%). Nothing was swapped.");
  return hash;
}
