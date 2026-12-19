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

### If a transfer is interrupted

If you close the page or lose connection after the burn, nothing is lost. The burn is recorded and Circle signs the transfer. Come back to the Bridge page and use **Resume**. Before finishing a transfer by hand, FlowFi checks onchain whether it was already completed, so a transfer can never be paid out twice.

Do not send again while a transfer is unfinished. FlowFi warns you if you try.

## EURC, cirBTC and WETH

Native EURC from Base, Ethereum, Avalanche, World Chain or Ink, and native cirBTC and WETH from Ethereum, through Circle Bridge Kit. The network fee is paid in the source chain's gas token (ETH or AVAX). Standard transfers from Base, Ethereum and World Chain take around 15 to 19 minutes, from Ink around 30 minutes and from Avalanche a few seconds.

## USDC from Sui

Connect a Sui wallet alongside your EVM wallet, enter the amount and sign on Sui. USDC is burned on Sui and minted on Arc with Circle's attestation over CCTP V2. You then confirm the mint on Arc in your EVM wallet.

## Any token

For everything the Circle tabs don't cover: ETH, SOL, BTC, stablecoins on chains without CCTP, or moving assets off Arc.

1. Pick the source chain and token, and the destination chain and token.
2. FlowFi requests routes from LI.FI, Relay and Eco and lists them together with what you receive, the time each takes and its fees.
3. Pick a route and confirm in your wallet.

You can connect Solana wallets (Backpack, Phantom) and Bitcoin wallets (Xverse) next to your EVM wallet, so a route like BTC → USDC on Arc or USDC on Arc → SOL works from the same screen.

## Which tab should I use?

- **USDC to Arc:** Native USDC. It is 1:1 and needs no Arc gas.
- **EURC, cirBTC or WETH to Arc:** EURC, cirBTC & WETH.
- **Anything else, or leaving Arc:** Any token. To move USDC, EURC or cirBTC between chains often, [Gateway](/use/gateway) is faster.
