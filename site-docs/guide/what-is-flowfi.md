# What is FlowFi

FlowFi is a DeFi app for stablecoins and BTC on Arc, live on Arc Mainnet at [flowfi.finance](https://flowfi.finance).

You can bring USDC, EURC and cirBTC onto Arc with Circle's own infrastructure, keep one balance across several chains with Circle Gateway, swap at the best price available on Arc, and deposit or borrow on Morpho and Aave V4. Every transaction is signed in your own wallet. FlowFi never holds your assets or your keys.

FlowFi is a certified member of the Circle Alliance Program.

## What you can do

| Feature | In short |
|---|---|
| [Swap](/use/swap) | Best price on Arc across KyberSwap, De¹, Uniswap and LI.FI. FlowFi Swap takes any token across chains |
| [Bridge](/use/bridge) | Native USDC from 18 chains, EURC, cirBTC and WETH with Circle Bridge Kit, USDC from Sui, and any token through LI.FI, Relay and Eco |
| [Gateway](/use/gateway) | One balance for USDC, EURC and cirBTC across six chains, sendable in seconds |
| [Earn](/use/earn) | Morpho vaults and the Aave V4 USDC market, compared side by side |
| [Earn from another chain](/use/earn-from-another-chain) | Deposit USDC from Base, Ethereum or another chain straight into an Arc vault |
| [Borrow](/use/borrow) | Borrow USDC or EURC against cirBTC on Morpho, or USDC against EURC on Aave V4 |
| [Send and batch payments](/use/send) | Send any token on Arc, request a payment with a link, or pay many addresses in one transaction |
| [Portfolio and history](/use/portfolio) | Net worth on Arc and other chains, including DeFi positions, and your latest transactions |
| [Live map](/use/live-map) | USDC moving between Arc and other chains over Circle CCTP, replayed for the last 24 hours and then live |
| [Flow Print](/use/flow-print) | A wallet's days on Arc as one drawing, made from its real transactions |
| [Copilot](/use/copilot) | Type a swap, a bridge, a vault deposit or a Gateway transfer and confirm it right in the chat, or ask a question |
| [Agent API](/developers/agent-api) | Swap prices, swaps, transfers over Circle CCTP and vault deposits for AI agents, paid per request with x402 |

## Why Arc

USDC is the gas token on Arc. When USDC arrives on Arc, it is ready to use right away: the same USDC pays for the transaction. Nobody has to buy ETH or another gas token first, which removes the step where most newcomers get stuck.

Arc also confirms transactions with deterministic finality in under a second, so a swap or a deposit is final as soon as it lands.

FlowFi is built around that: bridging, Gateway, swaps and Earn & Borrow all settle on the same native USDC rail, and the Morpho and Aave markets FlowFi uses live on Arc itself.

## How FlowFi is built

Most of what FlowFi does runs on contracts that were already live and widely used: Circle for bridging and Gateway, Morpho and Aave for Earn & Borrow, and KyberSwap, De¹, Uniswap, LI.FI, Relay and Eco for routing. FlowFi adds two small contracts of its own on Arc Mainnet:

- **FlowFiSplitRouter** splits one swap across up to four sources in a single transaction and checks the total output onchain.
- **FlowFiMultiSend** pays many addresses in one transaction.

Neither contract holds user funds between transactions, and FlowFi charges no fee through either of them. See [Swap routing](/technical/swap-routing), [Security](/technical/security) and [Contract addresses](/technical/contract-addresses).

## Links

- App: [flowfi.finance](https://flowfi.finance)
- Agent API: [agent.flowfi.finance](https://agent.flowfi.finance)
- X: [@flowfifinance](https://x.com/flowfifinance)
- Source code: [github.com/sekuler/flowfi](https://github.com/sekuler/flowfi)
- Contact: [contact@flowfi.finance](mailto:contact@flowfi.finance)
