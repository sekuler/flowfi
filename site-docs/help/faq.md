# FAQ

## Does FlowFi hold my assets?

No. Every transaction is signed in your own wallet, and assets move from your wallet to the protocol you chose (Circle, Morpho, Aave or a DEX) and back. FlowFi has no custody and no signing authority over any wallet.

## Does FlowFi charge fees?

FlowFi adds no fee of its own to Best price swaps, Earn, Borrow, Gateway, Send or batch payments. You pay the network fee, and the providers' own fees where they apply: pool fees in swap quotes, Circle's fee on bridging and Gateway transfers, and route fees on Any token, all shown before you sign.

## Why do I need USDC for gas?

USDC is Arc's gas token. Every transaction on Arc pays its network fee in USDC, usually a fraction of a cent. The Native USDC bridge and Earn from another chain don't need USDC on Arc beforehand, because Circle submits the Arc transaction for you.

## Which chains can I bridge from?

Native USDC from 18 chains, EURC from Base, Ethereum, Avalanche, World Chain and Ink, cirBTC and WETH from Ethereum, USDC from Sui, and practically any asset through Any token. See [Bridge](/use/bridge).

## Is the Earn rate fixed?

No. Rates are variable and move with borrower demand. The rate shown is today's rate after vault fees.

## What happens if my loan's collateral drops in value?

If the LTV reaches the market's liquidation threshold (86% on the cirBTC markets), part of your collateral is liquidated. FlowFi caps new borrows at 70% to leave a buffer. Watch the liquidation price shown on your loan and repay or add collateral if the price approaches it.

## Has FlowFi been independently reviewed?

Yes, by three independent security reviews. See [Security](/technical/security).

## Is there a FlowFi token?

No.

## Can I use FlowFi on my phone?

Yes. Open [flowfi.finance](https://flowfi.finance) in your wallet's built-in browser, or connect a mobile wallet with WalletConnect.

## How do I contact the team?

Email [contact@flowfi.finance](mailto:contact@flowfi.finance) or message [@flowfifinance](https://x.com/flowfifinance) on X.
