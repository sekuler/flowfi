# API reference

Base URL: `https://agent.flowfi.finance`. The machine-readable spec is at [`/openapi.json`](https://agent.flowfi.finance/openapi.json).

## `GET /v1/quote`

Best swap quote on Arc. Paid: 0.001 USDC via x402.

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

Ready-to-sign swap on Arc for the agent's wallet. Paid: 0.001 USDC via x402.

### Query parameters

| Name | Required | Description |
|---|---|---|
| `from` | Yes | Token to sell |
| `to` | Yes | Token to buy |
| `amount` | Yes | Amount of `from` in normal units |
| `taker` | Yes | The agent's wallet address on Arc. It signs the transaction and receives the output. Must be the wallet that signs the payment |
| `maxImpactBps` | No | Largest accepted price impact in basis points, up to `3000`. Default `300` (3%). A swap above it is refused and not charged |
| `allowOtherTaker` | No | `true` only if `taker` is a different wallet of your own than the one paying |
| `bridgeTo` | No | `base`, `ethereum` or `arbitrum`: also return the next request, moving the received token there |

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

`circleCli` holds the steps as [Circle CLI](https://developers.circle.com/agent-stack/circle-cli/command-reference) commands (version 1.4.0 or newer). A complete agent that pays, checks the answer and sends it is in the repository: [`flowfi.mjs`](https://github.com/sekuler/flowfi/blob/main/skills/flowfi/scripts/flowfi.mjs). It is also what [AI agents use](/use/ai-agent).

```bash
node flowfi.mjs swap 10 USDC EURC   # shows the amounts and a number
node flowfi.mjs send <number>       # signs and sends it
```

For an agent that runs unattended, set limits on the wallet itself: a transfer limit, and a contract allowlist with the token and the [routers](/technical/agent-api-security#check-it-yourself).

## `GET /v1/bridge`

Moves a token between Arc and another chain, from the agent's wallet to the same wallet. Paid: 0.001 USDC via x402.

| Token | Between Arc and |
|---|---|
| USDC | Base, Ethereum, Arbitrum |
| EURC | Base, Ethereum |
| cirBTC | Ethereum |

### Query parameters

| Name | Required | Description |
|---|---|---|
| `token` | Yes | `USDC`, `EURC` or `cirBTC` |
| `from`, `to` | Yes | `arc`, `base`, `ethereum` or `arbitrum`. One of them must be `arc` |
| `amount` | Yes | Amount in normal units |
| `taker` | Yes | The agent's wallet: it signs on the source chain and receives on the other. Must be the wallet that signs the payment |
| `maxFeeBps` | No | Largest accepted delivery fee as a share of the amount, up to `5000`. Default `1000` (10%) |
| `swapTo` | No | Moving to Arc only: also return the next request, a swap on Arc into this token |
| `allowOtherTaker` | No | `true` only if `taker` is a different wallet of your own than the one paying |

### Response `200`

| Field | Description |
|---|---|
| `steps` | Transactions to send in order from the wallet, on the source chain. Wait for each to confirm before the next |
| `receiveAtLeast` | Amount that arrives |
| `fee`, `feeBps` | Circle's delivery fee, and its share of the amount. For USDC it comes out of the amount. For EURC and cirBTC it is paid on top: in USDC on Arc, in ETH on other chains |
| `estimatedSeconds` | Expected delivery time |
| `circleCli` | The same steps as commands for a Circle agent wallet |
| `status.request` | Where to follow the transfer. Add the hash of the `transfer` transaction |
| `next` | With `swapTo`: the swap to request once the funds are delivered |
| `expiresAt` | EURC and cirBTC: send the transfer before this time. Later it reverts and nothing moves |

With a Circle agent wallet, [`flowfi.mjs`](https://github.com/sekuler/flowfi/blob/main/skills/flowfi/scripts/flowfi.mjs) does all of it and follows the transfer until it has arrived.

```bash
node flowfi.mjs bridge 10 USDC base arc
```

## `GET /v1/bridge/status`

Free. Parameters: `from`, the source chain, `tx`, the hash of the transfer transaction, and optionally `wallet`, the address that receives it.

Give `wallet` whenever you can. One transaction can hold the transfers of several people, because smart wallets are often sent together. With `wallet`, only that wallet's transfer is reported. Without it, the answer is about the least advanced transfer in the transaction, and `transfers` says how many there are.

| `state` | Meaning |
|---|---|
| `waiting` | Not picked up by Circle yet |
| `moving` | On its way |
| `delivered` | Confirmed on the destination chain |
| `claim` | Automatic delivery failed. The funds are safe: send the `claim` transaction on the destination chain to receive them |
| `failed` | The source transaction reverted. Nothing moved |

## `GET /v1/earn`

Free. Lists the supported USDC vaults on Arc in alphabetical order. This is not a ranking.

| Field | Description |
|---|---|
| `id` | `aave-usdc`, `galaxy-usdc` or `keyrock-usdc`: the `vault` value for the requests below |
| `totalDeposits` | USDC in the vault |
| `withdrawableNowAtLeast` | How much could leave the vault right now, as a lower bound |
| `last7Days` | What a deposit gained or lost, after the vault's fees, read from the contract: `growthPercent`, and the same as a yearly rate in `asYearlyRatePercent`. It says nothing about the future |
| `openForDeposits` | `false` if less than 10% can be withdrawn (`closed: liquidity`), if it failed the contract check (`contract`), or if it could not be read (`unknown`) |

## `GET /v1/earn/position`

Free. Parameter: `wallet`. Returns `positions`: each vault the wallet has a deposit in, and its `value` in USDC now.

## `GET /v1/earn/deposit`

Deposits USDC on Arc into a vault, from the agent's wallet. Paid: 0.001 USDC via x402.

| Name | Required | Description |
|---|---|---|
| `vault` | Yes | An `id` from `/v1/earn` |
| `amount` | Yes | USDC in normal units, at most 6 decimals |
| `taker` | Yes | The agent's wallet. It signs, owns the deposit, and must be the wallet that signs the payment |
| `allowOtherTaker` | No | `true` only if `taker` is a different wallet of your own than the one paying |

| Response field | Description |
|---|---|
| `steps` | Transactions to send in order from the wallet: an exact approval if one is needed, then the deposit |
| `last7Days` | As in `/v1/earn` |
| `exit.request` | The request that takes everything out again |
| `circleCli` | The same steps as commands for a Circle agent wallet |
| `warning` | Show this to the user |

## `GET /v1/earn/withdraw`

Takes USDC out of a vault, to the wallet that owns the deposit. Paid: 0.001 USDC via x402. Same parameters; `amount` can also be `all`. The response has one step, `receive` (the USDC that arrives) and `left` (what stays in the vault).

With a Circle agent wallet, [`flowfi.mjs`](https://github.com/sekuler/flowfi/blob/main/skills/flowfi/scripts/flowfi.mjs) does all of it.

```bash
node flowfi.mjs vaults
node flowfi.mjs deposit 10 galaxy
node flowfi.mjs withdraw all galaxy
```

## `GET /health`

Free. Returns `ok`, the payment `networks`, `payTo` and `priceUsdc`.

## The 402 response

```json
{
  "x402Version": 2,
  "error": "...",
  "resource": { "url": "https://agent.flowfi.finance/v1/quote", "description": "...", "mimeType": "application/json", "serviceName": "FlowFi" },
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:5042",
      "amount": "1000",
      "asset": "0x3600000000000000000000000000000000000000",
      "payTo": "0x...",
      "maxTimeoutSeconds": 60,
      "extra": { "name": "USDC", "version": "2", "assetTransferMethod": "eip3009" }
    }
  ],
  "extensions": { "bazaar": { "info": { "input": { "type": "http", "method": "GET", "queryParams": { "from": "USDC", "to": "EURC", "amount": "100" } } }, "schema": {} } }
}
```

A paid endpoint gives this answer to `GET` and `HEAD`, also without any parameters. `extensions.bazaar` holds an example call and the JSON Schema of the parameters, so an agent that only knows the address can build the request.

`amount` is in USDC base units (`1000` = 0.001 USDC). `extra.name` and `extra.version` are the EIP-712 domain of the USDC contract on that network (`USDC` / `2` on Arc, `USD Coin` / `2` on Base). The same JSON is in the `PAYMENT-REQUIRED` header, base64-encoded. Use the values from the live response, not from this example.
