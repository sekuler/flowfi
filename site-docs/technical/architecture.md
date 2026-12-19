# Architecture

FlowFi is a web app that prepares transactions for your wallet to sign. Most features call contracts that were already live on Arc and other chains. FlowFi's own servers fetch quotes and data and keep API keys away from the browser. They never hold user funds or keys.

```mermaid
flowchart TB
    App["FlowFi app in your browser"]
    Srv["FlowFi servers: quotes, prices, API keys"]
    Prov["Providers: Circle, DEXs, Morpho, Aave"]
    Wal["Your wallet"]
    Arc["Contracts on Arc and other chains"]
    App -- "asks for quotes and data" --> Srv
    Srv --> Prov
    App -- "checked transaction" --> Wal
    Wal -- "you sign" --> Arc
```

## Principles

**You sign everything.** FlowFi builds a transaction, checks it, and hands it to your wallet. There is no FlowFi account, no deposit into FlowFi and no signing authority over any wallet.

**Check before signing.** Swap output is checked onchain before your wallet opens. Batch payments, borrows and repayments are simulated first. Vault assets are verified onchain before every deposit. If a check fails, the wallet never opens.

**Use proven contracts.** Bridging and Gateway use Circle's contracts. Earn & Borrow use Morpho and Aave. Swaps go through established DEX routers. FlowFi wrote only two small contracts on Arc Mainnet, both without custody and without fees. See [Contract addresses](/technical/contract-addresses).

**Real data only.** Prices, rates and balances come from the chain or from the provider's API. When a number isn't available, FlowFi leaves it out instead of guessing.

## Components

| Part | Runs on | Role |
|---|---|---|
| App | Vercel | The interface. Builds and checks transactions in the browser |
| API proxy | Vercel functions | Adds API keys server-side, rate-limits every endpoint, allowlists RPC methods and explorer queries |
| Agent API | FlowFi server | Paid quotes and swaps for AI agents over x402 |
| RPC | Alchemy, with Arc's public RPC as fallback | Reads and simulations on Arc Mainnet |

## Stack

- **Frontend:** React, TypeScript, Vite, [viem](https://viem.sh)
- **Circle:** Bridge Kit, Unified Balance Kit, CCTP V2 (including Sui), Forwarding Service, Gateway, CCTP post-mint actions, Facilitator Service (x402), viem adapter
- **Routing:** KyberSwap, De¹, Uniswap, LI.FI, Relay, Eco, and FlowFiSplitRouter
- **Earn & Borrow:** Morpho Blue, Morpho vaults (ERC-4626), Aave V4
- **Contracts:** Solidity, OpenZeppelin, Foundry
