# Gateway

Circle Gateway gives you one balance for USDC, EURC and cirBTC that you can spend on several chains. You deposit once, and later send or withdraw to any supported chain in seconds, without bridging each time.

FlowFi's Gateway page is built on Circle's Unified Balance Kit and CCTP, and works with your own browser wallet.

## Supported chains

| Token | Deposit and withdraw on | Also sendable to |
|---|---|---|
| USDC | Arc, Base, Ethereum, Arbitrum, Avalanche, World Chain | Solana |
| EURC | Arc, Base, Ethereum, Avalanche, World Chain | Solana |
| cirBTC | Arc, Ethereum | |

## Deposit

1. Choose the token and the chain you are depositing from.
2. Approve and confirm the deposit in your wallet.
3. Your Gateway balance goes up and is shown per token, together with the chain it is on.

The balance stays on the chain you deposit from. How long it takes depends on that chain:

| Deposit from | Arrives in |
|---|---|
| Arc, Avalanche | Under a minute |
| Base, Ethereum, Arbitrum, World Chain | About 20 minutes, until the chain is final |

### USDC from Base, Ethereum, Arbitrum or World Chain

For USDC from these chains you can choose where the balance is kept:

- **On the chain itself.** This is the default and takes about 20 minutes.
- **On Arc.** This takes under a minute. Your USDC is burned on that chain, and Circle mints it on Arc and deposits it into Gateway for you in the same transaction.

Either way you can spend the balance on any supported chain. When you pick Arc:

- You sign only on the chain where your USDC is, and need nothing on Arc.
- Circle's fee is paid in USDC on top of the amount. You see it before you sign, and **MAX** leaves room for it.
- The balance can only go to you: your address is part of what you sign.

You can close the page once the deposit is sent. The [bell](/use/bridge#follow-a-transfer) follows it, and the Gateway page picks it up when you come back. If Circle can't finish it, **Finish on Arc** completes it from your own wallet with the message Circle has signed. A new deposit can't start until the first one has ended, so the same money is never sent twice.

If Circle gives no fee quote, the page offers to keep the balance on the chain itself. It does the same for a smart contract wallet that doesn't exist on Arc, because the balance there couldn't be used.

## Send or withdraw

1. Choose the token, the chain your balance is on, the amount and the destination chain. Both can be the same chain, for example from your balance on Base to an address on Base. To pay someone else, enter their address. To withdraw to yourself, leave your own address.
2. FlowFi gets Circle's fee quote and shows it before you sign.
3. Sign the transfer in your wallet. This is a signature, not a transaction, so you need no gas on the source chain.
4. Circle's Forwarding Service delivers the tokens on the destination chain, so you need no gas there either.

If Circle's fee changes between the quote and your signature, FlowFi asks you to sign once more with the updated fee. Nothing is sent until you do.

## Deposit into Earn

You can put USDC from your Gateway balance straight into a Morpho vault on Arc with one signature. See [Earn from your Gateway balance](/use/earn-from-another-chain#from-your-gateway-balance).

## When to use Gateway instead of Bridge

- **Bridge** is best for a one-time move onto Arc.
- **Gateway** is best when you move between chains often or want to pay people on different chains from the same balance. After the first deposit, every transfer takes seconds.

## Fees

- **Sending and withdrawing:** Circle charges a small transfer fee and the destination gas cost.
- **Deposits:** only the network fee.
- **USDC deposits from another chain onto Arc:** Circle's fee for the fast transfer and the delivery on Arc, plus the network fee on the chain you deposit from.

FlowFi shows Circle's fee before you sign and adds nothing on top.

## Contracts used

| Contract | Owner | Address |
|---|---|---|
| Gateway Wallet | Circle | `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE` |
| TokenMessengerWithFees (source chains) | Circle | `0x71f54F818671cD0D7ea140Da213e5C8b5C92a408` |
| GenericExecutor (Arc) | Circle | `0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7` |
| DepositForHandler (Arc) | Circle | `0x16529813203f77E036576666336554a1210dce4D` |

FlowFi deployed no contract for Gateway.
