import { createPublicClient, createWalletClient, custom, http, erc20Abi, parseEventLogs, type EIP1193Provider } from "viem";
import { arcMainnet, ARC_MAINNET_CHAIN_ID_HEX } from "../chains";
import { loadLifiDiamond } from "./txUtils";
import { kyberFetch } from "./kyberApi";
import { setFlowfiEnv, buildFlowfiTx, FLOWFI_ROUTER, type FlowfiRouteQuote, type FTok } from "./flowfiRouteCore";

// FlowFi route in the app (Best price and the FlowFi Swap tab). The logic is in flowfiRouteCore.ts; this file gives it
// the app's RPC client and FlowFi's server endpoints for Uniswap and LI.FI (which add the API keys), and sends the
// swap from the user's wallet.
export { flowfiRouteQuote, buildFlowfiTx, uniPlan, FLOWFI_ROUTER, restSource, isResting, noAnswer } from "./flowfiRouteCore";
export type { FlowfiRouteQuote, FTok, LegSource, KnownQuote } from "./flowfiRouteCore";

const pc = createPublicClient({ chain: arcMainnet, transport: http() });
const asJson = async (r: Response) => ({ ok: r.ok, json: await r.json().catch(() => null) });
setFlowfiEnv({
  client: pc,
  kyber: kyberFetch,
  uniswapQuote: (body) => fetch("/api/uniswap/quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(asJson),
  lifiQuote: (params) => fetch(`/api/lifi-proxy/quote?${params}`, { headers: { "x-lifi-integrator": "flowfi" } }).then(asJson),
  lifiDiamond: loadLifiDiamond,
});
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------- send (FlowFi Swap tab) ----------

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

// Sends a FlowFi route swap from the user's own wallet: fresh leg calldata, exact approval to the router (only if
// needed), a dry run that must reach the minimum, then one transaction. Returns what the user really received.
export async function runFlowfiRoute(
  q: FlowfiRouteQuote, from: FTok, to: FTok, amountIn: bigint,
  provider: EIP1193Provider, address: string,
  onStatus: (text: string, explorer?: string, /** Set once the swap itself is sent. */ sent?: string) => void,
): Promise<{ hash: string; out: bigint }> {
  await switchToArc(provider);
  const me = address as `0x${string}`;
  const wc = createWalletClient({ account: me, chain: arcMainnet, transport: custom(provider) });

  onStatus("Preparing the FlowFi route...");
  const tx = await buildFlowfiTx(q, from, to, amountIn, me);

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
    const sim = await pc.call({ account: me, to: tx.to, data: tx.data });
    if (sim.data && sim.data.length >= 66) simOut = BigInt(sim.data.slice(0, 66));
  } catch { simOut = null; }
  if (simOut === null || simOut < tx.minOut) throw new Error("The FlowFi route couldn't be verified onchain right now. Nothing was sent. Please pick another route.");

  onStatus("Confirm the swap in your wallet...");
  const hash = await wc.sendTransaction({ to: tx.to, data: tx.data });
  onStatus("Swap sent", txLink(hash), hash);
  // Sent, but the result can't be read: that isn't a failure, and sending again could swap twice.
  const receipt = await pc.waitForTransactionReceipt({ hash }).catch(() => { throw new Error("Your swap was sent, but it isn't confirmed yet. Don't send it again. Check it with the link above."); });
  if (receipt.status === "reverted") throw new Error("The swap reverted (price moved more than 0.5%). Nothing was swapped.");

  // What really arrived: the router's transfer of the output token to the user.
  const got = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter((l) => same(l.address, to.address) && same(l.args.from, FLOWFI_ROUTER) && same(l.args.to, me))
    .reduce((s, l) => s + l.args.value, 0n);
  onStatus("Swap confirmed", txLink(hash));
  return { hash, out: got > 0n ? got : simOut };
}
