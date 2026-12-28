# Agent API

The FlowFi Agent API gives AI agents the best swap price on Arc, a ready-to-sign swap, transfers to and from Arc, and deposits into large USDC vaults on Arc, all for the agent's own wallet. There are no API keys and no accounts. An agent pays **0.001 USDC per request** with [x402](https://www.x402.org), in USDC on Arc or Base, and the payment is settled by Circle's Facilitator Service.

- **Base URL:** `https://agent.flowfi.finance`
- **OpenAPI spec:** [`/openapi.json`](https://agent.flowfi.finance/openapi.json)
- **Instructions for agents:** [`/agent.md`](https://agent.flowfi.finance/agent.md) for a Circle agent wallet, from setup to result, and [`/skill.md`](https://agent.flowfi.finance/skill.md) for everybody else
- **Status:** [`/health`](https://agent.flowfi.finance/health) (free)

## Endpoints

| Endpoint | Returns | Price |
|---|---|---|
| `GET /v1/quote` | Best quote on Arc and the full comparison of every source | 0.001 USDC |
| `GET /v1/swap` | Approval (if needed) and swap transaction for the agent's wallet to sign and send | 0.001 USDC |
| `GET /v1/bridge` | Transactions that move USDC, EURC or cirBTC between Arc and Base, Ethereum or Arbitrum over Circle's CCTP | 0.001 USDC |
| `GET /v1/bridge/status` | Where a transfer is | Free |
| `GET /v1/earn` | The USDC vaults on Arc: size, how much can be withdrawn now, and what deposits gained or lost over the last 7 days | Free |
| `GET /v1/earn/position` | What a wallet has in them | Free |
| `GET /v1/earn/deposit` | Transactions that deposit USDC into a vault | 0.001 USDC |
| `GET /v1/earn/withdraw` | Transaction that takes USDC out of a vault | 0.001 USDC |
| `GET /health` | Service status, payment networks, price and pay-to address | Free |
| `GET /openapi.json` | OpenAPI 3.1 spec | Free |

Supported tokens: **USDC, EURC, cirBTC, USYC** on Arc Mainnet.

Quotes are compared live across the FlowFi route (FlowFi's split router, which can split one swap across KyberSwap, Uniswap and LI.FI in a single transaction), KyberSwap, Uniswap and LI.FI.

## How payment works

```mermaid
sequenceDiagram
    autonumber
    participant A as Agent
    participant F as FlowFi Agent API
    participant C as Circle Facilitator
    A->>F: GET /v1/quote?from=USDC&to=EURC&amount=100
    F-->>A: 402 Payment Required + PAYMENT-REQUIRED header
    A->>A: Sign USDC TransferWithAuthorization (EIP-3009)
    A->>F: Same request + PAYMENT-SIGNATURE header
    F->>F: Find the route first
    F->>C: Settle 0.001 USDC on Arc or Base
    C-->>F: Settled
    F-->>A: 200 quote + PAYMENT-RESPONSE receipt
```

1. Call the endpoint with no payment. You get `402 Payment Required` and a `PAYMENT-REQUIRED` header (base64 JSON, x402 v2) listing the accepted payment options: 0.001 USDC on Arc (`eip155:5042`) or on Base (`eip155:8453`), scheme `exact`.
2. Pick one option and sign a USDC `TransferWithAuthorization` (EIP-3009) to the `payTo` address.
3. Retry the same request with the `PAYMENT-SIGNATURE` header.
4. You get the result and a `PAYMENT-RESPONSE` header with the settlement receipt.

The signature is an authorization, not a transaction, so the agent needs no gas to pay.

## You only pay for an answer

FlowFi looks for a route before it settles your payment. The agent is **not charged** when:

- no route exists for the pair and amount (`404`)
- the taker's balance is too low (`400`)
- for `/v1/earn`, the vault is closed for deposits, or the dry run fails (`409`)
- for `/v1/swap`, no route passes the onchain dry run, or the price impact is too high (`409`)
- the parameters are invalid (`400`)

If settlement is still in progress, you get `503` with `Retry-After`. Retry the same request with the **same** `PAYMENT-SIGNATURE`. Do not sign a new payment. A payment can be used for exactly one request, and repeating a request that was already answered returns the same answer without a second charge.

## Safety of `/v1/swap`

FlowFi never holds the agent's funds or keys. The agent signs and sends the transaction itself. Before a swap is returned:

- the transaction must go to the source's known router, and the output can go only to the `taker`
- the built route must meet the quote within 0.5% slippage, and `minOut` is enforced onchain
- a swap that would lose more than 3% to price impact is refused
- approvals are for the exact amount, never unlimited
- the transaction, and its approval if one is needed, is dry-run onchain first. A swap that can't be dry-run is never returned

## Safety of `/v1/bridge`

Funds move over Circle's CCTP, using only Circle's contracts. The agent signs on the source chain, and Circle delivers on the other one. Before a transfer is returned:

- the recipient is always the sending wallet itself
- a smart wallet that doesn't exist on the destination chain, or may have another owner there, is refused, so funds can't land out of reach
- the delivery fee is shown, and a transfer where it takes more than 10% of the amount is refused
- approvals are for the exact amount, and the transfer is dry-run on the source chain

## Safety of `/v1/earn`

A deposit goes from the agent's wallet straight into Aave V4 or a Morpho vault on Arc. FlowFi has no contract in between, and only the agent's wallet can withdraw. Every answer carries the same warning: the rate changes and is not guaranteed, and losing part or all of a deposit is possible. Before a deposit is returned:

- only three large vaults are supported, and each one is checked onchain to be the USDC vault it should be
- a deposit can be at most 10% of the vault, and ten times the amount must be withdrawable at that moment. This is tried on the live vault
- approvals are for the exact amount, and the deposit is dry-run from the agent's wallet. It must be worth what goes in

Withdrawals are never refused for these reasons. If the vault has lent most of its money out, the answer says how much can leave now. The API is not needed to withdraw: [flowfi.finance](https://flowfi.finance) and the vault's own contract work too.

The API does not rank vaults, gives no advice and offers no borrowing.

## Next

- [Let your AI agent do the whole job](/use/ai-agent): ready to use with Codex, Claude Code and Cursor
- [Use FlowFi from ChatGPT or Claude](/use/ai-assistant): free, for people without an agent wallet
- [MCP server](/developers/mcp): the same API as tools for an AI assistant
- [API reference](/developers/api-reference): parameters and response fields
- [Code example](/developers/example): a complete paid request in TypeScript
- [Errors and limits](/developers/errors-and-limits)
- [Threat model](/technical/agent-api-security): what could go wrong and what stops it
