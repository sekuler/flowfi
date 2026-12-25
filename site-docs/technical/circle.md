# Circle integrations

FlowFi uses Circle's products wherever USDC, EURC or cirBTC moves. This page lists each one, what it does in FlowFi and where it lives in the code.

| Circle product | FlowFi feature | Code |
|---|---|---|
| Bridge Kit (CCTP V2) + Forwarding Service | [Native USDC bridge](/use/bridge#native-usdc) from 18 chains, no Arc gas needed | `src/components/NativeCctpBridge.tsx` |
| Bridge Kit, CCTP for non-USDC tokens | [EURC, cirBTC and WETH bridge](/use/bridge#eurc-cirbtc-and-weth) | `src/components/NativeEurcBridge.tsx` |
| CCTP V2 on Sui | [USDC from Sui](/use/bridge#usdc-from-sui) | `src/components/SuiCctpBridge.tsx` |
| Gateway through Unified Balance Kit | [One balance](/use/gateway) for USDC, EURC and cirBTC across six chains | `src/components/GatewayMainnet.tsx` |
| CCTP post-mint actions (GenericExecutor, DepositForHandler) | [Earn from another chain](/use/earn-from-another-chain), and [USDC into Gateway](/use/gateway#usdc-from-base-ethereum-arbitrum-or-world-chain) from Base, Ethereum, Arbitrum and World Chain | `src/crossChainEarn.ts`, `src/components/usePostMint.ts` |
| Gateway post-mint actions (GenericExecutor, DepositForHandler) | [Earn from your Gateway balance](/use/earn-from-another-chain#from-your-gateway-balance) | `src/gatewayEarn.ts` |
| Facilitator Service (x402) | [Agent API](/developers/agent-api) payments on Arc and Base | `agent-api/server.mjs` |
| viem adapter for the kits | Lets the kits use the wallet you connected | `src/kitAdapter.ts` |

Packages: `@circle-fin/bridge-kit`, `@circle-fin/unified-balance-kit`, `@circle-fin/adapter-viem-v2`.

## Native USDC with no Arc gas

Without Forwarding, a CCTP transfer needs two transactions: a burn on the source chain and a mint on Arc, which needs gas on Arc. A new user arriving on Arc has none yet.

FlowFi uses Circle's Forwarding Service, so Circle submits the mint on Arc. The user signs once on the source chain, and Circle's fee is shown upfront. If the transfer is interrupted after the burn, FlowFi resumes it, and before finishing a mint by hand it checks `MessageTransmitterV2.usedNonces` so the same transfer can never be minted twice.

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant S as Source chain
    participant C as Circle (attestation + Forwarding)
    participant A as Arc
    U->>S: Burn USDC (one signature)
    S-->>C: Burn confirmed
    C->>A: Circle submits the mint
    A-->>U: Native USDC on Arc
```

## Gateway with Unified Balance Kit

Gateway keeps one balance that can be spent on any supported chain. FlowFi deposits through the Gateway Wallet contract, and transfers are signed burn intents, so moving funds out needs a signature and no gas. Circle's Forwarding Service delivers on the destination chain. When Circle's fee quote changes between quote and submit, FlowFi asks for one more signature instead of failing.

A deposit on Base, Ethereum, Arbitrum or World Chain counts only once that chain is final, about 20 minutes later. For USDC the user can choose Arc instead: FlowFi then sends it through CCTP and deposits it on Arc with a post-mint action, described below. Everything else uses the kit's own deposit, and the balance stays on the chain it came from.

## Earn and Gateway deposits with post-mint actions

This uses only Circle's contracts. The burn on the source chain carries hook data for Circle's GenericExecutor on Arc. When the Forwarding Service submits the Arc transaction, the executor mints USDC and passes it to Circle's DepositForHandler, which makes one call:

- **Earn:** the vault's ERC-4626 `deposit(amount, user)`. The vault shares go straight to the user.
- **Gateway:** the Gateway Wallet's `depositFor(USDC, user, amount)`. The balance belongs to the user, on Arc.

Mint and deposit are one transaction, so if the deposit fails, the mint waits and nothing is lost.

Before the user signs, FlowFi simulates the handler call against the real vault or Gateway Wallet on Arc, so a deposit it would refuse is caught before any USDC is burned. The deposit counts as done only when the Arc transaction carries the executor's `Executed` event for that handler. The hook data format was checked against Circle's App Kit and HookDataLib.

## Earn from the Gateway balance

The user signs one Gateway burn intent. It names Circle's GenericExecutor on Arc as both the recipient and the only allowed caller, and carries the same deposit instructions as above. The Forwarding Service submits the Arc transaction: the Gateway Minter mints the USDC, and the handler deposits it into the vault for the user.

- Circle dry-runs the deposit when FlowFi asks for the fee, so a vault that would refuse it has no quote. FlowFi simulates it as well before the signature.
- The signed intent limits Circle's fee to 20% above the quote.
- A deposit counts as done when the Arc transaction has the executor's `Executed` event, the handler's `Handled` event and the vault's `Deposit` event with the user as owner and the exact amount.
- When there is no clear answer, FlowFi sends the same signed intent again, never a new one, and asks `GatewayMinter.isTransferSpecHashUsed` whether Arc has used it.

## x402 with the Facilitator Service

The Agent API charges 0.001 USDC per request. Agents sign an EIP-3009 `TransferWithAuthorization`, and Circle's Facilitator Service verifies and settles it on Arc or Base. FlowFi looks for a route before settling, so an agent is never charged for a request that can't be answered.

## Circle contracts on Arc

| Contract | Address |
|---|---|
| CCTP V2 TokenMessengerV2 | `0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d` |
| CCTP V2 MessageTransmitterV2 | `0x81D40F21F12A8F0E3252Bccb954D722d4c464B64` |
| CrossChainTokenService (EURC, cirBTC, WETH) | `0x431871229103b780868f8C6BB820cd16ECf942BC` |
| Gateway Wallet | `0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE` |
| Gateway Minter | `0x2222222d7164433c4C09B0b0D809a9b52C04C205` |
| GenericExecutor | `0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7` |
| DepositForHandler | `0x16529813203f77E036576666336554a1210dce4D` |

FlowFi is a certified member of the Circle Alliance Program.
