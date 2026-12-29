# Changelog

All notable changes to FlowFi are documented in this file. A month-by-month history of user-facing features is in the [docs changelog](https://docs.flowfi.finance/developers/changelog).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security

- Bridge: a route from Relay, Eco or LI.FI can only be sent when its approvals and the value it takes from the wallet add up to no more than the amount that was typed. Eco's contract address is part of the app.
- Swap: Uniswap's permit is made in the app, for the exact amount, and De¹'s guaranteed minimum is read from its transaction before anything is signed, like the other sources'.
- Agent skill and Agent API: the network fee, the speed and the exact withdrawal amount are compared with the transaction before it is signed. Unpaid requests are limited per address as well as per wallet, and a transfer isn't prepared when the token's block list can't be read.

### Added

- FlowFi for agents that can run commands (Codex, Claude Code, Cursor): paste one text, and the agent sets up a Circle wallet of its own with the user, shows the amounts, and finishes swaps, transfers and vault deposits in the chat. It is a skill (`skills/flowfi`, installed with `npx skills add sekuler/flowfi`, also at `agent.flowfi.finance/agent.md`) with one script that checks every field of a transaction before it is signed, keeps what the user was shown, and sends a job once. In a normal chat, whose commands can't reach Circle, it stops before anything is asked and gives a link instead. It takes the place of the three examples in `agent-api/examples`, whose check of a transfer didn't look at who an approval was for.
- FlowFi from ChatGPT, Claude and other assistants: copy one text into a chat, say what you want, and get a link such as `flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC` that opens the Copilot with that card. The text asks to be remembered, so an assistant with a memory needs it once. In the app it is behind "Use with your AI" in the menu and under the Copilot. `/llms.txt` on the site tells assistants that look FlowFi up the same. It works for swaps, moves between networks, vaults and the Gateway balance. Without a wallet the connect window opens first and says what the link is for. A link never contains an address, so it can't pay anybody.
- MCP server: `create_link` makes these links, and estimates come with one. Free, for assistants without a wallet of their own.
- Agent API: `/skill.md` (also as `/llms.txt`) tells an assistant how to use FlowFi. `openapi.json` declares price, protocol and guidance the way Circle's agent marketplace reads them, and every 402 says how to build the request.

- Copilot: a swap on Arc is done in the chat. "swap 100 USDC to EURC", "half my usdc into cirbtc" or "100 USDC'yi EURC yap" shows a card with what is paid, what arrives and the least that can arrive, and one button. Prices, checks and sending are the ones of the Best price screen. The sentence is read in the browser, without the AI: what could mean something else ("1.000 USDC", "buy 100 EURC with USDC") is asked about, and advice, orders for later, other chains and other people's addresses are never turned into a swap.

- Copilot: bridging, swaps across networks, vaults on Earn and the Gateway balance are done in the chat too. "Bring 50 USDC from Base to Arc", "Base'deki 0.01 ETH'yi Arc'ta USDC yap", "Deposit 20 USDC into Galaxy" or "Withdraw 10 USDC from Gateway to Base" shows a card with both amounts, the fee and one button. What is missing (network, vault, amount) is asked, with what the user has on each. The work is done by the screens of those pages, which can now feed a card instead of drawing themselves, so quotes, checks and sending exist once. The sentence is read in the browser from a fixed list of words: one unknown word, and nothing is offered. An unfinished vault deposit comes before a new one, and an amount that would lose 10% or more to fees isn't offered with one tap.

- Send and Copilot: a wallet name such as ali.eth works in place of an address. Two independent Ethereum nodes have to give the same address, the one the name holds for the network in use comes first, and a smart contract wallet without one is refused. The full address is shown before anything is signed. "Send 5 USDC to ali.eth" or "0x… adresine Base'den 5 USDC gönder" is done in the chat, from the wallet or from the Gateway balance.

### Changed

- Bridge: USDC from Sui is delivered on Arc by Circle (Forwarding Service). One signature on Sui, and no USDC is needed on Arc beforehand.
- Bridge and Swap: Relay's and Eco's prices are in the route list before a wallet is connected.
- Agent API and MCP server: a paid answer costs 0.001 USDC instead of 0.01. The price is set in one place (`agent-api/price.mjs`).
- agent.flowfi.finance is written for people first: one text for assistants, one for agents with their own wallet.
- Swap: MAX leaves 0.05 USDC for the network fee when USDC is sold, and fills in a short amount.
- Copilot: new window, with examples to start from. A swap under way keeps its card when the window is closed.
- AI answers use Claude Haiku 5.5, which costs a tenth of the earlier model per token. The model is set in one place (`api/_lib/ai.js`), and the default ceiling for the whole site is 150 answers a day instead of 50.

### Removed

- Everything that was left of Arc Testnet: the retired contracts and their tests, the testnet side of the explorer and RPC proxies, and testnet tokens in History. The code stays in the history of the repository.

### Fixed

- Home and Dashboard: a balance on another network is right as soon as a transfer has arrived, without reloading the page. For a while after every move, the coins it touched are read from the network itself instead of the balance service, which hears of a transfer a minute or two later. The token picker and History no longer show what was there before either.
- Swap and Bridge: the FlowFi route and Eco no longer go missing from the list for a moment. One price source that hangs or is blocked on the visitor's computer can't hold up the others anymore, and Eco is asked once more when it is briefly over its request limit.
- Copilot: the large window on Home is as tall as what is in it, so a card fits on a small laptop screen without scrolling. A swap shows amounts such as 0.9356 EURC instead of six decimals.
- Agent API: a request without parameters, and a `HEAD` request, get the payment terms (402) instead of 400 or 404. Another method than GET gets 405. What a client adds to its payment is no longer passed on to Circle.
- Earn: Morpho's notice, shown once before the first action, now also comes before a deposit from another network or from Gateway.
- Gateway: after signing a transfer, the page says that Circle is delivering it, instead of still asking for the signature.
- Home: changing the wallet starts the Copilot card afresh.
- Copilot: when a question can't be answered, it shows sentences that work instead of the server's error text. No API answer names a server setting any more.
- Bell: a vault deposit on Arc no longer ends with the message "arrived in undefined".

## [1.4.0] - 2026-12-25

### Added

- Gateway: for USDC from Base, Ethereum, Arbitrum and World Chain the user picks where the balance is kept. On the chain itself (the default) it takes about 20 minutes. On Arc it takes under a minute: the USDC is burned on that chain, and Circle mints it on Arc and deposits it into Gateway in the same transaction (CCTP post-mint action, only Circle's contracts). Circle's fee is on top and shown before signing. An unfinished deposit is picked up when the page is opened again, and can be finished on Arc by hand.
- Earn: USDC goes from the Gateway balance straight into a Morpho vault with one signature and no network fee ("From Gateway"). The user picks which chain's balance it comes from, and sees Circle's fee first. An unclear answer never leads to a second deposit: the same signed one is handed over again, and Arc uses each only once.
- History names a vault deposit that Circle made on Arc for the user, instead of showing it as received vault shares.
- Gateway: Send works within one chain too, for example from the balance on Base to an address on Base.

### Changed

- Solana requests of the bridge go through FlowFi's own server, with a list of allowed methods, a limit per visitor and one per day.
- Earn from another chain: a fee quote that ran out while the approval was waiting is renewed, a missing part of the approval is asked for, and a clearly higher fee is shown before anything is signed.
- Deposits from another chain (vaults and Gateway) are refused before signing for a smart contract wallet that doesn't exist on Arc, because what arrives there couldn't be moved.
- History shows deposits from another chain into a vault or Gateway as Deposit instead of Bridge.
- Front page: less empty space at the top, so the buttons fit on a laptop screen without scrolling.

### Fixed

- Earn: estimated earnings of a vault whose rate is below zero right now are written as "-$0.0004" instead of "+$-0.0004".
- USDC from World Chain: the balance is shown and the transfer starts. Every chain of the USDC bridge is now checked against Circle's own list.
- Front page: the white arcs of the USDC coin and a part of its stand were see-through, so the cards moving behind the coin showed through it.

## [1.3.0] - 2026-12-25

### Added

- Asset map on Home: the wallet's tokens on every network around Arc. Click or drag Ethereum, Base, Robinhood Chain or one of the other networks to Arc, to a vault or to USDC, EURC or cirBTC, type the amount, and the existing Bridge, Swap or Earn screen opens filled in. Sending from Arc to another network and out of a vault work the same way. The transfer is shown travelling on the map until it arrives.
- The map asks which token to move, and what should arrive on the other network: USDC, its own coin, or EURC and cirBTC where Circle has them. On Robinhood Chain: USDG, NVDA or ETH.
- The same map on the front page with a sample wallet, to try before connecting one. Nothing is sent there.
- The map says it beforehand when the network a token goes to has none of the coin its fees are paid in.
- The bell follows what you send, step by step, until it has arrived: bridges over Circle, Relay, Eco and LI.FI, deposits from another chain, Gateway transfers, and swaps, payments and deposits on Arc. It goes on after leaving the page or reloading it, says when a signature is still needed, and has links to the transactions.
- Any token: Relay's own price is asked for routes from and to Solana and Bitcoin too, not only between EVM networks. Before the wallet is asked, FlowFi checks that the transaction is a single deposit into Relay's published program or address, of exactly the amount typed, for an order that pays the user's own wallet.
- FlowFi can be added to a phone's home screen with its own icon, and opens there like an app.
- A page of our own for addresses that don't exist, and for a page that stopped working.

### Changed

- Home shows the total and its parts together with the map, and Send above it. The Bridge and Swap buttons, the Sui card and the Flow Print strip on Home are gone; all of them are in the menu or on their own pages.
- The bar at the top of every page is gone. The wallet address, switching accounts and disconnecting are in the menu; help and notifications are next to the prices.
- MAX fills in short amounts, such as 7.23 USDC and 0.001285 ETH, rounded down.
- Menu: Live map and Flow Print have their own Explore section, apart from Bridge, Swap and Earn.
- One typeface for headings and the FlowFi name everywhere, and one for text.
- The prices at the top show USDC, EURC, cirBTC, BTC, ETH and SOL.
- The logos of USDC, EURC and cirBTC come from FlowFi's own site instead of another one.
- When the balances on other networks can't be read, Home and the Dashboard show the last known ones with their time, and ask again by themselves.
- Home and the Dashboard stop refreshing while their tab is in the background, slow down when nobody touches the page for five minutes, and are up to date again the moment the user comes back. A source that doesn't answer is asked again less and less often.

### Fixed

- Best price: KyberSwap no longer drops out, and a swap through it no longer stops with "Failed to fetch", when the amount is changed a few times in a row. FlowFi asks for a third as many prices, and goes through its own server when KyberSwap's limit per visitor is used up.
- Bitcoin wallets are found and can be connected in Any token. The form said that none was installed.
- Plume: the bridge switches the wallet to Plume's current network (chain ID 98866) instead of the one it moved away from, and the map can send USDC there.
- The bell no longer adds a "Wallet connected" line every time a page is opened.
- The token and network pickers of Bridge and Swap open over the whole page. On a phone, the bar at the top covered the title and the close button.

## [1.2.0] - 2026-12-23

### Added

- Flow Print ([flowfi.finance/print](https://www.flowfi.finance/print), also on the front page and Home): 100 days of one wallet on Arc as a drawing, made from its real transactions. Works for any address without connecting. The picture can be saved or shared, and `/print/<address>` opens the same print for anyone. No amounts are shown. Data comes from the new, cached and rate-limited `/api/print`.
- Every screen has its own address (`/swap`, `/bridge`, `/earn`, `/gateway`, `/live`, `/print`, `/dashboard`, `/history`) with its own title and link preview, and the browser's Back and Forward buttons move between them. `sitemap.xml` lists the public ones.
- Live map ([flowfi.finance/live](https://flowfi.finance/live), also on the front page): native USDC moving between Arc and other chains over Circle CCTP, read from Arc. Replays the last 24 hours in a minute, then follows new transfers as they happen.
- Agent API: `/v1/earn` lists three large USDC vaults on Arc (Aave, Galaxy, Keyrock) and a wallet's deposits for free, and prepares deposits and withdrawals for the agent's own wallet. Before a deposit, a withdrawal of ten times the amount is tried on the live vault. The MCP server has the same as `earn_vaults`, `earn_position`, `prepare_deposit` and `prepare_withdrawal`.
- MCP server at `https://agent.flowfi.finance/mcp`: an AI assistant can look up prices, transfers and vaults for free, and get swaps, transfers and deposits ready to sign in the user's own wallet.
- Agent API: `/v1/bridge` prepares transfers of USDC, EURC and cirBTC between Arc and Base, Ethereum or Arbitrum over Circle's CCTP, and `/v1/bridge/status` tracks them for free. `/v1/swap` refuses swaps with a high price impact.
- Best price: a warning when a swap would lose 3% or more to price impact, and a confirmation box from 10%.
- Automated tests for every Circle screen: native USDC, EURC / cirBTC / WETH and Sui bridges, Gateway, and Earn deposits from another chain.

### Changed

- Connecting a wallet keeps the user on the page they are on, with the tokens and amount they had entered, and the welcome window only appears on Home. A locked page (Dashboard, History) opens by itself once a wallet is connected.
- Home and the Dashboard show the same total, with other chains included, and where it is: wallet on Arc, Earn, collateral, Gateway, other chains and loans. The parts always add up to the total. What is in Earn, posted as collateral or held in Gateway is now listed under Your assets.
- The net worth chart and the 7-day change follow what the wallet has on Arc and in Gateway, and start fresh: older snapshots could be missing Earn or Gateway and would have shown up as a gain.
- Front page: the ecosystem row also lists Relay and Eco, and the product pictures show the current screens.
- The app no longer contains the retired testnet screens.
- History loads the latest 100 transactions (was 40) and names the contracts FlowFi uses, such as Circle CCTP, Circle Gateway, KyberSwap and the FlowFi route, instead of showing their addresses. Aave Forex transactions are described in words.
- Copilot knows everything the app can do today, and fills in the Bridge form for Sei, XDC, HyperEVM, Ink, Plume, Morph and Sui too.
- Swap / Bridge: routes from LI.FI, Relay and Eco are now checked when the route list is built, with the same rules used before sending. A route that wouldn't pass is simply not shown, instead of stopping after the user picks it. The message for the rare case where a quote changes between listing and sending now reads "This route isn't available right now, so nothing was sent."

### Fixed

- Home and Dashboard left out Aave Forex positions, other Aave collateral and loans, EURC and cirBTC in Gateway, and Gateway balances on Avalanche and World Chain, WETH, and the smaller tokens FlowFi swaps on Arc. All of them now count.
- Dashboard: Gateway deposits on Ethereum, Base and other chains were added twice, once from Circle and once with the other chains. They now count once.
- A balance or position that can't be read is shown as unknown, with a way to try again, instead of as $0. Such a day is also left out of the net worth chart.
- Wallet check: official smart accounts from Alchemy, Uniswap, Trust Wallet and Ambire are recognized and no longer shown as an unknown contract.
- Batch payment: a payment that was already sent can't be sent twice by pressing the button again.
- Net worth chart: a change of a few cents no longer looks like a jump or a crash, and a 7-day change that rounds to zero isn't shown as a gain.
- Earn: an APY that can't be read no longer counts as 0.00% in the yearly estimate.
- Swap / Bridge: wrapping and unwrapping the native token on the same chain through Relay (for example ETH → WETH on Ethereum) no longer stops at the safety check. Relay sends these straight to the chain's wrapped-native contract; FlowFi now accepts that call only as an exact deposit or withdraw of the amount being sent, on the wrapped-native token Relay itself lists for that chain.
- Gateway: a lost connection or a slow delivery after signing is no longer shown as a failed transfer. The screen keeps checking, and if it can't tell, it asks the user to check first and clears the amount.
- EURC, cirBTC, WETH and Sui bridges: each wallet now has its own recovery record, so a transfer from one wallet can't replace another wallet's unfinished one. A second tab can't start a transfer while one is unfinished.
- Earn from another chain: a deposit sped up in the wallet is now followed under its new transaction, and one cancelled in the wallet is no longer tracked as sent. A deposit finished by hand on Arc is recognized on the next visit.
- Bridges and Earn: a transaction cancelled in the wallet after sending is no longer taken for a successful one.

## [1.1.1] - 2026-12-21

### Security

- FlowFiSplitRouter is now owned by FlowFi's 2-of-3 Safe multisig ([`0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0`](https://arc.etherscan.io/address/0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0)) instead of a single wallet: pausing it, changing its allowlist or transferring ownership needs two of three signers ([transfer](https://arc.etherscan.io/tx/0x417eacf7c9f9a295c492a6177e7e2eeb8cfeed24f772b18b5800cd76ee010aa4), [acceptance](https://arc.etherscan.io/tx/0x4a7329e2082d0797c901227af7afa553ba10ec59238aaeef489043be04adbac0)).

### Added

- Invariant tests for FlowFiSplitRouter and FlowFiMultiSend: long random sequences of swaps, batches, owner changes, attacker calls and direct transfers, checked after every call.
- Unit tests for the FlowFi route (Best price): leg calldata checks, the router transaction, the onchain simulation, and that the Agent API runs the same code. CI runs them on every push (`npm test`).

## [1.1.0] - 2026-12-20

### Added

- Bridge: native EURC to Arc from World Chain and Ink, in addition to Base, Ethereum and Avalanche.
- Bridge: native WETH to Arc from Ethereum. The tab is now called "EURC, cirBTC & WETH".
- History, Home and the Dashboard show activity on other chains next to Arc activity, including bridges that never touch Arc (for example Base to Robinhood Chain), each with its chain and explorer link.
- CI runs the FlowFiSplitRouter and FlowFiMultiSend test suites, compiled with the exact settings of their verified Arc Mainnet deployments.
- `CHANGELOG.md`.

### Changed

- cirBTC amounts on the EURC, cirBTC & WETH bridge show at most 6 decimals.
- Patched versions of several transitive dependencies are pinned through `overrides` in `package.json`.
- README: version and security reviews badges, testnet contracts section collapsed.

### Fixed

- Earn: a negative or zero estimated yearly earning no longer shows a misplaced sign (for example "+$-0.05").

## [1.0.0] - 2026-12-19

First stable release, live on Arc Mainnet (chain ID 5042) at [flowfi.finance](https://flowfi.finance).

### Added

- **Native USDC bridge:** Circle Bridge Kit (CCTP V2) with Circle's Forwarding Service, from 18 source chains. Circle completes the mint on Arc, so no Arc gas is needed. An interrupted transfer resumes without burning twice.
- **EURC and cirBTC bridge:** native EURC from Base, Ethereum and Avalanche, and native cirBTC from Ethereum, with Circle Bridge Kit.
- **USDC from Sui:** native USDC from Sui to Arc over CCTP V2.
- **Any token:** Bridge and FlowFi Swap compare routes from LI.FI, Relay and Eco in one list, with EVM, Solana and Bitcoin wallets (Backpack, Phantom, Xverse).
- **Gateway:** one balance for USDC, EURC and cirBTC across Arc, Base, Ethereum, Arbitrum, Avalanche and World Chain, built on Circle's Unified Balance Kit. USDC and EURC can also be sent to Solana.
- **Best price swap:** quotes from KyberSwap, De¹, Uniswap and LI.FI, plus the FlowFi route, which splits one swap across several sources in a single transaction through FlowFiSplitRouter. The output is checked onchain before signing.
- **Trending on Arc:** a token list on Home that opens Swap.
- **Earn:** Morpho vaults (USDC: Bitwise Premium RWA, Galaxy, Keyrock Prime; EURC: Steakhouse Prime, Gauntlet EURC Prime) and the Aave V4 USDC market, compared side by side. Each vault's underlying asset is checked onchain before every deposit.
- **Earn from another chain:** deposit USDC from another CCTP chain straight into an Arc Morpho vault with one signature, using Circle's CCTP post-mint actions.
- **Borrow:** USDC or EURC against cirBTC on Morpho Blue, simulated before the wallet opens, and USDC against EURC on the Aave V4 Forex market. New borrows are capped at a 70% safe limit.
- **Send:** any token on Arc, plus payment requests as a link or QR code.
- **Batch payments:** up to 200 addresses in one transaction through FlowFiMultiSend, simulated before the wallet opens.
- **Portfolio:** net worth on Arc and other chains, including DeFi positions; loans are subtracted and spam tokens are hidden.
- **History:** every transaction and token transfer on Arc, with status and explorer links.
- **AI Copilot:** opens the right screen with tokens and amounts filled in; the final confirmation stays in the user's own wallet.
- **Agent API** at [agent.flowfi.finance](https://agent.flowfi.finance): best swap quotes (`/v1/quote`) and ready-to-sign swaps (`/v1/swap`) for AI agents, 0.01 USDC per request paid with x402 in USDC on Arc or Base and settled by Circle's Facilitator Service.

### Security

- Three independent security reviews.
- Self-custodial: every transaction is signed in the user's own wallet, and approvals are for the exact amount.
- EIP-7702 delegation warning when a wallet connects.
- API keys only on the server, rate limits on every endpoint, RPC and explorer allowlists, Content Security Policy and HSTS.

### Contracts on Arc Mainnet

- FlowFiSplitRouter: [`0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6`](https://arc.etherscan.io/address/0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6)
- FlowFiMultiSend: [`0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761`](https://arc.etherscan.io/address/0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761)

Both are verified on the Arc explorer. All other addresses are in [`ADDRESSES.md`](./ADDRESSES.md).

## [0.1.0-arc-testnet] - 2026-09-14

First tagged release, on Arc Testnet. FlowFi's testnet contracts are retired; their code is in [v1.4.0](https://github.com/sekuler/flowfi/tree/v1.4.0/contracts/testnet).

[Unreleased]: https://github.com/sekuler/flowfi/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/sekuler/flowfi/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/sekuler/flowfi/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/sekuler/flowfi/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/sekuler/flowfi/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/sekuler/flowfi/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/sekuler/flowfi/releases/tag/v1.0.0
[0.1.0-arc-testnet]: https://github.com/sekuler/flowfi/releases/tag/v0.1.0-arc-testnet
