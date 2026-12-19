# Swap

FlowFi has two swap modes, both on the **Swap** page.

| Mode | For | Sources |
|---|---|---|
| **Best price** | Swaps on Arc | KyberSwap, De¹, Uniswap, LI.FI and the FlowFi route |
| **FlowFi Swap** | Any token, on Arc or across chains | LI.FI, Relay and Eco, plus the FlowFi route for swaps on Arc |

## Best price

1. Pick the token you sell and the token you receive. USDC, EURC, cirBTC, USYC and the Trending on Arc tokens are listed with your balances.
2. Enter an amount, or use 25%, 50% or MAX.
3. FlowFi asks every source for a quote at the same time and lists them from best to worst, showing what you receive in tokens and in dollars.
4. The best quote is selected. You can pick another one if you prefer.
5. Confirm in your wallet. If the token needs an approval first, your wallet asks for that, for the exact amount of the swap only.

### The FlowFi route

Sometimes no single source gives the best price for the whole amount. The FlowFi route splits your swap across up to four sources, for example part on Uniswap and part on KyberSwap, and runs all parts in one transaction through FlowFi's own split router contract. It appears in the list like any other source and is picked only when it pays you more.

Before the route is shown, FlowFi runs it against the current state of Arc to confirm the output. See [Swap routing and the split router](/technical/swap-routing) for how it works.

### Protection on every swap

- **Minimum output.** Every swap carries a minimum amount you will receive, set 0.5% below the quote. If the market moves further before your transaction lands, the swap reverts and you keep your tokens.
- **Checked onchain.** The expected output is checked onchain before your wallet opens.
- **Exact approvals.** FlowFi only asks for approval of the amount you are swapping, never an unlimited allowance.
- **No FlowFi fee.** FlowFi adds no fee of its own to Best price swaps. Each source's pool fees are already included in its quote.

## FlowFi Swap

FlowFi Swap uses the same route list as [Bridge → Any token](/use/bridge#any-token). It handles any token, on Arc or between chains, for example ETH on Base to USDC on Arc, or USDC on Arc to SOL on Solana. Routes from LI.FI, Relay and Eco are compared side by side with the amount you receive, the time each route takes and its fees. When both tokens are on Arc, the FlowFi route is in the list too.

## Tips

- Large swaps of less liquid tokens can move the price. Compare the dollar value you receive with the dollar value you sell before confirming.
- A quote is valid for a short time. If you wait, refresh it before confirming.
- On Arc the network fee is paid in USDC, so keep a little USDC even if you are swapping all of another token.
