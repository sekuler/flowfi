// Test buyer: asks for a quote, gets 402, signs the USDC payment (EIP-3009) and retries. Testnet only.
import { randomBytes } from "node:crypto";
import { toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const buyer = privateKeyToAccount(process.env.BUYER_PRIVATE_KEY);
const url = process.argv[2] || "http://localhost:8402/v1/quote?from=USDC&to=EURC&amount=100";

const first = await fetch(url);
console.log("1) first request:", first.status);
if (first.status !== 402) { console.log(await first.text()); process.exit(1); }
const pr = JSON.parse(Buffer.from(first.headers.get("payment-required"), "base64").toString());
// PAY_NETWORK=eip155:8453 pays on Base; default is the first option (Arc).
const req = pr.accepts.find((a) => a.network === process.env.PAY_NETWORK) || pr.accepts[0];
console.log(`   price: ${Number(req.amount) / 1e6} USDC on ${req.network} -> ${req.payTo}`);

const chainId = Number(req.network.split(":")[1]);
const now = Math.floor(Date.now() / 1000);
const authorization = { from: buyer.address, to: req.payTo, value: req.amount, validAfter: "0", validBefore: String(now + 600), nonce: toHex(randomBytes(32)) };
const signature = await buyer.signTypedData({
  domain: { name: req.extra.name, version: req.extra.version, chainId, verifyingContract: req.asset },
  types: { TransferWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" } ] },
  primaryType: "TransferWithAuthorization",
  message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: BigInt(authorization.validBefore) },
});
const payment = { x402Version: 2, resource: pr.resource, accepted: req, payload: { signature, authorization } };

const second = await fetch(url, { headers: { "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(payment)).toString("base64") } });
console.log("2) paid request:", second.status);
const pResp = second.headers.get("payment-response");
if (pResp) console.log("   receipt:", JSON.parse(Buffer.from(pResp, "base64").toString()));
console.log(JSON.stringify(await second.json(), null, 2));
