# Gateway

Circle Gateway gives you one balance for USDC, EURC and cirBTC that you can spend on several chains. You deposit once, and later send or withdraw to any supported chain in seconds, without bridging each time.

FlowFi's Gateway page is built on Circle's Unified Balance Kit and works with your own browser wallet.

## Supported chains

| Token | Deposit and withdraw on | Also sendable to |
|---|---|---|
| USDC | Arc, Base, Ethereum, Arbitrum, Avalanche, World Chain | Solana |
| EURC | Arc, Base, Ethereum, Avalanche, World Chain | Solana |
| cirBTC | Arc, Ethereum | |

## Deposit

1. Choose the token and the chain you are depositing from.
2. Approve and confirm the deposit in your wallet.
3. Gateway credits your unified balance, usually within a minute. Your Gateway balance is shown per token, together with where it came from.

## Send or withdraw

1. Choose the token, the amount and the destination chain. To pay someone else, enter their address. To withdraw to yourself, leave your own address.
2. FlowFi gets Circle's fee quote and shows it before you sign.
3. Sign the transfer in your wallet. This is a signature, not a transaction, so you need no gas on the source chain.
4. Circle's Forwarding Service delivers the tokens on the destination chain, so you need no gas there either.

If Circle's fee changes between the quote and your signature, FlowFi asks you to sign once more with the updated fee. Nothing is sent until you do.

## When to use Gateway instead of Bridge

- **Bridge** is best for a one-time move onto Arc.
- **Gateway** is best when you move between chains often or want to pay people on different chains from the same balance. After the first deposit, every transfer takes seconds.

## Fees

Circle charges a small transfer fee and the destination gas cost, which FlowFi shows before you sign. FlowFi adds nothing on top.
