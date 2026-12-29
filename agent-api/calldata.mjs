// Reads the swap transaction a source built and returns the minimum output that transaction itself enforces onchain,
// or null if it isn't exactly the swap that was asked for. The dry run shows what a transaction pays right now;
// this shows what it is still guaranteed to pay when it lands later. Anything that can't be read is never returned.
// The contracts a route goes through inside the router (callTarget, callTo, approveTo) aren't compared with a list: they
// change with every route, and the routers themselves hold the line. KyberSwap measures what the receiver got and reverts
// below minReturnAmount ("Return amount is not enough"); LI.FI's diamond only calls contracts it has approved
// (ContractCallNotAllowed) and has a minimum too. Both tried on Arc with such a target that keeps the input (Dec 29, 2026).
import { decodeFunctionData, parseAbi } from "viem";

// KyberSwap MetaAggregationRouterV2
export const KYBER_ABI = parseAbi([
  "struct Desc { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct Exec { address callTarget; address approveTarget; bytes targetData; Desc desc; bytes clientData; }",
  "function swap(Exec execution) payable returns (uint256, uint256)",
  "function swapSimpleMode(address caller, Desc desc, bytes executorData, bytes clientData) returns (uint256, uint256)",
]);
const PARTIAL_FILL = 1n; // with this flag the router lowers the minimum in proportion to what it spends
// LiFiDiamond GenericSwapFacetV3, ERC-20 to ERC-20
export const LIFI_ABI = parseAbi([
  "struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }",
  "function swapTokensSingleV3ERC20ToERC20(bytes32 id, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData swapData)",
  "function swapTokensMultipleV3ERC20ToERC20(bytes32 id, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData[] swapData)",
]);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export function kyberMinOut(data, from, to, amt, taker) {
  try {
    const { functionName, args } = decodeFunctionData({ abi: KYBER_ABI, data });
    const d = functionName === "swap" ? args[0].desc : args[1];
    if (!same(d.srcToken, from.address) || !same(d.dstToken, to.address) || !same(d.dstReceiver, taker)) return null;
    if (d.amount !== amt || (d.flags & PARTIAL_FILL) !== 0n || d.permit !== "0x") return null;
    return d.minReturnAmount;
  } catch { return null; }
}

export function lifiMinOut(data, from, to, amt, taker) {
  try {
    const { args } = decodeFunctionData({ abi: LIFI_ABI, data });
    const [, , , receiver, minOut, s] = args;
    const steps = Array.isArray(s) ? s : [s];
    if (!steps.length || !same(receiver, taker)) return null;
    if (!same(steps[0].sendingAssetId, from.address) || steps[0].fromAmount !== amt || !same(steps.at(-1).receivingAssetId, to.address)) return null;
    return minOut;
  } catch { return null; }
}
