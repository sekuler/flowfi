// Loaded into the server under test (node --import). Replaces every outside service with a local fake:
// Arc/Base RPC, Circle's Facilitator Service, KyberSwap, LI.FI, Uniswap. No request leaves the machine.
// Behaviour is read from MOCK_FILE on every call; calls are appended to MOCK_LOG.
import { readFileSync, appendFileSync } from "node:fs";
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbi, parseAbiItem, numberToHex } from "viem";
import { SIM_ABI } from "../flowfiRoute.mjs";
import { PRICE_ATOMIC } from "../price.mjs";
import { bridgeRpc, irisAnswer } from "./mock-bridge.mjs";
import { earnRpc } from "./mock-earn.mjs";

const cfg = () => JSON.parse(readFileSync(process.env.MOCK_FILE, "utf8"));
const log = (type, data = {}) => appendFileSync(process.env.MOCK_LOG, JSON.stringify({ type, ...data }) + "\n");
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const TX = `0x${"ab".repeat(32)}`;
const AUTH_ABI = parseAbi(["function authorizationState(address,bytes32) view returns (bool)"]);
const USED = parseAbiItem("event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)");
const CANCELED = parseAbiItem("event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)");
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const KYBER = parseAbi([
  "struct Desc { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct Exec { address callTarget; address approveTarget; bytes targetData; Desc desc; bytes clientData; }",
  "function swap(Exec execution) payable returns (uint256, uint256)"]);
const LIFI = parseAbi([
  "struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }",
  "function swapTokensMultipleV3ERC20ToERC20(bytes32 id, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData[] swapData)"]);
const A1 = "0x8F10B468b06c6FD214B65F87778827F7D113f996";
const KYBER_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", LIFI_DIAMOND = "0xa4072583658faE592A3506A42431cb6316a8d40b";
let lastAuth = null; // the authorization most recently looked up, so logs can be built for it

function rpcCall(p, c) {
  const [tx, , override] = p;
  if (override) { // dry run of a swap
    const { args } = decodeFunctionData({ abi: SIM_ABI, data: tx.data });
    if (args[0].toLowerCase() === "0x053bd67670f6c85facbdff65721ecfb5a3ef50a6") throw new Error("flowfi route off in this test");
    const out = args[0].toLowerCase() === KYBER_ROUTER.toLowerCase() ? BigInt(c.kyberOut) : BigInt(c.lifiOut);
    return encodeFunctionResult({ abi: SIM_ABI, functionName: "run", result: [true, "0x", args[3], 0n, 0n, out, 0n, 0n, 0n, 0n] });
  }
  try {
    const { args } = decodeFunctionData({ abi: AUTH_ABI, data: tx.data });
    lastAuth = { from: args[0], nonce: args[1] };
    return encodeAbiParameters([{ type: "bool" }], [c.authUsed === "after-settle" ? settled.has(`${args[0]}${args[1]}`.toLowerCase()) : !!c.authUsed]);
  } catch { /* another call */ }
  try {
    const { functionName } = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    if (functionName === "balanceOf") return encodeAbiParameters([{ type: "uint256" }], [BigInt(c.balance)]);
    if (functionName === "allowance") return encodeAbiParameters([{ type: "uint256" }], [0n]);
  } catch { /* another call */ }
  return null; // reverts: router state (FlowFi route off), contract-wallet signature check
}
const settled = new Set();
const pad = (a) => encodeAbiParameters([{ type: "address" }], [a]);
function receiptLogs(c) {
  const usdc = "0x3600000000000000000000000000000000000000", base = { blockHash: TX, blockNumber: "0x64", transactionHash: TX, transactionIndex: "0x0", removed: false };
  const mk = (i, topics, data) => ({ ...base, address: usdc, logIndex: numberToHex(i), topics, data });
  const used = mk(0, encodeEventTopics({ abi: [USED], eventName: "AuthorizationUsed", args: { authorizer: lastAuth.from, nonce: lastAuth.nonce } }), "0x");
  const move = (i, to, v) => mk(i, [encodeEventTopics({ abi: [TRANSFER], eventName: "Transfer" })[0], pad(lastAuth.from), pad(to)], encodeAbiParameters([{ type: "uint256" }], [v]));
  // "elsewhere": the payer spent the same nonce on a transfer to somebody else, then paid us nothing.
  return c.onchain === "elsewhere" ? [used, move(1, A1, BigInt(PRICE_ATOMIC))] : [used, move(1, process.env.PAY_TO, BigInt(PRICE_ATOMIC))];
}
function rpcOne(m, c) {
  if (c.rpcDown) return { jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "down" } };
  const ok = (result) => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "eth_chainId") return ok("0x13b2");
  if (m.method === "eth_blockNumber") return ok("0x64");
  if (m.method === "eth_getBlockByNumber") return ok({ number: "0x64", timestamp: numberToHex(Math.floor(Date.now() / 1000)), transactions: [] });
  if (m.method === "eth_gasPrice") return ok(numberToHex(20000000000n));
  if (m.method === "eth_getLogs") {
    const wanted = JSON.stringify(m.params[0].topics);
    const usedTopic = encodeEventTopics({ abi: [USED], eventName: "AuthorizationUsed" })[0], cancelTopic = encodeEventTopics({ abi: [CANCELED], eventName: "AuthorizationCanceled" })[0];
    if (c.onchain === "canceled") return ok(wanted.includes(cancelTopic) ? [{ ...receiptLogs(c)[0], topics: [cancelTopic, ...receiptLogs(c)[0].topics.slice(1)] }] : []);
    return ok(c.onchain && wanted.includes(usedTopic) ? [receiptLogs(c)[0]] : []);
  }
  if (m.method === "eth_getTransactionReceipt") return ok({ transactionHash: TX, blockHash: TX, blockNumber: "0x64", transactionIndex: "0x0", from: A1, to: A1, status: "0x1", type: "0x2",
    contractAddress: null, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1", logsBloom: "0x" + "00".repeat(256), logs: receiptLogs(c) });
  if (m.method === "eth_call") {
    try { const r = rpcCall(m.params, c); if (r) return ok(r); } catch { /* revert */ }
  }
  return { jsonrpc: "2.0", id: m.id, error: { code: 3, message: "execution reverted" } };
}

const byIdentifier = new Map(); // Circle: a repeat with the same payment-identifier returns the original payment
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input), c = cfg(), { hostname: host, pathname: path } = new URL(url);
  const body = init.body ? JSON.parse(init.body) : null;
  if (host === "iris-api.circle.com") return irisAnswer(path, body, c, log);
  const chain = { "rpc.mainnet.arc.io": "arc", "mainnet.base.org": "base", "ethereum-rpc.publicnode.com": "ethereum", "arb1.arbitrum.io": "arbitrum" }[host];
  if (c.bridge && chain && !Array.isArray(body)) { const r = c.rpcDown ? null : bridgeRpc(chain, body, c, settled); if (r) return json({ jsonrpc: "2.0", id: body.id, ...r }); }
  if (c.earn && chain === "arc" && !Array.isArray(body)) { const r = c.rpcDown ? null : earnRpc(body, c, log); if (r) return json({ jsonrpc: "2.0", id: body.id, ...r }); }
  if (["rpc.mainnet.arc.io", "rpc.testnet.arc.io", "mainnet.base.org"].includes(host)) return json(Array.isArray(body) ? body.map((m) => rpcOne(m, c)) : rpcOne(body, c));
  if (host === "api.circle.com" && path.endsWith("/settle")) {
    const auth = body.paymentPayload.payload.authorization, id = body.paymentPayload.extensions?.["payment-identifier"]?.info?.id;
    log("settle", { nonce: auth.nonce, id, extensions: Object.keys(body.paymentPayload.extensions ?? {}), resource: body.paymentPayload.resource });
    if (c.settle === "timeout") throw new Error("timeout");
    if (c.settle === "pending") return json({ success: false, errorReason: "settlement_pending", extensions: { "settlement-status": { paymentId: "p1", status: "pending" } } });
    if (c.settle === "already") return json({ success: false, errorReason: "invalid_transaction_state" });
    if (c.settle === "refuse") return json({ success: false, errorReason: "insufficient_funds" });
    if (typeof c.settle === "number") return json({ error: "x" }, c.settle);
    if (byIdentifier.has(id)) return json(byIdentifier.get(id)); // no money moves
    log("money", { from: auth.from, nonce: auth.nonce });
    settled.add(`${auth.from}${auth.nonce}`.toLowerCase());
    const r = { success: true, payer: c.payer || auth.from, transaction: TX, network: body.paymentRequirements.network };
    byIdentifier.set(id, r);
    return json(r);
  }
  if (host === "api.circle.com" && path.includes("/status/")) return json({ status: "pending" });
  if (host === "aggregator-api.kyberswap.com" && path.endsWith("/routes")) {
    const q = new URL(url).searchParams, amountIn = BigInt(q.get("amountIn"));
    if (amountIn === 10000000n && !c.swapTen && c.goingRate) { log("going"); if (c.goingRate === "refused") return json({ message: "Forbidden" }, 429); }
    if (amountIn === 10000000n && !c.swapTen) return json({ data: { routerAddress: KYBER_ROUTER, routeSummary: c.rate === null ? {} : { amountOut: c.rate || "9300000" } } }); // going rate
    log("work");
    if (c.workMs) await new Promise((r) => setTimeout(r, c.workMs));
    return json({ data: { routerAddress: KYBER_ROUTER, routeSummary: { amountOut: c.kyberOut, tokenIn: q.get("tokenIn"), tokenOut: q.get("tokenOut"), amountIn: q.get("amountIn") } } });
  }
  if (host === "aggregator-api.kyberswap.com" && path.endsWith("/build")) {
    const rs = body.routeSummary, k = c.kyberData || {};
    const data = encodeFunctionData({ abi: KYBER, functionName: "swap", args: [{ callTarget: A1, approveTarget: "0x0000000000000000000000000000000000000000", targetData: "0x01", clientData: "0x",
      desc: { srcToken: rs.tokenIn, dstToken: rs.tokenOut, srcReceivers: [A1], srcAmounts: [BigInt(rs.amountIn)], feeReceivers: [], feeAmounts: [], dstReceiver: k.receiver || body.recipient,
        amount: BigInt(rs.amountIn), minReturnAmount: BigInt(k.min ?? (BigInt(c.kyberOut) * 9950n) / 10000n), flags: BigInt(k.flags ?? 512), permit: "0x" } }] });
    return json({ data: { routerAddress: KYBER_ROUTER, transactionValue: "0", amountOut: c.kyberOut, data: k.raw || data } });
  }
  if (host === "li.quest") {
    if (c.lifiSmall && new URL(url).searchParams.get("fromAmount") === "10000000") return json({ estimate: { toAmount: c.lifiSmall } });
    const q = new URL(url).searchParams, l = c.lifiData || {}, min = (BigInt(c.lifiOut) * 9950n) / 10000n;
    const leg = { callTo: A1, approveTo: A1, sendingAssetId: q.get("fromToken"), receivingAssetId: q.get("toToken"), fromAmount: BigInt(q.get("fromAmount")), callData: "0x01", requiresDeposit: true };
    const data = encodeFunctionData({ abi: LIFI, functionName: "swapTokensMultipleV3ERC20ToERC20", args: [TX, l.integrator ?? "flowfi", "0x", l.receiver || q.get("toAddress"), BigInt(l.min ?? min), [leg]] });
    return json({ action: { toAddress: q.get("toAddress") }, estimate: { toAmount: c.lifiOut, toAmountMin: min.toString(), approvalAddress: LIFI_DIAMOND }, transactionRequest: { to: LIFI_DIAMOND, value: "0x0", data } });
  }
  return json({}, 500);
};
