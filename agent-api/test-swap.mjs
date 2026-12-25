// Test agent for /v1/swap: pays 0.001 USDC (x402), gets a ready-to-sign swap, then signs and sends it from its own wallet.
// Usage: node --env-file=.env test-swap.mjs "https://agent.flowfi.finance/v1/swap?from=USDC&to=EURC&amount=0.5"
// The taker is the buyer wallet itself. Arc mainnet only.
import { randomBytes } from "node:crypto";
import { createPublicClient, createWalletClient, http, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ARC = { id: 5042, name: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: [process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io"] } } };
const buyer = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY);
const pc = createPublicClient({ chain: ARC, transport: http() });
const wc = createWalletClient({ account: buyer, chain: ARC, transport: http() });

const base = process.argv[2] || "https://agent.flowfi.finance/v1/swap?from=USDC&to=EURC&amount=0.5";
const url = `${base}&taker=${buyer.address}`;

const first = await fetch(url);
console.log("1) first request:", first.status);
if (first.status !== 402) { console.log(await first.text()); process.exit(1); }
const pr = JSON.parse(Buffer.from(first.headers.get("payment-required"), "base64").toString());
const req = pr.accepts.find((a) => a.network === process.env.PAY_NETWORK) || pr.accepts[0];
const now = Math.floor(Date.now() / 1000);
const authorization = { from: buyer.address, to: req.payTo, value: req.amount, validAfter: "0", validBefore: String(now + 600), nonce: toHex(randomBytes(32)) };
const signature = await buyer.signTypedData({
  domain: { name: req.extra.name, version: req.extra.version, chainId: Number(req.network.split(":")[1]), verifyingContract: req.asset },
  types: { TransferWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" } ] },
  primaryType: "TransferWithAuthorization",
  message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: BigInt(authorization.validBefore) },
});
const payment = { x402Version: 2, resource: pr.resource, accepted: req, payload: { signature, authorization } };
const second = await fetch(url, { headers: { "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(payment)).toString("base64") } });
const body = await second.json();
console.log("2) paid request:", second.status);
console.log(JSON.stringify({ ...body, tx: body.tx ? { ...body.tx, data: body.tx.data.slice(0, 20) + "..." } : undefined }, null, 2));
if (second.status !== 200) process.exit(1);

if (body.approval) {
  console.log(`3) approving exactly ${body.approval.amount} for ${body.approval.spender}...`);
  const h = await wc.sendTransaction({ to: body.approval.tx.to, data: body.approval.tx.data, value: 0n });
  const r = await pc.waitForTransactionReceipt({ hash: h });
  console.log("   approve:", r.status, h);
  if (r.status !== "success") process.exit(1);
}
console.log(`4) sending the swap via ${body.source}...`);
const h = await wc.sendTransaction({ to: body.tx.to, data: body.tx.data, value: 0n });
const r = await pc.waitForTransactionReceipt({ hash: h });
console.log("   swap:", r.status, h);
