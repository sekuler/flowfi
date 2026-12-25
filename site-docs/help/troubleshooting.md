# Troubleshooting

## My wallet doesn't open

- Check that your wallet extension is unlocked and that only one wallet is trying to connect.
- If FlowFi shows an error before the wallet opens, a check failed on purpose: the swap output moved, the vault refused the deposit, or a borrow would cross the 70% limit. The message tells you which. Nothing was sent.

## "Wrong network"

FlowFi works on Arc Mainnet (chain ID `5042`). Approve the network switch when your wallet asks. To add Arc by hand, see [Wallets and network](/guide/wallets-and-network).

## My bridge transfer hasn't arrived

1. **Don't send again.** The burn on the source chain is final and recorded.
2. Look behind the bell at the top of the page. It shows where the transfer is, with a link to the transaction.
3. If it says that something is left to do, open the Bridge page again. FlowFi shows any unfinished transfer with a **Resume** button.
4. Resume checks whether Circle already delivered the USDC. If not, you can finish it yourself on Arc. FlowFi checks onchain first, so a transfer can't be completed twice.

Standard (not Fast) transfers from Ethereum and Base can take 15 to 19 minutes.

## My Earn deposit from another chain is pending

Your USDC isn't lost. The transfer is signed by Circle and saved. Open the same vault page again and finish the deposit on Arc from there.

## My Earn deposit from Gateway didn't go through

Nothing went into the vault, and your USDC is back in your Gateway balance at the latest about 10 minutes after you signed. Open the same vault page again: FlowFi checks the deposit you signed first, and lets you start a new one when it has ended.

## My Gateway deposit hasn't arrived

- **USDC you chose to have on Arc** usually arrives in under a minute. If it doesn't, open the Gateway page again on the same device and wallet. FlowFi checks the deposit, and shows **Finish on Arc** if Circle couldn't complete it.
- **Other deposits from Base, Ethereum, Arbitrum or World Chain** take about 20 minutes. Gateway waits until that chain is final.

## A swap failed

The price moved more than 0.5% between the quote and the transaction, so the minimum output wasn't met and the swap reverted. Your tokens stayed in your wallet. Refresh the quote and try again.

## "This vault isn't taking this deposit right now"

The vault has reached its cap or is paused by its curator. Try a smaller amount or another vault.

## My balance on the Dashboard looks wrong

- Spam tokens are hidden on purpose.
- Tokens without a live price are left out of the dollar total rather than guessed.
- Loans are subtracted from your net worth.

## Still stuck?

Email [contact@flowfi.finance](mailto:contact@flowfi.finance) with your wallet address and the transaction hash. Never share your seed phrase or private key with anyone, including FlowFi.
