# Swap routing and the split router

## How a Best price swap is chosen

```mermaid
flowchart TB
    A["You enter the tokens and amount"] --> B["FlowFi asks every source at once"]
    B --> K["KyberSwap"]
    B --> D["De¹"]
    B --> U["Uniswap"]
    B --> L["LI.FI"]
    K & D & U & L --> R["FlowFi route tries a split"]
    R --> S["Split route run onchain"]
    S --> C["Quotes ranked by output"]
    C --> W["Best quote, minimum set 0.5% lower"]
    W --> X["Your wallet opens"]
```

1. Quotes are requested from KyberSwap, De¹, Uniswap (V2, V3 and V4 pools) and LI.FI in parallel.
2. The FlowFi route reuses those quotes and checks whether splitting the amount between sources pays more than any single one. A source is used only if the split router has it allowlisted onchain at that moment.
3. The FlowFi route is run against the current state of Arc before it is shown, so its number is what the chain would actually return.
4. Quotes are ranked by output. On a tie, the FlowFi route comes first.
5. The swap you sign carries a minimum output 0.5% below the quote. If it can't be met, the transaction reverts.

## FlowFiSplitRouter

FlowFiSplitRouter is FlowFi's swap execution contract on Arc Mainnet.

- **Address:** [`0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6`](https://arc.etherscan.io/address/0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6)
- **Source:** [contracts/mainnet/FlowFiSplitRouter.sol](https://github.com/sekuler/flowfi/blob/main/contracts/mainnet/FlowFiSplitRouter.sol), verified on the Arc explorer

### What one swap does

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant R as FlowFiSplitRouter
    participant A as Source A (e.g. KyberSwap)
    participant B as Source B (e.g. Uniswap)
    U->>R: swap(...) with your minimum output
    R->>R: Pull exactly amountIn from you
    R->>A: Leg 1: exact approval, swap, approval cleared
    A-->>R: Output
    R->>B: Leg 2: send leg, swap, unused input back
    B-->>R: Output
    R->>R: Total below minimum? Revert
    R-->>U: All output to you, leftover input back
```

### Guarantees in the contract

| Check | Effect |
|---|---|
| Up to 4 legs, each to an owner-allowlisted target | The router only calls DEX routers that are on its onchain allowlist |
| Pulls input only from the caller | Nobody can spend another user's approval through the router |
| Approve mode grants only the leg's amount and clears it after the call | No allowance is left behind on any DEX router |
| Minimum output and deadline | The swap reverts if you would receive less than `minAmountOut` or if it lands after the deadline |
| Balances before the swap are excluded | Only the output of your own swap is sent to you, and unspent input goes back to you |
| No `payable` functions, no fee | The router takes nothing from the swap |
| Reentrancy guard | A leg can't call back into the router mid-swap |
| Fee-on-transfer input tokens rejected | If the router doesn't receive exactly `amountIn`, the swap reverts before any approval is granted |

The router holds no user balances between transactions. It has no function to move tokens out on the owner's behalf: there is no rescue or sweep function.

### What the owner can do

The router is owned by FlowFi's **2-of-3 Safe multisig** ([`0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0`](https://arc.etherscan.io/address/0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0)), so every owner action needs two of the three signers. The owner can **pause** new swaps and **manage the allowlist** of DEX routers the split router may call. The owner cannot move user funds, change a swap in progress or take a fee. Renouncing ownership is disabled so the allowlist can always be maintained, and ownership transfers use a two-step process (`Ownable2Step`).

### How legs are executed

| Source | Mode | How |
|---|---|---|
| KyberSwap, De¹, LI.FI | Approve | The router approves the source's router for exactly the leg amount, calls it, and clears the approval |
| Uniswap | Transfer | The router sends the leg to Uniswap's Universal Router, which swaps from its own balance, pays the output to the split router and sweeps any unused input back |

## FlowFi Swap and Any token

FlowFi Swap and Bridge → Any token request complete routes from LI.FI, Relay and Eco and show them side by side with output, time and fees. For a swap that stays on Arc, the FlowFi route is added to the same list. Your wallet signs the route you pick directly with that provider, or with the split router for the FlowFi route.

A route is only listed when it passes the check that runs again before your wallet is asked. On EVM networks, every transaction and approval must go to a contract the provider publishes for that network. From Solana and Bitcoin, a Relay route must be a single deposit of exactly your amount into Relay's published depository, for an order that pays your own address in the token you picked.

## Routers FlowFi calls on Arc

| Router | Address |
|---|---|
| KyberSwap MetaAggregationRouterV2 | `0x6131b5fae19ea4f9d964eac0408e4408b66337b5` |
| De¹ router | `0x6352a56caadc4f1e25cd6c75970fa768a3304e64` |
| Uniswap Universal Router 2.1.2 | `0x8702463e73f74d0b6765abceb314ef07acb92650` |
| LI.FI Diamond | Read from LI.FI's API at runtime; fallback `0xA4072583658Fae592A3506A42431cb6316a8d40b` |
