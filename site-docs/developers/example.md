# Code example

A complete paid request to `/v1/quote` in TypeScript with [viem](https://viem.sh). It pays 0.001 USDC from the agent's wallet on Arc. Set `PAY_NETWORK=eip155:8453` to pay on Base instead.

```ts
import { randomBytes } from "node:crypto";
import { toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const agent = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as `0x${string}`);
const url = "https://agent.flowfi.finance/v1/quote?from=USDC&to=EURC&amount=100";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString());

// 1) Ask without paying: the API answers 402 with the payment requirements.
const first = await fetch(url);
if (first.status !== 402) throw new Error(`Expected 402, got ${first.status}`);
const required = unb64(first.headers.get("payment-required")!);
const req =
  required.accepts.find((a: any) => a.network === process.env.PAY_NETWORK) ?? required.accepts[0];

// 2) Sign a USDC TransferWithAuthorization (EIP-3009). This is a signature, not a transaction.
const chainId = Number(req.network.split(":")[1]);
const validBefore = BigInt(Math.floor(Date.now() / 1000) + 600);
const authorization = {
  from: agent.address,
  to: req.payTo,
  value: req.amount,
  validAfter: "0",
  validBefore: validBefore.toString(),
  nonce: toHex(randomBytes(32)),
};
const signature = await agent.signTypedData({
  domain: { name: req.extra.name, version: req.extra.version, chainId, verifyingContract: req.asset },
  types: {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  primaryType: "TransferWithAuthorization",
  message: { ...authorization, value: BigInt(req.amount), validAfter: 0n, validBefore },
});

// 3) Retry the same request with the payment.
const paymentSignature = b64({
  x402Version: 2,
  resource: required.resource,
  accepted: req,
  payload: { signature, authorization },
});

let res = await fetch(url, { headers: { "PAYMENT-SIGNATURE": paymentSignature } });

// Settlement still in progress: retry with the SAME signature, never a new one.
while (res.status === 503 && res.headers.get("retry-after")) {
  await new Promise((r) => setTimeout(r, Number(res.headers.get("retry-after")) * 1000));
  res = await fetch(url, { headers: { "PAYMENT-SIGNATURE": paymentSignature } });
}

const receipt = res.headers.get("payment-response");
console.log(res.status, receipt ? unb64(receipt) : null);
console.log(await res.json());
```

## Executing a swap

`/v1/swap` uses the same payment flow. Add `taker=<agent address>` to the URL, then send what it returns from the agent's wallet:

```ts
import { createWalletClient, createPublicClient, http, defineChain } from "viem";

const arc = defineChain({
  id: 5042,
  name: "Arc",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.arc.io"] } },
});
const wallet = createWalletClient({ account: agent, chain: arc, transport: http() });
const reader = createPublicClient({ chain: arc, transport: http() });

const swap = await res.json(); // paid response from /v1/swap

if (swap.approval) {
  const hash = await wallet.sendTransaction({ to: swap.approval.tx.to, data: swap.approval.tx.data });
  await reader.waitForTransactionReceipt({ hash });
}
const hash = await wallet.sendTransaction({ to: swap.tx.to, data: swap.tx.data, value: BigInt(swap.tx.value) });
console.log("swap sent:", hash);
```

Send the swap within `validForSeconds`. If the price has moved past `minOut` by the time it lands, the transaction reverts and the agent keeps its tokens.
