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
  "validForSeconds": 30,
  "timestamp": "2026-12-18T12:00:00.000Z"
}
```

The values above are an example of the shape, not a live price. `quotes` lists every source that answered, best first. The `PAYMENT-RESPONSE` header carries the settlement receipt: `success`, `transaction`, `network`, `payer`.

## `GET /v1/swap`

Ready-to-sign swap on Arc for the agent's wallet. Paid: 0.01 USDC via x402.

### Query parameters

| Name | Required | Description |
|---|---|---|
| `from` | Yes | Token to sell |
| `to` | Yes | Token to buy |
| `amount` | Yes | Amount of `from` in normal units |
| `taker` | Yes | The agent's wallet address on Arc. It signs the transaction and receives the output |

### Response `200`

| Field | Description |
|---|---|
| `source` | The route used: FlowFi route, KyberSwap or LI.FI |
| `expectedOut` | Expected amount of `to` |
| `minOut` | Minimum amount enforced onchain |
| `slippageBps` | Slippage tolerance in basis points (`50` = 0.5%) |
| `approval` | `null` if no approval is needed. Otherwise `{ token, spender, amount, tx }`. Send this first; the amount is exact |
| `tx` | `{ to, data, value, chainId }`. The swap transaction to sign and send from `taker` |
| `simulated` | `true`: the transaction was dry-run onchain before being returned |
| `validForSeconds` | How long the route is expected to stay valid |

Send `approval.tx` first if present, wait for it to confirm, then send `tx`.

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
