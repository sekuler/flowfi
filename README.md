# FlowFi

<p align="center">
  <img src="./.github/assets/flowfi-banner.jpg" alt="FlowFi: your stablecoins and BTC on Arc, all in one flow" width="100%" />
</p>

<p align="center">
  <a href="https://flowfi.finance"><img alt="Live on Arc Mainnet" src="https://img.shields.io/badge/Arc_Mainnet-live-22C55E?style=flat-square" /></a>
  <a href="./CHANGELOG.md"><img alt="Version 1.1.1" src="https://img.shields.io/badge/version-1.1.1-3D5AF1?style=flat-square" /></a>
  <a href="./SECURITY.md"><img alt="3 independent security reviews" src="https://img.shields.io/badge/independent_security_reviews-3-22C55E?style=flat-square" /></a>
  <a href="https://docs.flowfi.finance"><img alt="Docs" src="https://img.shields.io/badge/docs-docs.flowfi.finance-3D5AF1?style=flat-square" /></a>
  <a href="https://agent.flowfi.finance"><img alt="Agent API" src="https://img.shields.io/badge/Agent_API-x402-6A85FF?style=flat-square" /></a>
  <img alt="Circle Alliance member" src="https://img.shields.io/badge/Circle_Alliance-member-0B1437?style=flat-square" />
  <a href="https://github.com/sekuler/flowfi/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/sekuler/flowfi/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-8A92B4?style=flat-square" /></a>
</p>

**Your stablecoins and BTC on Arc, all in one flow.**

FlowFi is a complete DeFi home for Arc, live on **Arc Mainnet**. Bring USDC, EURC and cirBTC onto Arc with Circle's own infrastructure, keep one balance across six chains with Circle Gateway, swap at the best price across leading liquidity sources, and put your assets to work with Earn & Borrow on Morpho and Aave V4. Every step is signed in your own wallet.

**App:** [flowfi.finance](https://flowfi.finance) · **Docs:** [docs.flowfi.finance](https://docs.flowfi.finance) · **Agent API:** [agent.flowfi.finance](https://agent.flowfi.finance) · **Technical walkthrough:** [youtu.be/ECRQsVKIiNM](https://youtu.be/ECRQsVKIiNM) · **Demo:** [youtu.be/Icu8qTiYMqw](https://youtu.be/Icu8qTiYMqw) · **Contracts:** [all addresses](./ADDRESSES.md) · **Changelog:** [v1.1.1](./CHANGELOG.md)

- **Certified member of the Circle Alliance Program**
- **Three independent security reviews**
- **Self-custodial by design:** FlowFi never holds your assets or your keys
- Built and maintained by the **FlowFi team**


| Feature | What it does |
|---|---|
| **Circle Bridge Kit** | Native USDC, EURC, cirBTC and WETH to Arc. With Circle's Forwarding Service, Circle completes the mint on Arc, so no Arc gas is needed |
| **USDC from Sui** | Native USDC from Sui to Arc over CCTP V2: burned on Sui, minted on Arc with Circle's attestation |
| **Circle Gateway** | One balance for USDC, EURC and cirBTC across Arc, Base, Ethereum, Arbitrum, Avalanche and World Chain, sendable to any of them (and to Solana) in seconds. Built on Circle's Unified Balance Kit |
| **Swap** | Best price on Arc across FlowFi's own split router, KyberSwap, De¹, Uniswap and LI.FI, with the output checked onchain before you sign. FlowFi Swap takes any token across chains, with routes from LI.FI, Relay and Eco |
| **Earn & Borrow** | Curated Morpho vaults and the Aave V4 USDC market, compared side by side; deposit USDC from another chain straight into a Morpho vault with one signature; borrow USDC or EURC against cirBTC on Morpho, or USDC against EURC on Aave V4 |
| **Send & batch payments** | Send any token on Arc, or pay many addresses at once in a single transaction |
| **Multi-chain portfolio** | FlowFi shows your net worth on Arc and other chains, including DeFi positions |
| **Live map** | Native USDC moving between Arc and other chains over Circle CCTP, read from Circle's contracts on Arc. Replays the last 24 hours in a minute, then follows new transfers live. Open to everyone at [flowfi.finance/live](https://flowfi.finance/live), no wallet needed |
| **AI Copilot** | Tell Copilot what you want to do and it opens the right screen with your tokens and amount already filled in. You just review and confirm. Ask about any token for its price, trend and unlock schedule |
| **Agent API** | Best swap price on Arc for AI agents, paid per request in USDC on Arc or Base via x402 and settled by Circle's Facilitator Service |

---

## Built to be trusted

Security is part of every FlowFi feature, not an afterthought.

- **Independently reviewed.** The FlowFi app has been through three independent security reviews.
- **Your keys, your assets.** Every transaction is signed in the user's own wallet. FlowFi never takes custody and has no signing authority over any user wallet.
- **Proven infrastructure.** Bridge, swap, Gateway and Earn & Borrow run on established, already-live contracts from Circle, Morpho, Aave, KyberSwap, De¹, Uniswap, LI.FI, Relay and Eco.
- **Minimal FlowFi contracts.** FlowFiSplitRouter splits one swap across several sources in a single transaction and checks the total output onchain; FlowFiMultiSend sends batch payments. Neither charges a fee or holds user funds between transactions. Both are verified on the Arc explorer and covered by Foundry tests, including fuzz tests, compiled with the exact settings of the deployed bytecode.
- **Checked before you sign.** Swap output is verified onchain, batch payments and borrows are simulated before the wallet opens, and new borrows are capped at 70% LTV, well below the 86% liquidation threshold.
- **Wallet protection.** When a wallet connects, FlowFi warns if the address has an EIP-7702 delegation to an unknown contract.
- **Hardened backend.** API keys live only on the server, every endpoint is rate-limited, RPC and explorer queries go through strict allowlists, and the site ships with a Content Security Policy and HSTS.
- **Continuous checks.** CI runs the mainnet and testnet contract tests (unit, fuzz and invariant), the FlowFi route's unit tests, type-check, lint and build on every push; CodeQL code scanning, secret scanning and Dependabot alerts are enabled on the repository.

Full details are in [`SECURITY.md`](./SECURITY.md).

---

## Live on Arc Mainnet

<details>
<summary><b>Full feature list</b>: what each screen does, in detail</summary>

| Feature | What it does |
|---|---|
| **Home** | Net worth in dollars, the assets held (USDC, EURC, USYC, cirBTC), quick actions for Add funds / Send / Swap / Bridge, a Trending on Arc token list that opens Swap, an "Ask your wallet" Copilot, and recent activity in plain language |
| **Send** | Send any token on Arc to another address, signed by the user's own wallet, or share a payment request as a link or QR code |
| **Batch payment** | Pay many addresses with USDC, EURC or cirBTC in a single transaction through FlowFiMultiSend. The call is simulated before the wallet opens |
| **Bridge: Native USDC** | Circle Bridge Kit (CCTP V2) with Circle's Forwarding Service, from 18 source chains. The user signs only on the source chain; Circle mints native USDC on Arc, so no Arc gas is needed. A transfer interrupted after the burn resumes safely without burning twice (`MessageTransmitterV2.usedNonces` is checked before any manual mint) |
| **Bridge: EURC, cirBTC & WETH** | Circle Bridge Kit: native burn-and-mint, no wrapped tokens. EURC from Ethereum, Base, Avalanche, World Chain and Ink; cirBTC and WETH from Ethereum |
| **Bridge: USDC from Sui** | Native USDC from Sui to Arc over CCTP V2: `deposit_for_burn` on Sui, `receiveMessage` on Arc with Circle's attestation |
| **Bridge: Any token** | Any asset onto or off Arc, with routes from LI.FI, Relay and Eco compared in one list. Supports EVM wallets plus Solana and Bitcoin wallets (Backpack, Phantom, Xverse) |
| **Swap** | Best price on Arc: quotes from FlowFi's own split router (FlowFiSplitRouter), KyberSwap, De¹, Uniswap and LI.FI are compared and the best output is picked, checked onchain before signing. FlowFi Swap handles any token across chains, with routes from LI.FI, Relay and Eco compared in one list |
| **Earn** | USDC: Morpho vaults (Bitwise Premium RWA, Galaxy, Keyrock Prime) and the Aave V4 USDC market. EURC: Morpho vaults (Steakhouse Prime, Gauntlet EURC Prime). Live APY, deposits and withdrawable amount, compared side by side. USDC Morpho vaults also take deposits straight from another CCTP chain (Base, Ethereum, Arbitrum and more) with one signature on that chain, through Circle's CCTP post-mint actions; no separate bridge step and no USDC on Arc needed first |
| **Borrow** | Borrow USDC or EURC against cirBTC on Morpho Blue markets on Arc. Markets liquidate at 86% LTV; FlowFi caps new borrows and collateral withdrawals at 70% and shows live LTV, liquidation price and borrow rate. Every call is simulated before the wallet opens. USDC can also be borrowed against EURC on the Aave V4 Forex market, with a live health factor |
| **Gateway** | One balance for USDC, EURC and cirBTC. Deposit on Arc, Base, Ethereum, Arbitrum, Avalanche or World Chain, then Send or Withdraw to any of them (or to Solana) in seconds with Circle's Forwarding Service, so no gas is needed on the destination. Built on Circle's Unified Balance Kit |
| **Dashboard** | Net worth across Arc and other chains, live balances, portfolio split, activity mix and recent activity on every chain. Arc data is read directly from the chain; assets and DeFi positions on other chains open as a per-chain list under "Other chains". Spam tokens are hidden and loans are subtracted from the total |
| **History** | Every transaction and token transfer on the address, on Arc and on other chains, including ones made in other apps, with amounts, status and a link to each chain's explorer |
| **AI Copilot** | Tell it what you want to do in plain language and it opens Swap or Bridge with your tokens and amount already filled in, so all that's left is to review and confirm in your own wallet. It also answers questions about your balances and activity, and about any token's price, trend and unlock schedule (see [Data sources](#data-sources)). The final confirmation is always yours |
| **Agent API** | [agent.flowfi.finance](https://agent.flowfi.finance): AI agents get the best swap price on Arc (`/v1/quote`) a ready-to-sign swap (`/v1/swap`), a transfer to or from Arc over CCTP (`/v1/bridge`), or a deposit into a large USDC vault on Arc (`/v1/earn`), all for their own wallet, for 0.01 USDC per request, paid with x402 in USDC on Arc or Base and settled by Circle's Facilitator Service. Every swap is dry-run onchain before it is returned, and an agent is not charged when no route exists. FlowFi never holds the agent's funds or keys. AI assistants can use the same API as tools through the MCP server at `https://agent.flowfi.finance/mcp` |

The net-worth chart and 7-day change are drawn from daily snapshots saved in the user's own browser, not on a FlowFi server. USD values for EURC, USYC and cirBTC use live prices; a token without a live price is left out of the dollar total rather than guessed.

</details>

### Circle integration in the code

| Circle product | Where |
|---|---|
| Packages | `package.json`: `@circle-fin/adapter-viem-v2`, `@circle-fin/bridge-kit`, `@circle-fin/unified-balance-kit` |
| Wallet adapter for the kits | `src/kitAdapter.ts` |
| Bridge Kit + Forwarding Service (USDC) | `src/components/NativeCctpBridge.tsx` |
| Bridge Kit (EURC, cirBTC, WETH) | `src/components/NativeEurcBridge.tsx` |
| Unified Balance Kit (Gateway) | `src/components/GatewayMainnet.tsx` |
| CCTP V2 (Sui → Arc) | `src/components/SuiCctpBridge.tsx` |
| CCTP post-mint actions (Earn from another chain) | `src/crossChainEarn.ts`, `src/components/CrossChainEarnDeposit.tsx` |
| Facilitator Service (x402 payments for the Agent API) | `agent-api/server.mjs` |

### Mainnet contracts FlowFi reads or calls

| Contract | Address / market ID |
|---|---|
| FlowFiSplitRouter *(FlowFi's own; split swaps, no fee, holds no user funds, owned by a 2-of-3 Safe; source in [`contracts/mainnet/`](./contracts/mainnet))* | [`0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6`](https://arc.etherscan.io/address/0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6) |
| FlowFi Owner Safe *(2-of-3 multisig, owner of FlowFiSplitRouter)* | [`0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0`](https://arc.etherscan.io/address/0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0) |
| FlowFiMultiSend *(FlowFi's own; no owner, no fee, holds no funds; source in [`contracts/mainnet/`](./contracts/mainnet))* | [`0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761`](https://arc.etherscan.io/address/0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761) |
| USDC *(Circle-official; ERC-20 interface, 6 decimals)* | [`0x3600000000000000000000000000000000000000`](https://arc.etherscan.io/address/0x3600000000000000000000000000000000000000) |
| EURC *(Circle-official)* | [`0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1`](https://arc.etherscan.io/address/0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1) |
| USYC *(Circle-official, 6 decimals)* | [`0x8a5D989Bbb96929F689B0200f435f53dA42bF490`](https://arc.etherscan.io/address/0x8a5D989Bbb96929F689B0200f435f53dA42bF490) |
| cirBTC *(Circle-official, 8 decimals)* | [`0x171A4217b86A807A64eB94757Db6849fb4bDbAA0`](https://arc.etherscan.io/address/0x171A4217b86A807A64eB94757Db6849fb4bDbAA0) |
| WETH *(18 decimals)* | [`0x128cC466B61f542da60c70e3aA11c10e19B84EDB`](https://arc.etherscan.io/address/0x128cC466B61f542da60c70e3aA11c10e19B84EDB) |
| CCTP V2 TokenMessengerV2 *(Circle-official)* | [`0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d`](https://arc.etherscan.io/address/0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d) |
| CCTP V2 MessageTransmitterV2 *(Circle-official)* | [`0x81D40F21F12A8F0E3252Bccb954D722d4c464B64`](https://arc.etherscan.io/address/0x81D40F21F12A8F0E3252Bccb954D722d4c464B64) |
| CCTP for non-USDC CrossChainTokenService *(Circle-official)* | [`0x431871229103b780868f8C6BB820cd16ECf942BC`](https://arc.etherscan.io/address/0x431871229103b780868f8C6BB820cd16ECf942BC) |
| Gateway Wallet *(Circle-official)* | [`0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`](https://arc.etherscan.io/address/0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE) |
| Gateway Minter *(Circle-official)* | [`0x2222222d7164433c4C09B0b0D809a9b52C04C205`](https://arc.etherscan.io/address/0x2222222d7164433c4C09B0b0D809a9b52C04C205) |
| GenericExecutor *(Circle-official; post-mint actions)* | [`0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7`](https://arc.etherscan.io/address/0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7) |
| DepositForHandler *(Circle-official; post-mint actions)* | [`0x16529813203f77E036576666336554a1210dce4D`](https://arc.etherscan.io/address/0x16529813203f77E036576666336554a1210dce4D) |
| Morpho Blue | [`0x34CD04070dD72b14E241112F6d83812Df5Af7fCD`](https://arc.etherscan.io/address/0x34CD04070dD72b14E241112F6d83812Df5Af7fCD) |
| Morpho market cirBTC / USDC (LLTV 86%) | `0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d` |
| Morpho market cirBTC / EURC (LLTV 86%) | `0x6ea1ea96a1cc671615f3a3bdf51481c5b79e362a8b634396e680d1070137daf4` |
| Galaxy USDC vault | [`0x8E357432CC12ff425c36432F312968aEb16112AF`](https://arc.etherscan.io/address/0x8E357432CC12ff425c36432F312968aEb16112AF) |
| Keyrock Prime USDC vault | [`0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123`](https://arc.etherscan.io/address/0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123) |
| Bitwise Premium RWA USDC vault | [`0x7610094B846657dCF166D59e42973db52c7015F9`](https://arc.etherscan.io/address/0x7610094B846657dCF166D59e42973db52c7015F9) |
| Steakhouse Prime EURC vault | [`0xbeef00be37BdE921BAE06fad223125BAB16c41D1`](https://arc.etherscan.io/address/0xbeef00be37BdE921BAE06fad223125BAB16c41D1) |
| Gauntlet EURC Prime vault | [`0x05863F54B05e96092069eF30c9Ca6060336e50B9`](https://arc.etherscan.io/address/0x05863F54B05e96092069eF30c9Ca6060336e50B9) |
| Aave V4 Main Spoke *(USDC market)* | [`0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d`](https://arc.etherscan.io/address/0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d) |
| Aave V4 Forex Spoke *(EURC collateral, USDC loan)* | [`0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB`](https://arc.etherscan.io/address/0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB) |
| Aave V4 Core Hub | [`0x17288dfc86205301064577b98B02b81017e6F79C`](https://arc.etherscan.io/address/0x17288dfc86205301064577b98B02b81017e6F79C) |

Morpho market parameters were verified onchain (`idToMarketParams`), and each vault's underlying asset is checked at runtime (`asset()`) before every deposit.

---

## Verified receipts: real transaction hashes

Every feature below has a real, successful mainnet transaction you can open on the explorer.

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

**Videos**
- [Technical walkthrough: Circle integrations in the code + live mainnet demo (Oct 2026)](https://youtu.be/ECRQsVKIiNM)
- [FlowFi on Arc Mainnet, full walkthrough (Sept 2026)](https://youtu.be/Icu8qTiYMqw)
- [Native USDC bridge (Base → Arc, CCTP V2 burn & mint)](https://youtu.be/j5hJ95oeA7E)
- [Any-token bridge (Base ETH → Arc USDC)](https://youtu.be/f4Luu0ic3ek)

---

## Why Arc?

FlowFi is designed around stablecoins, not speculation.

CCTP and Circle's products work on other EVM chains too. What makes Arc special is what happens after funds arrive: USDC is Arc's native gas asset, so cross-chain USDC is usable the moment it lands. Users never need ETH or any other gas token; the USDC they hold is both the asset they use and the network fee. That removes the biggest first-step barrier for people new to crypto.

FlowFi is built around that arrival point: bridging, swaps, Gateway and Earn & Borrow all settle through the same native-USDC rail, and the Morpho and Aave markets FlowFi uses live on Arc itself.

Arc also runs on Malachite, a consensus engine built for sub-second deterministic finality: once a transaction confirms, it's final.

---

## Architecture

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
    AG(["AI agent wallet"]) -->|"pays 0.01 USDC via x402"| AAPI["Agent API<br/>Circle Facilitator"]
    AAPI -.->|"returns ready-to-sign swaps"| SR
```

---

## Screenshots

| Screen | Preview |
|---|---|
| **Landing**<br>Connect a wallet or explore first | ![Landing](./screenshots/1-Landing.jpg) |
| **Home**<br>Net worth, assets, quick actions and recent activity | ![Home](./screenshots/2-Home.jpg) |
| **Bridge**<br>Native USDC, EURC, cirBTC & WETH via Circle Bridge Kit, USDC from Sui, any token with routes from LI.FI, Relay and Eco | ![Bridge](./screenshots/3-Bridge.jpg) |
| **Swap**<br>Best price across FlowFi's own split router, KyberSwap, De¹, Uniswap and LI.FI, plus FlowFi Swap for any token | ![Swap](./screenshots/4-Swap.jpg) |
| **Earn & Borrow**<br>Morpho vaults and Aave V4, borrow against cirBTC | ![Earn & Borrow](./screenshots/5-earn-borrow.jpg) |
| **Gateway**<br>One balance for USDC, EURC and cirBTC across six chains | ![Gateway](./screenshots/7-gateway.jpg) |
| **Dashboard**<br>Net worth, portfolio split, activity mix | ![Dashboard](./screenshots/8-dashboard.jpg) |
| **History**<br>Every transaction with status and explorer links | ![History](./screenshots/9-history.jpg) |

---

## Data sources

When you ask Copilot about a token, its market answer never uses AI-generated numbers. Every figure comes from a real source:

| Data | Source | Notes |
|---|---|---|
| Price, market cap, volume, supply | [CoinGecko](https://coingecko.com) | Live market data |
| RSI, EMA, MACD, support/resistance | Computed server-side | Standard formulas on real historical OHLCV, not AI-generated |
| Mainnet net-worth prices (EUR/USD via EURC, USYC, BTC via cirBTC) | [CoinGecko](https://coingecko.com) | A token with no live price is left out of the dollar total, not guessed |
| Earn APY | Morpho and Aave V4 APIs | Variable, set by each protocol |
| Token unlock/vesting schedules | Live data from the DropsTab API, with a curated fallback list cross-checked against [DeFiLlama](https://defillama.com) and official project docs | DropsTab is checked first |

If a data point isn't available from a real source, FlowFi says so rather than guessing.

---

## Tech stack

- **Frontend**: React, TypeScript, Vite
- **Chain interaction**: [viem](https://viem.sh)
- **Wallets**: EIP-6963 (MetaMask, Rabby, etc.), WalletConnect for mobile browsers, and Solana and Bitcoin wallets for cross-chain bridging
- **Circle**: Bridge Kit, Unified Balance Kit, CCTP V2 (incl. Sui), CCTP post-mint actions, Forwarding Service, Gateway, Facilitator Service (x402), viem adapter
- **Swap & bridge routing**: KyberSwap, De¹, Uniswap, LI.FI, Relay, Eco
- **Earn & Borrow**: Morpho Blue markets, Morpho vaults (ERC-4626) and Aave V4, called directly with viem
- **AI**: Claude (Anthropic), for plain-language answers and market analysis summaries (never for computing the underlying numbers)
- **RPC**: Alchemy for Arc Mainnet, with Arc's public RPC as fallback
- **Hosting**: Vercel; the Agent API runs on its own server

---

## Running locally

```bash
git clone https://github.com/sekuler/flowfi.git
cd flowfi
npm install

cp .env.example .env
# then fill in the values listed in .env.example (each one is explained there)

npm run dev
```

Mainnet features work locally against real Arc Mainnet the moment a browser wallet is connected, same as production.

---

## Roadmap

- [x] Circle Bridge Kit + Forwarding Service for USDC, EURC, cirBTC and WETH; USDC from Sui over CCTP V2
- [x] Circle Gateway for USDC, EURC and cirBTC across six chains
- [x] Best-price swaps, FlowFi Swap for any token, and Earn & Borrow on Morpho and Aave V4
- [x] Send and batch payments on Arc
- [x] Agent API for AI agents with x402 payments
- [ ] Android app with bridging, Gateway and Earn

---

<details>
<summary><b>Testnet contracts</b></summary>

<br>

FlowFi started on Arc Testnet with its own contracts (Token Launch, Liquidity Pools, Swap). They remain deployed and verified on [Arcscan Testnet](https://testnet.arcscan.app), and every `onlyOwner` one is owned by a 2-of-3 Safe multisig. Addresses are in [`ADDRESSES.md`](./ADDRESSES.md), source and notes in [`contracts/testnet/README.md`](./contracts/testnet/README.md).

</details>

## Tests

CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs every suite below, plus a frontend type-check, lint and build, on every push and pull request to `main`.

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

---

## Legal

- [`TERMS.md`](./TERMS.md): what you're agreeing to by using FlowFi
- [`PRIVACY.md`](./PRIVACY.md): what data is collected, by whom, and why
- [`RISK.md`](./RISK.md): what to know before using mainnet features
- [`SECURITY.md`](./SECURITY.md): independent security reviews, how FlowFi protects users, and how to report a vulnerability

These are also linked from the app itself (sidebar footer).

---

## Disclaimer

Arc Mainnet features move real USDC and other assets. Every transaction is signed by the user's own wallet, at the user's own discretion. Earn & Borrow use Morpho and Aave markets; rates are variable and borrowing carries liquidation risk. See [`TERMS.md`](./TERMS.md), [`PRIVACY.md`](./PRIVACY.md) and [`RISK.md`](./RISK.md) for the full terms.
