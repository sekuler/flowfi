# Changelog

What changed on FlowFi, newest first.

## Releases

::: v-pre
<!--@include: ./_releases.md-->
:::

## December 2026

- **Your AI agent does it.** Paste one text into Codex, Claude Code or Cursor, write "FlowFi, 1 USDC to EURC", and the result comes back into the chat, from a small Circle wallet of the agent's own. [Details](/use/ai-agent)
- **The Copilot does it.** Type "swap 100 USDC to EURC", "bring 50 USDC from Base to Arc", "deposit 20 USDC into Galaxy" or "withdraw 10 USDC from Gateway to Base", see both amounts and confirm in your wallet, without leaving the chat. English and Turkish. [Details](/use/copilot)
- **Send to a name.** Type "send 5 USDC to ali.eth" in the Copilot, or enter the name in Send. You see the full address before you sign. [Details](/use/send)
- **Earn from your Gateway balance.** Deposit USDC from your Gateway balance into an Arc Morpho vault with one signature and no network fee. [Details](/use/earn-from-another-chain#from-your-gateway-balance)
- **Choose where your Gateway balance is kept.** USDC from Base, Ethereum, Arbitrum and World Chain can stay on that chain, or be on Arc in under a minute. Send also works within one chain, for example from your balance on Base to an address on Base. [Details](/use/gateway#usdc-from-base-ethereum-arbitrum-or-world-chain)
- **Asset map on Home.** Your tokens on every network around Arc. Click or drag one to Arc, into a vault or to another network, and the right screen opens filled in. [Details](/use/portfolio#the-asset-map)
- **Follow a transfer from the bell.** Every bridge, swap, payment and deposit you make in FlowFi is listed behind the bell, step by step until it has arrived, also after you leave the page. [Details](/use/bridge#follow-a-transfer)
- **Solana and Bitcoin with Relay.** Any token now asks Relay directly for routes from and to Solana and Bitcoin, next to LI.FI's. [Details](/use/bridge#any-token)
- **FlowFi on your home screen.** Add FlowFi to your phone and open it like an app. [Details](/guide/wallets-and-network#on-your-phone)
- **Flow Print.** Arc's first 100 days as a drawing of one wallet's real transactions, for any address, with a picture and a link to share. [Details](/use/flow-print)
- **Live map.** USDC moving between Arc and other chains over Circle CCTP: the last 24 hours replayed in a minute, then new transfers as they happen. [Details](/use/live-map)
- **A link for every screen.** `/swap`, `/bridge`, `/earn`, `/gateway` and the others open directly and can be shared, and the browser's Back button works between them.
- **Connecting keeps your place.** The amount and tokens you picked before connecting a wallet stay as they are.
- **Complete totals.** Home and the Dashboard now show the same total, with other chains, Aave collateral and loans, and Gateway balances in every token and on every Gateway chain. [Details](/use/portfolio)
- **Activity on every chain.** History, Home and the Dashboard now show your swaps, bridges and transfers on other chains next to your Arc activity, each with its chain and a link to its explorer. [Details](/use/portfolio#history)
- **More chains for EURC, plus WETH.** Bridge EURC to Arc from World Chain and Ink as well as Base, Ethereum and Avalanche, and bridge WETH from Ethereum, all with Circle's CCTP for non-USDC tokens. [Details](/use/bridge#eurc-cirbtc-and-weth)
- **Earn from another chain.** Deposit USDC from Base, Ethereum or another CCTP chain straight into an Arc Morpho vault with one signature, using Circle's CCTP post-mint actions and Circle's own contracts. [Details](/use/earn-from-another-chain)
- **FlowFi route.** Best price can now split one swap across KyberSwap, De¹, Uniswap and LI.FI in a single transaction through FlowFiSplitRouter, with the total output checked onchain. [Details](/technical/swap-routing)
- **Agent API `/v1/earn`.** Agents can look up three large USDC vaults on Arc and their own deposits for free, and get ready-to-sign deposits and withdrawals for their own wallet. [Details](/developers/agent-api#safety-of-v1-earn)
- **Agent API `/v1/swap`.** Agents can get a ready-to-sign, dry-run swap for their own wallet, in addition to quotes.
- **Agent API.** Best swap price on Arc for AI agents at [agent.flowfi.finance](https://agent.flowfi.finance), paid per request with x402 and settled by Circle's Facilitator Service. [Details](/developers/agent-api)
- **Any token, rebuilt.** Bridge → Any token and FlowFi Swap now compare routes from LI.FI, Relay and Eco in one list.
- **Multi-chain portfolio.** Net worth on the Dashboard includes assets and DeFi positions on other chains.

## November 2026

- **Payment requests.** Share a link or QR code that opens Send with your address, token and amount filled in.
- **Uniswap in Best price.** Quotes now come from KyberSwap, De¹, Uniswap and LI.FI.
- **Trending on Arc.** A token list on Home that opens Swap with one tap.
- **Batch payments.** Pay up to 200 addresses in one transaction through FlowFiMultiSend. [Details](/use/send#batch-payment)

## October 2026

- **Aave V4 Forex.** Borrow USDC against EURC on Aave V4.
- **Send.** Send any token on Arc from the Home card.
- **Gateway for EURC and cirBTC**, plus Avalanche and World Chain, and sending to Solana.
- **Circle Bridge Kit and Unified Balance Kit.** Native bridging and Gateway now run on Circle's kits.
- **USDC from Sui.** Native USDC from Sui to Arc over CCTP V2.
- **Bitwise Premium RWA vault** in Earn, and side-by-side vault comparison with a detail page for each vault and market.
- **Aave V4 USDC** in Earn.
- **EIP-7702 check.** A warning when a connected address is delegated to an unknown contract.
- **Solana and Bitcoin wallets** for bridging.
- **De¹** added as a Best price source.

## September 2026

- **EURC vaults** in Earn: Steakhouse Prime and Gauntlet EURC Prime.
- **Earn & Borrow** on Morpho: curated USDC vaults and borrowing against cirBTC with a 70% safety cap.
- **Gateway** on Arc Mainnet.
- **EURC and cirBTC bridging** with Circle's CCTP for non-USDC tokens.
- **Native USDC bridge** to Arc with Circle's Forwarding Service, so no Arc gas is needed.
- **Copilot** on Arc Mainnet.
- **FlowFi on Arc Mainnet.** FlowFi went live on Arc Mainnet in the first days after the network launched on September 16, 2026.
