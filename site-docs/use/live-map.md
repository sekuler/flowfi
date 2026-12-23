# Live map

The Live map shows native USDC moving between Arc and other chains over Circle CCTP, read directly from Arc. Open it at [flowfi.finance/live](https://www.flowfi.finance/live). You don't need to connect a wallet.

## Two views

- **Last 24 hours** plays the past day in one minute. Pause it, or drag the timeline to any hour. The bars show how much USDC arrived in each half hour.
- **Live** follows new transfers as they happen. It checks Arc about every 15 seconds and first catches up on the last 10 minutes. When the replay ends, the map switches to Live by itself.

## Reading the map

- **Arc is in the middle**, with the chains USDC comes from and goes to around it.
- **Every light is one transfer.** Blue is USDC arriving on Arc, orange is USDC leaving it. The larger the transfer, the larger the light.
- **The number at the top** is the USDC that has arrived on Arc in the period shown.
- **Other chains** groups the smaller ones when there are too many to fit.

Select a chain to see how much USDC moved to and from Arc there in the last 24 hours. From there you can open [Bridge](/use/bridge) with that chain already chosen, when FlowFi supports it as a source.

## Below the map

- **Where it comes from** lists the chains that sent the most USDC to Arc in the last 24 hours.
- **Latest transfers** lists the newest ones. Each opens its transaction in the explorer.

## What is counted

Native USDC sent with Circle CCTP, by anyone and through any app. EURC, cirBTC, WETH and transfers through other bridges aren't included. Wallet addresses aren't shown.
