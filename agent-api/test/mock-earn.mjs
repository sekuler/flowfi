// Fake vaults for the /v1/earn tests. Used by mock.mjs when the config has "earn".
// c.earn: { total, free, shareNow, sharePast, noPast, asset, hub, deposit (USDC units the wallet has in), cash (USDC units in the wallet),
//           code, eats (units a deposit loses), short (units a withdrawal pays less), overspend, reverts: "deposit" | "withdraw", down: "sim" | "shares" }
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, erc20Abi, parseAbi, numberToHex } from "viem";
import { SIM_ABI } from "../flowfiRoute.mjs";
import { VAULTS, VAULT_ABI, AAVE_ABI } from "../earn.mjs";

const USDC = "0x3600000000000000000000000000000000000000", HUB = "0x17288dfc86205301064577b98B02b81017e6F79C", ONE = 10n ** 18n;
const HUB_ABI = parseAbi(["function getAssetLiquidity(uint256) view returns (uint256)", "function previewRemoveByShares(uint256,uint256) view returns (uint256)"]);
const lc = (x) => String(x).toLowerCase(), uint = (...v) => encodeAbiParameters(v.map(() => ({ type: "uint256" })), v.map(BigInt));
const revert = { error: { code: 3, message: "execution reverted" } }, HEAD = 5000000n;
const words = (abi, data) => { try { return decodeFunctionData({ abi, data }); } catch { return {}; } };

export function earnRpc(m, c, log) {
  const e = c.earn, [p] = m.params || [], vault = Object.values(VAULTS).find((v) => lc(v.address) === lc(p?.to));
  const total = BigInt(e.total ?? 10n ** 14n), free = BigInt(e.free ?? total / 2n), deposit = BigInt(e.deposit ?? 0), cash = BigInt(e.cash ?? 10n ** 12n);
  if (m.method === "eth_getBlockByNumber") {
    const n = m.params[0] === "latest" ? HEAD : BigInt(m.params[0]); if (e.noPast && n !== HEAD) return { result: null };
    return { result: { number: numberToHex(n), timestamp: numberToHex(1798000000n - (HEAD - n) / 2n), transactions: [] } };
  }
  if (m.method === "eth_getCode") return { result: e.code || "0x" };
  if (m.method === "eth_getBalance") return { result: numberToHex(cash * 10n ** 12n) };
  if (m.method !== "eth_call") return null;
  const [tx, block, overrides] = m.params, override = overrides && Object.values(overrides)[0];
  const share = block !== "latest" && block && BigInt(block) !== HEAD ? BigInt(Math.round((e.sharePast ?? 1.001) * 1e6)) : BigInt(Math.round((e.shareNow ?? 1.002) * 1e6)); // worth of a share, in millionths
  const toAssets = (s) => (s * share) / ONE, toShares = (a) => (a * ONE) / share; // 18-decimal shares, 6-decimal USDC

  if (override?.code) { // the wallet runs approve + call
    log("sim"); if (e.down === "sim") return { error: { code: -32000, message: "down" } };
    const { args: [target, , watch, approve, data] } = decodeFunctionData({ abi: SIM_ABI, data: tx.data }), v = Object.values(VAULTS).find((x) => lc(x.address) === lc(target));
    const { functionName: fn, args } = decodeFunctionData({ abi: v.kind === "aave" ? AAVE_ABI : VAULT_ABI, data }), aave = v.kind === "aave";
    const run = (ok, ret = "0x", spent = 0n, got = 0n) => ({ result: encodeFunctionResult({ abi: SIM_ABI, functionName: "run", result: [ok, ret, spent, 0n, 0n, got, 0n, 0n, 0n, 0n] }) });
    if (lc(watch) !== lc(aave || fn !== "deposit" ? USDC : v.address)) return run(false);
    if (fn === "deposit" || fn === "supply") {
      const amt = aave ? args[1] : args[0]; if (e.reverts === "deposit" || approve !== amt || lc(aave ? args[2] : args[1]) !== lc(tx.to)) return run(false);
      const kept = amt - BigInt(e.eats ?? 0); return run(true, aave ? uint(1, kept) : uint(toShares(kept)), amt + BigInt(e.overspend ?? 0), aave ? 0n : toShares(kept));
    }
    if (approve !== 0n || e.reverts === "withdraw" || args.slice(aave ? 2 : 1).some((a) => lc(a) !== lc(tx.to))) return run(false);
    const want = aave ? args[1] : fn === "redeem" ? toAssets(args[0]) : args[0], out = want > deposit ? deposit : want;
    return out > free ? run(false) : run(true, "0x", 0n, out - BigInt(e.short ?? 0));
  }
  if (lc(tx.to) === lc(HUB)) { const { functionName, args } = words(HUB_ABI, tx.data); return { result: uint(functionName === "getAssetLiquidity" ? free : (args[1] * share) / 1000000n) }; }
  if (vault?.kind === "aave") {
    const { functionName: fn } = words(AAVE_ABI, tx.data);
    if (fn === "getReserve") return { result: encodeAbiParameters([{ type: "tuple", components: [["address"], ["address"], ["uint16"], ["uint8"], ["uint24"], ["uint8"], ["uint32"]].map(([type]) => ({ type })) }], [[e.asset || USDC, e.hub || HUB, 0, 6, 0, 0, 0]]) };
    return { result: uint(fn === "getReserveSuppliedAssets" ? total : deposit) };
  }
  if (vault) {
    const { functionName: fn, args } = words(VAULT_ABI, tx.data);
    if (fn === "asset") return { result: encodeAbiParameters([{ type: "address" }], [e.asset || USDC]) };
    if (fn === "totalAssets") return { result: uint(total) };
    if (fn === "convertToAssets") return { result: uint(toAssets(args[0])) };
    if (fn === "balanceOf") return { result: override ? (e.down === "shares" ? uint(0) : Object.values(override.stateDiff)[0]) : uint(deposit ? toShares(deposit) + 1n : 0n) };
    if (fn === "withdraw" && override) return args[0] > free ? revert : { result: uint(1) };
    return revert;
  }
  if (lc(tx.to) === USDC) { const { functionName: fn } = words(erc20Abi, tx.data); if (fn === "balanceOf") return { result: uint(cash) }; if (fn === "allowance") return { result: uint(e.allowance ?? 0) }; }
  return null;
}
