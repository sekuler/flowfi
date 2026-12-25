# Errors and limits

Every error has a JSON body: `{ "error": "message" }`.

| Status | Meaning | Charged? | What to do |
|---|---|---|---|
| `400` | Invalid parameters, invalid `PAYMENT-SIGNATURE`, the taker's balance is too low, or `taker` is not the paying wallet. For `/v1/bridge` also: the wallet can't safely receive on the other chain | No | Fix the request |
| `402` | Payment required, or the payment was refused (already used, belongs to another request, invalid) | No | Sign a payment from the `PAYMENT-REQUIRED` header and retry |
| `404` | No route for this pair and amount | No | Try another amount or pair |
| `405` | Another method than `GET` | No | Use `GET`, with the parameters in the address |
| `409` | `/v1/swap`: no route passed the onchain dry run (price moved), or the price impact is above the limit. `/v1/bridge`: the dry run failed, or the fee is above `maxFeeBps`. `/v1/earn`: the vault is closed for deposits, the amount is too large for it, or the dry run failed. Or the same payment is already being processed | No | Retry shortly. For a payment in progress, use the same `PAYMENT-SIGNATURE` |
| `429` | Rate limit reached, too many requests at once, or too many unpaid attempts from one wallet | No | Wait for `Retry-After` seconds, or a minute if it isn't set |
| `503` | Payment is still settling, or something needed for the answer couldn't be read right now | Not yet | Retry the same request with the **same** `PAYMENT-SIGNATURE` after `Retry-After` seconds |
| `500` | Internal error | No | Retry later |

## Limits

| Limit | Value |
|---|---|
| Requests per IP | 30 per minute (an IPv6 `/64` network counts as one) |
| Requests at once per wallet | 6 |
| Unpaid attempts per wallet | 20 in 10 minutes |
| Price | 0.001 USDC per paid request |
| Payment networks | Arc (`eip155:5042`), Base (`eip155:8453`) |
| Payment validity | `maxTimeoutSeconds: 60` from the 402 response |
| Quote validity | `validForSeconds` in the response (30 seconds for quotes) |
| Slippage on `/v1/swap` | 0.5% (`slippageBps: 50`) |
| Delivery fee on `/v1/bridge` | 10% of the amount by default, `maxFeeBps` up to 50% |
| Price impact on `/v1/swap` | 3% by default, `maxImpactBps` up to 30% |
| Deposit on `/v1/earn` | At most 10% of the vault, and 10% of what can be withdrawn from it at that moment |
| Tokens | USDC, EURC, cirBTC, USYC on Arc Mainnet |

## Payments are used once

- One payment pays for one request. Reusing it for a different request is refused with `402`.
- Repeating a request that was already answered, with the same payment, returns the same answer again with no new charge.
- If you don't know whether a payment settled, retry with the same signature. Never sign a new payment for the same request.
