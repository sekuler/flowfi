# Bridge

The **Bridge** page has four tabs. Three use Circle's own burn-and-mint transfers, so you receive native tokens on Arc and never a wrapped copy. The fourth handles any other asset.

| Tab | Moves | Powered by |
|---|---|---|
| [Native USDC](#native-usdc) | USDC from 18 chains to Arc | Circle Bridge Kit (CCTP V2) with Circle's Forwarding Service |
| [EURC, cirBTC & WETH](#eurc-cirbtc-and-weth) | EURC from Base, Ethereum, Avalanche, World Chain, Ink; cirBTC and WETH from Ethereum | Circle Bridge Kit |
| [USDC from Sui](#usdc-from-sui) | USDC from Sui to Arc | Circle CCTP V2 |
| [Any token](#any-token) | Any asset onto or off Arc, including SOL and BTC | LI.FI, Relay and Eco |

## Native USDC

1. Choose the source chain and enter an amount. Your USDC balance on that chain is shown.
2. FlowFi shows Circle's delivery fee and how long the transfer takes. When Circle offers Fast Transfer for that chain, it is used by default.
3. Sign on the source chain. That is the only signature: Circle's Forwarding Service submits the mint on Arc for you, so you need no USDC on Arc beforehand.
4. Native USDC arrives in the same wallet address on Arc.

**Source chains:** Ethereum, Base, Arbitrum, Optimism, Avalanche, Polygon, Unichain, Linea, Codex, Sonic, World Chain, Monad, Sei, XDC, HyperEVM, Ink, Plume and Morph.

### Follow a transfer

Once you have signed, the bell at the top of every page follows the transfer: sent, being delivered, arrived. You can leave the page or close the tab. When you come back with the same wallet, it goes on from where the transfer really is, and tells you when it has arrived. If something is left for you to do, the bell turns orange and **Finish on Arc** takes you to the right screen.

The bell works the same way for the other tabs on this page, for [deposits from another chain](/use/earn-from-another-chain), and for [Gateway](/use/gateway). Swaps, payments and deposits on Arc are listed there too.

The list is kept in your own browser, for each wallet. "Arrived" is only shown when Arc or the service that carries the transfer has confirmed it.

### If a transfer is interrupted

If you close the page or lose connection after the burn, nothing is lost. The burn is recorded and Circle signs the transfer. Come back to the Bridge page and use **Resume**. Before finishing a transfer by hand, FlowFi checks onchain whether it was already completed, so a transfer can never be paid out twice.

Do not send again while a transfer is unfinished. FlowFi warns you if you try.

## EURC, cirBTC and WETH

Native EURC from Base, Ethereum, Avalanche, World Chain or Ink, and native cirBTC and WETH from Ethereum, through Circle Bridge Kit. The network fee is paid in the source chain's gas token (ETH or AVAX). Standard transfers from Base, Ethereum and World Chain take around 15 to 19 minutes, from Ink around 30 minutes and from Avalanche a few seconds.

## USDC from Sui

Connect a Sui wallet alongside your EVM wallet, enter the amount and sign once on Sui. USDC is burned on Sui over CCTP V2, and Circle delivers it to your EVM wallet on Arc. You don't need any USDC on Arc beforehand. Circle's delivery fee, about 0.02 USDC, comes out of the amount and is shown before you sign.

## Any token

For everything the Circle tabs don't cover: ETH, SOL, BTC, stablecoins on chains without CCTP, or moving assets off Arc.

1. Pick the source chain and token, and the destination chain and token.
2. FlowFi requests routes from LI.FI, Relay and Eco and lists them together with what you receive, the time each takes and its fees. You see the prices before connecting a wallet.
3. Pick a route and confirm in your wallet.

You can connect Solana wallets (Backpack, Phantom) and Bitcoin wallets (Xverse, UniSat) next to your EVM wallet, so a route like BTC → USDC on Arc or USDC on Arc → SOL works from the same screen.

A transfer from Bitcoin starts moving once Bitcoin has confirmed it, which usually takes 10 minutes or more. You can leave the page: the bell follows it.

## Which tab should I use?

- **USDC to Arc:** Native USDC. It is 1:1 and needs no Arc gas.
- **EURC, cirBTC or WETH to Arc:** EURC, cirBTC & WETH.
- **Anything else, or leaving Arc:** Any token. To move USDC, EURC or cirBTC between chains often, [Gateway](/use/gateway) is faster.
