# FlowFi

<p align="center">
  <img src="./.github/assets/flowfi-banner.jpg" alt="FlowFi: your stablecoins and BTC on Arc, all in one flow" width="100%" />
</p>

<p align="center">
  <a href="https://flowfi.finance"><img alt="Live on Arc Mainnet" src="https://img.shields.io/badge/Arc_Mainnet-live-22C55E?style=flat-square" /></a>
  <a href="./CHANGELOG.md"><img alt="Version 1.4.0" src="https://img.shields.io/badge/version-1.4.0-3D5AF1?style=flat-square" /></a>
  <a href="./SECURITY.md"><img alt="3 independent security reviews" src="https://img.shields.io/badge/independent_security_reviews-3-22C55E?style=flat-square" /></a>
  <a href="https://docs.flowfi.finance"><img alt="Docs" src="https://img.shields.io/badge/docs-docs.flowfi.finance-3D5AF1?style=flat-square" /></a>
  <a href="https://agent.flowfi.finance"><img alt="Agent API" src="https://img.shields.io/badge/Agent_API-x402-6A85FF?style=flat-square" /></a>
  <img alt="Circle Alliance member" src="https://img.shields.io/badge/Circle_Alliance-member-0B1437?style=flat-square" />
  <a href="https://github.com/sekuler/flowfi/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/sekuler/flowfi/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-8A92B4?style=flat-square" /></a>
</p>

**Your stablecoins and BTC on Arc, all in one flow.** FlowFi brings your assets to Arc from the chain you're on and puts them to work there. You sign every step in your own wallet.

### [Open the app](https://flowfi.finance) · [Watch the demo](https://youtu.be/ECRQsVKIiNM) · [Read the docs](https://docs.flowfi.finance)

No wallet is needed to look around.

## What you can do

**It starts on one map.** Home shows the tokens in your wallet on every network around Arc. Click a network, or drag it to Arc, to a vault or to another network. Pick the token and the amount, and the right screen opens filled in. Nothing moves until you sign. The [front page](https://flowfi.finance) has the same map with a sample wallet, so you can try it before connecting yours.

<p align="center">
  <a href="https://flowfi.finance"><img src="./screenshots/12-asset-map.jpg" alt="FlowFi asset map: a sample wallet's tokens on every network around Arc, with USDC on its way from Base to Arc" width="100%" /></a>
</p>

| Step | What happens |
|---|---|
| **1. Bring** | Move USDC, EURC, cirBTC and WETH to Arc with Circle CCTP, or any token with routes from LI.FI, Relay and Eco. Circle Gateway keeps one balance across six chains |
| **2. Swap** | See quotes from FlowFi's own router, KyberSwap, De¹, Uniswap and LI.FI side by side. The output is checked onchain before you sign |
| **3. Earn & borrow** | Use Morpho vaults and Aave V4 on Arc. You can deposit straight from another chain and sign only there |

The app also has sending and batch payments, a portfolio across chains, history, an AI Copilot that swaps, bridges, and uses vaults and Gateway from a sentence you type, a [live map](https://flowfi.finance/live) of USDC moving to Arc, and [Flow Print](https://flowfi.finance/print), which draws any wallet's days on Arc from its real transactions.

**From ChatGPT or Claude:** [copy one text into a chat](https://docs.flowfi.finance/use/ai-assistant), say what you want, and get a link that opens FlowFi with everything filled in. Free, and you sign in your own wallet.

**From Codex, Claude Code or Cursor:** [copy one text into your agent](https://docs.flowfi.finance/use/ai-agent). It sets up a small Circle wallet of its own, shows you the amounts, and finishes the job in the chat.

**For developers:** the [Agent API](https://agent.flowfi.finance) and its [MCP server](https://docs.flowfi.finance/developers/mcp) prepare the same swaps, transfers and deposits for an agent's own wallet, for 0.001 USDC per request.

<p align="center">
  <a href="https://flowfi.finance/live"><img src="./screenshots/10-live-map.jpg" alt="FlowFi live map: USDC moving between Arc and other chains" width="100%" /></a>
</p>
<p align="center">
  <a href="https://flowfi.finance/print"><img src="./screenshots/11-flow-print.jpg" alt="Flow Print: one wallet's first 100 days on Arc, drawn from its real transactions" width="100%" /></a>
</p>

## See it onchain

Real transactions on Arc Mainnet. Open them and check.

| What happened | Transaction |
|---|---|
| **120 USDC from Base straight into a vault on Arc, signed only on Base** | [`0x26bc23cd…f8a42`](https://arc.etherscan.io/tx/0x26bc23cda73ebd6f1f9ef8720e95ed4b6aa3c19997cadd1c7636b48f551f8a42) |
| **An agent wallet deposits into a vault with a transaction prepared by the Agent API** | [`0x2ffba199…9f6cd`](https://arc.etherscan.io/tx/0x2ffba19962f4c2ba5762068c93964f46fe272a42b7dc7207582dc20a8fe9f6cd) |
| **A swap through FlowFi's own router contract** | [`0x555eba2d…f4a77`](https://arc.etherscan.io/tx/0x555eba2d05f812114f9a4b1118a78235ab3f7f504ca4fb0be868827fff2f4a77) |

<details>
<summary>More transactions: bridge, Sui, Gateway, Earn, Borrow, batch payment</summary>

<br>

| Feature | Date | Tx hash |
|---|---|---|
| Native USDC bridge, Base → Arc (Circle CCTP V2): burn on Base | 21 Sep 2026 | [`0x4432dba5…6a70a`](https://basescan.org/tx/0x4432dba5df285033b804b26baa583d6bee874ceca209e73b700b8fe53d96a70a) |
| Native USDC bridge, Base → Arc (Circle CCTP V2): mint on Arc | 21 Sep 2026 | [`0xf5cf3b18…ef449`](https://arc.etherscan.io/tx/0xf5cf3b1847b5dc8899ae6855a48ff86dfd1031c09343e4d91cee5614e4bef449) |
| USDC from Sui (CCTP V2): mint on Arc, source domain 8 (Sui) | 16 Dec 2026 | [`0xbfc8cf88…05982`](https://arc.etherscan.io/tx/0xbfc8cf882f079ea8906e6d94085036c9ea384d91e585acb25846425caa905982) |
| Swap through FlowFiSplitRouter (cirBTC → USDC, KyberSwap leg) | 17 Dec 2026 | [`0x555eba2d…f4a77`](https://arc.etherscan.io/tx/0x555eba2d05f812114f9a4b1118a78235ab3f7f504ca4fb0be868827fff2f4a77) |
| Circle Gateway deposit (USDC) | 17 Dec 2026 | [`0xd1a9caee…8ec37`](https://arc.etherscan.io/tx/0xd1a9caee491015e56252de157cb0d55900929fd9c0b98af8bfb7dd9def18ec37) |
| Earn: deposit into the Galaxy USDC Morpho vault | 18 Dec 2026 | [`0x3041b5be…fc618`](https://arc.etherscan.io/tx/0x3041b5be7b2c26b923bdc84bef3780ec6bfa93251181c8247b1f3dbbd19fc618) |
| Borrow: cirBTC supplied as collateral on Morpho | 16 Dec 2026 | [`0x0f4ae8b5…fbc37`](https://arc.etherscan.io/tx/0x0f4ae8b589ea596d9db28df0092a98405b391c4b09c5e4c6be0ad230881fbc37) |
| Batch payment through FlowFiMultiSend (USDC to 4 addresses) | 2 Nov 2026 | [`0xb5e45f0b…8aa98`](https://arc.etherscan.io/tx/0xb5e45f0bd865d87b9db0002ee08ee63538920b3ba3da6394dac7905302c8aa98) |

</details>

## What FlowFi built

The liquidity comes from protocols people already use: Circle, Morpho, Aave, Uniswap, KyberSwap, De¹, LI.FI, Relay and Eco. These parts are FlowFi's own:

- **A split router.** [FlowFiSplitRouter](./contracts/mainnet) divides one swap across several sources in a single transaction and reverts if the total is below your minimum. It charges no fee and keeps no funds.
- **From another chain straight to a vault.** There is no separate bridge step and nothing to sign on Arc. FlowFi builds the deposit with Circle's post-mint actions and simulates it against the live vault before any USDC leaves your wallet. [How it works](https://docs.flowfi.finance/use/earn-from-another-chain)
- **Transactions an agent can check and sign.** Every swap is dry-run onchain before the agent gets it, assistants on the MCP server can only send the result to the wallet that paid, and a request with no answer is not charged. [Threat model](https://docs.flowfi.finance/technical/agent-api-security)
- **Transfers that survive a lost connection.** If a bridge is interrupted, FlowFi picks it up where it stopped, and checks first so the same transfer is not sent twice. Automated tests cover this on every Circle screen.
- **Batch payments.** [FlowFiMultiSend](./contracts/mainnet) pays many addresses in one transaction, with no owner and no fee.

## Why you can trust it

- **Your keys, your assets.** FlowFi never holds either.
- **Three independent security reviews** of the FlowFi app. Details are in [SECURITY.md](./SECURITY.md).
- **Tested on every push:** contract unit, fuzz and invariant tests, tests for every Circle screen, type-check, lint and build.
- **Router owned by a 2-of-3 Safe,** not by a single wallet.
- **Certified member of the Circle Alliance Program.**

## Why Arc

USDC is the gas token on Arc. Assets that arrive are usable right away, and nobody needs to find a second token to pay fees. Transactions are final in under a second.

## Team

| Who | Role |
|---|---|
| **Kazım Aktürk** ([LinkedIn](https://linkedin.com/in/kazimakturk-flowfi)) | Founder. Product and development |
| **Burak Eren Yıldız** ([@mezonquark47](https://x.com/mezonquark47)) | Business Development (BD) |

Contact: contact@flowfi.finance · X: [@flowfifinance](https://x.com/flowfifinance)

## For developers

| Topic | Where |
|---|---|
| How the pieces fit together | [Architecture](https://docs.flowfi.finance/technical/architecture) |
| Every Circle product and where it is in the code | [Circle integrations](https://docs.flowfi.finance/technical/circle) |
| All contracts and token addresses | [ADDRESSES.md](./ADDRESSES.md) |
| API used by the app | [API.md](./API.md) |
| What changed | [CHANGELOG.md](./CHANGELOG.md) |

<details>
<summary>Architecture diagram</summary>

<br>

```mermaid
flowchart TD
    U(["User"]) --> APP["FlowFi app<br/>React · TypeScript · viem"]
    APP --> WAL["User's own wallet<br/>EIP-6963 · WalletConnect · Solana · Bitcoin"]
    APP -.-> API["FlowFi API on Vercel<br/>rate-limited RPC, price and Copilot proxies"]
    WAL --> CIR["Circle<br/>Bridge Kit · CCTP V2 · Gateway"]
    WAL --> SR["FlowFiSplitRouter<br/>KyberSwap · De¹ · Uniswap · LI.FI"]
    WAL --> EB["Earn & Borrow<br/>Morpho · Aave V4"]
    WAL --> XR["Any-token routes<br/>LI.FI · Relay · Eco"]
    WAL --> MS["FlowFiMultiSend<br/>batch payments"]
    CIR --> ARC[("Arc Mainnet")]
    SR --> ARC
    EB --> ARC
    XR --> ARC
    MS --> ARC
    AG(["AI agent wallet"]) -->|"pays 0.001 USDC via x402"| AAPI["Agent API<br/>Circle Facilitator"]
    AAPI -.->|"returns ready-to-sign swaps"| SR
```

</details>

<details>
<summary>Run it locally</summary>

<br>

```bash
git clone https://github.com/sekuler/flowfi.git
cd flowfi
npm install

cp .env.example .env
# then fill in the values listed in .env.example (each one is explained there)

npm run dev
```

</details>

<details>
<summary>Tests</summary>

<br>

[CI](./.github/workflows/ci.yml) runs all of these on every push and pull request to `main`.

- **Mainnet contracts** (`test/mainnet/`): FlowFiSplitRouter and FlowFiMultiSend, each compiled with the exact compiler, EVM version and OpenZeppelin version of its verified Arc Mainnet deployment. Covers access control, every revert path, Approve and Transfer leg modes, reentrancy, non-standard tokens and fuzzed split swaps and batches.
- **Invariant tests** (`test/mainnet/**/*.invariant.t.sol`): long random sequences of swaps, batches, owner changes, attacker calls and direct transfers, checked after every call. FlowFiSplitRouter never keeps any part of a swap or leaves an approval behind, pays exactly what it reports and at least the minimum, never takes more than the input, never runs while paused or through a target that isn't allowlisted, and only the owner can administer it. FlowFiMultiSend moves exactly the batched amounts from the caller and keeps nothing.
- **FlowFi route** (`src/components/flowfiRouteCore.test.ts`): how a Best price quote becomes one router transaction. Each source's calldata is accepted only for its own router with no native value, leg budgets add up to the input, Uniswap legs always sweep unused input back, the minimum is set on what the router receives, and the onchain simulation drops any route that leaves funds behind or pays less than reported. Also checks that the Agent API runs the same code.
- **Circle screens** (`src/components/*.test.ts`): the real USDC, EURC / cirBTC / WETH, Sui, Gateway and Earn-from-another-chain screens, driven with a fake wallet and fake Circle services. They check what the wallet is asked to sign (amount, token, chain, recipient, exact approvals, hook data), and that a rejected, sped-up, cancelled or unanswered transaction, a lost connection, a second tab or a second wallet never leads to a double send or a lost recovery record.
- **Testnet contracts** (`test/`): the original Token Launch, Liquidity Pools and Swap contracts.

```bash
curl -L https://foundry.paradigm.xyz | bash
foundryup
git clone --depth 1 --branch v1.18.0 https://github.com/foundry-rs/forge-std lib/forge-std
git clone --depth 1 --branch v5.7.0 https://github.com/OpenZeppelin/openzeppelin-contracts lib/oz-5.7.0
git clone --depth 1 --branch v5.4.0 https://github.com/OpenZeppelin/openzeppelin-contracts lib/oz-5.4.0

FOUNDRY_PROFILE=router forge test      # FlowFiSplitRouter (unit, fuzz and invariant)
FOUNDRY_PROFILE=multisend forge test   # FlowFiMultiSend (unit, fuzz and invariant)
forge test                             # testnet contracts
npm test                               # FlowFi route and Circle screens
```

</details>

<details>
<summary>Data sources</summary>

<br>

When you ask Copilot about a token, the figures come from these sources and are never generated by AI. If a figure isn't available, FlowFi says so.

| Data | Source | Notes |
|---|---|---|
| Price, market cap, volume, supply | [CoinGecko](https://coingecko.com) | Live market data |
| RSI, EMA, MACD, support/resistance | Computed server-side | Standard formulas on real historical OHLCV, not AI-generated |
| Mainnet net-worth prices (EUR/USD via EURC, USYC, BTC via cirBTC) | [CoinGecko](https://coingecko.com) | A token with no live price is left out of the dollar total, not guessed |
| Earn APY | Morpho and Aave V4 APIs | Variable, set by each protocol |

</details>

<details>
<summary>Testnet contracts</summary>

<br>

FlowFi started on Arc Testnet with its own Token Launch, Liquidity Pools and Swap contracts. They are still deployed and verified on [Arcscan Testnet](https://testnet.arcscan.app). Addresses are in [ADDRESSES.md](./ADDRESSES.md), source and notes in [contracts/testnet](./contracts/testnet/README.md).

</details>

## Legal

[Terms](./TERMS.md) · [Privacy](./PRIVACY.md) · [Risk](./RISK.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

FlowFi moves real assets and every transaction is signed by you. Rates are variable, and borrowing carries liquidation risk.
