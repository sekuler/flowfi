# Earn from another chain

You can deposit USDC from Base, Ethereum, Arbitrum or another CCTP chain straight into a Morpho vault on Arc, signing only on the chain where your USDC is. There is no separate bridge step and you don't need any USDC on Arc first.

This uses Circle's CCTP post-mint actions and only Circle's own contracts.

## How to use it

1. Open **Earn & Borrow** and pick a USDC Morpho vault.
2. Under **Deposit from**, choose **From another chain** and select the source chain.
3. Enter the amount. FlowFi shows Circle's fee, which is paid in USDC on the source chain, and checks that the vault will accept the deposit before you sign.
4. Sign on the source chain. The first time, your wallet also asks you to approve USDC. If Circle's fee goes up noticeably while you are confirming, FlowFi stops and shows you the new fee first.
5. Circle delivers the USDC on Arc and deposits it into the vault in the same transaction. The vault shares go straight to your wallet.

## What happens behind the scenes

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant S as Source chain
    participant C as Circle
    participant A as Circle contracts on Arc
    participant V as Morpho vault
    U->>S: Burn USDC with deposit instructions
    S-->>C: Burn confirmed, Circle attests
    C->>A: Forwarding Service submits the Arc transaction
    A->>A: GenericExecutor mints native USDC
    A->>V: DepositForHandler calls deposit(amount, you)
    V-->>U: Vault shares to your wallet
```

The mint and the deposit happen in a single transaction on Arc. If the deposit can't go through, the mint doesn't either, and the transfer waits, already signed by Circle, until it is completed.

## From your Gateway balance

If you already have USDC in your [Gateway balance](/use/gateway), you can deposit it into a Morpho vault with one signature. There is no transaction to send and no network fee to pay.

1. Open **Earn & Borrow** and pick a USDC Morpho vault.
2. Under **Deposit from**, choose **From Gateway**, then the chain your balance is on.
3. Enter the amount. Circle's fee is taken from the same balance, on top of the amount. A balance on Ethereum costs more to use than one on the other chains, so compare before you choose.
4. Sign. Circle mints the USDC on Arc and deposits it into the vault in the same transaction, usually in under a minute. The vault shares go straight to your wallet.

What you sign names the vault, the amount and the most Circle can charge. FlowFi shows the deposit as done only after it has seen your vault shares in the Arc transaction.

If Circle can't complete the deposit, nothing goes into the vault. Circle's approval for it runs out after 10 minutes, and the USDC is then back in your Gateway balance. If the connection drops, FlowFi keeps the deposit you signed and checks it again when you come back. It never asks you to sign the same deposit twice, and Arc accepts each signed deposit only once.

This needs a normal wallet. Gateway doesn't take signatures from smart contract wallets here.

## If a deposit from another chain gets stuck

Your USDC is never lost in between. If Circle can't finish the deposit right away, the transfer is saved. Come back to the same vault page and finish it on Arc from your wallet. FlowFi shows the status of any unfinished transfer when you open the page.

## Contracts used

| Contract | Owner | Address |
|---|---|---|
| GenericExecutor (Arc) | Circle | `0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7` |
| DepositForHandler (Arc) | Circle | `0x16529813203f77E036576666336554a1210dce4D` |
| TokenMessengerWithFees (source chains) | Circle | `0x71f54F818671cD0D7ea140Da213e5C8b5C92a408` |

FlowFi deployed no contract for this feature. USDC deposits into your [Gateway balance](/use/gateway#usdc-from-base-ethereum-arbitrum-or-world-chain) work the same way.
