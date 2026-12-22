# API reference

Base URL: `https://agent.flowfi.finance`. The machine-readable spec is at [`/openapi.json`](https://agent.flowfi.finance/openapi.json).

## `GET /v1/quote`

Best swap quote on Arc. Paid: 0.01 USDC via x402.

### Query parameters

| Name | Required | Description |
|---|---|---|
| `from` | Yes | Token to sell: `USDC`, `EURC`, `cirBTC` or `USYC` |
| `to` | Yes | Token to buy, different from `from` |
| `amount` | Yes | Amount of `from` in normal units, e.g. `100` or `0.05` |

### Headers

| Name | Description |
|---|---|
| `PAYMENT-SIGNATURE` | Base64 JSON x402 v2 payment payload. Omit it on the first call to receive the payment requirements |

### Response `200`

```json
{
  "chain": "Arc mainnet",
  "chainId": 5042,
  "from": "USDC",
  "to": "EURC",
  "amountIn": "100",
  "best": { "source": "KyberSwap", "amountOut": "92.051486", "amountOutRaw": "92051486" },
  "quotes": [
    { "source": "KyberSwap", "amountOut": "92.051486", "amountOutRaw": "92051486" }
  ],
  "priceImpactBps": 4,
  "validForSeconds": 30,
  "timestamp": "2026-12-18T12:00:00.000Z"
}
```

The values above are an example of the shape, not a live price. `quotes` lists every source that answered, best first. `priceImpactBps` is how much worse the price is than for a small swap of the same pair (`100` = 1%), or `null` if it could not be measured. The `PAYMENT-RESPONSE` header carries the settlement receipt: `success`, `transaction`, `network`, `payer`.

## `GET /v1/swap`

Ready-to-sign swap on Arc for the agent's wallet. Paid: 0.01 USDC via x402.

### Query parameters

| Name | Required | Description |
|---|---|---|
| `from` | Yes | Token to sell |
| `to` | Yes | Token to buy |
| `amount` | Yes | Amount of `from` in normal units |
| `taker` | Yes | The agent's wallet address on Arc. It signs the transaction and receives the output. Must be the wallet that signs the payment |
| `maxImpactBps` | No | Largest accepted price impact in basis points, up to `3000`. Default `300` (3%). A swap above it is refused and not charged |
| `allowOtherTaker` | No | `true` only if `taker` is a different wallet of your own than the one paying |

### Response `200`

| Field | Description |
|---|---|
| `source` | The route used: FlowFi route, KyberSwap or LI.FI |
| `expectedOut` | Expected amount of `to` |
| `minOut` | Minimum amount enforced onchain |
| `slippageBps` | Slippage tolerance in basis points (`50` = 0.5%) |
| `priceImpactBps` | Price impact in basis points |
| `approval` | `null` if no approval is needed. Otherwise `{ token, spender, amount, tx }`. Send this first; the amount is exact |
| `tx` | `{ from, to, data, value, chainId, function, args }`. The swap transaction to sign and send from `taker`. `function` with `args` is the same call as `data`, for wallets that take a function and its arguments |
| `circleCli` | The same steps as commands for a Circle agent wallet, in order |
| `simulated` | `true`: the transaction was dry-run onchain before being returned |
| `validForSeconds` | How long the route is expected to stay valid |

Send `approval.tx` first if present, wait for it to confirm, then send `tx`.

### With a Circle agent wallet

`circleCli` holds the steps as [Circle CLI](https://developers.circle.com/agent-stack/circle-cli/command-reference) commands (version 1.2.3 or newer). A complete agent that pays, checks the answer and sends the swap is in the repository: [`circle-swap.mjs`](https://github.com/sekuler/flowfi/blob/main/agent-api/examples/circle-swap.mjs).

```bash
node circle-swap.mjs 0xYourAgentWallet USDC EURC 10
```

For an agent that runs unattended, set limits on the wallet itself: a transfer limit, and a contract allowlist with the token and the [routers](/technical/agent-api-security#check-it-yourself).

## `GET /health`

Free. Returns `ok`, the payment `networks`, `payTo` and `priceUsdc`.

## The 402 response

```json
{
  "x402Version": 2,
  "error": "...",
  "resource": { "url": "https://agent.flowfi.finance/v1/quote?...", "description": "...", "mimeType": "application/json" },
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:5042",
      "amount": "10000",
      "asset": "0x3600000000000000000000000000000000000000",
      "payTo": "0x...",
      "maxTimeoutSeconds": 60,
      "extra": { "name": "USDC", "version": "2", "assetTransferMethod": "eip3009" }
    }
  ]
}
```

`amount` is in USDC base units (`10000` = 0.01 USDC). `extra.name` and `extra.version` are the EIP-712 domain of the USDC contract on that network (`USDC` / `2` on Arc, `USD Coin` / `2` on Base). The same JSON is in the `PAYMENT-REQUIRED` header, base64-encoded. Use the values from the live response, not from this example.
