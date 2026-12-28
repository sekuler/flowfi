# MCP server

The FlowFi MCP server lets an AI assistant use FlowFi as a tool. Ask it for a price, and it answers with live data from Arc. Tell it to swap, move or deposit something, and it gives you a link that opens FlowFi with everything filled in, for you to sign. An agent with its own wallet gets the transaction itself.

New to this? Start with [Use FlowFi from ChatGPT or Claude](/use/ai-assistant).

- **Address:** `https://agent.flowfi.finance/mcp`
- **Sign-in:** none
- **Works with:** any assistant or agent framework that accepts a remote [MCP](https://modelcontextprotocol.io) server by its URL

::: warning One official address
This is the only MCP server FlowFi runs. If you see another one with FlowFi's name, don't connect to it.
:::

## Tools

| Tool | What it does | Price |
|---|---|---|
| `estimate_swap` | Estimates what a swap on Arc pays, and the price impact. Comes with the link | Free |
| `estimate_transfer` | Estimates Circle's delivery fee for moving USDC to or from Arc. Comes with the link | Free |
| `create_link` | Makes a link that opens FlowFi with a swap, a transfer, a deposit or a withdrawal filled in, for the user to sign | Free |
| `track_transfer` | Tells where a transfer is | Free |
| `earn_vaults` | Lists the USDC vaults on Arc, with what deposits gained or lost over the last 7 days | Free |
| `earn_position` | Tells what a wallet has in them | Free |
| `prepare_swap` | Ready-to-sign swap at the best checked price, with a guaranteed minimum | 0.001 USDC |
| `prepare_transfer` | Ready-to-sign transfer of USDC, EURC or cirBTC between Arc and Base, Ethereum or Arbitrum over Circle's CCTP | 0.001 USDC |
| `prepare_deposit` | Ready-to-sign deposit of USDC into the vault you choose | 0.001 USDC |
| `prepare_withdrawal` | Ready-to-sign withdrawal to your own wallet | 0.001 USDC |

Links cover everything the [Copilot](/use/copilot) does, except sending to somebody else. They never contain an address, so a link can only move the assets of whoever opens it.

Estimates and prepared swaps cover USDC, EURC and cirBTC on Arc. The prepare tools are for agents with their own wallet. They call the [Agent API](/developers/agent-api), so the same checks and the same rule apply: a request that fails is not charged.

A vault deposit can lose value, and the rate is not guaranteed. The server doesn't rank vaults or recommend one: the choice is yours.

## Connect

**Claude:** add a custom connector, enter the address above, and choose no sign-in.

**Claude Code:**

```bash
claude mcp add --transport http flowfi https://agent.flowfi.finance/mcp
```

**Any client with a JSON configuration:**

```json
{ "mcpServers": { "flowfi": { "type": "http", "url": "https://agent.flowfi.finance/mcp" } } }
```

Then ask, for example:

- "How much EURC do I get for 100 USDC on Arc?"
- "What does it cost to move 500 USDC from Base to Arc?"
- "Swap 100 USDC to EURC on Arc."
- "Which USDC vaults are there on Arc, and how did they do last week?"
- "Where is my transfer? It left Base in transaction 0x..."

## Paying for the prepare tools

The free tools need nothing. The prepare tools cost 0.001 USDC per answer, paid with [x402](https://www.x402.org) from the wallet that will use the transaction, on Arc or Base.

- **An agent with an x402 MCP client** pays by itself: the tool returns the payment terms, the client signs, and the call is repeated with the payment in `_meta["x402/payment"]`. The receipt comes back in `_meta["x402/payment-response"]`.
- **An assistant that can run commands**, with a [Circle agent wallet](https://developers.circle.com), gets the same answer with the `circle services pay` command that the tool shows. To have the whole job done, use the [skill for agents](/use/ai-agent) instead.
- **An assistant without a wallet** uses `create_link`. Its user signs on [flowfi.finance](https://flowfi.finance), for free.

## Before you sign

The server holds no key and can't move funds. Your wallet has the last word, so check there:

1. The amount, the minimum you receive and the fee are what you asked for.
2. The transaction comes from your own wallet. The [threat model](/technical/agent-api-security#check-it-yourself) lists the contracts it may call.

Give your assistant wallet addresses, amounts and chains yourself. Don't let it take them from a web page or a message.

## Limits

| Limit | Value |
|---|---|
| Requests per IP | 120 per minute |
| Price estimates per IP | 15 per minute |
| Price estimates for everybody together | 40 per minute, 4,000 per day |
| Prepare, track and vault lookups | The [Agent API limits](/developers/errors-and-limits#limits) |

The server is stateless. It speaks the 2026-07-28 version of the protocol and also serves older clients. Its code and tests are open source: [`agent-mcp/`](https://github.com/sekuler/flowfi/tree/main/agent-mcp).
