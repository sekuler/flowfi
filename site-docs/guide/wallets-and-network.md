# Wallets and network

## Supported wallets

| Wallet type | Examples | Used for |
|---|---|---|
| Browser wallets (EIP-6963) | MetaMask, Rabby and other injected wallets | Everything on Arc and EVM chains |
| WalletConnect | Mobile wallets | Everything on Arc and EVM chains, from a phone browser |
| Solana wallets | Backpack, Phantom | Bridging to or from Solana with Any token |
| Bitcoin wallets | Xverse, UniSat | Bridging to or from Bitcoin with Any token |
| Sui wallets | Wallet Standard Sui wallets | Sending USDC from Sui to Arc |

When a wallet connects, FlowFi checks whether the address has an EIP-7702 delegation to an unknown contract and warns you before you continue. It is a simple check for a common phishing setup. It cannot catch every possible problem, so keep reviewing what you sign.

## On your phone

Open [flowfi.finance](https://www.flowfi.finance) in your phone's browser and add it to the home screen: **Share → Add to Home Screen** in Safari, or **⋮ → Add to Home screen** in Chrome. FlowFi then opens from its own icon like an app. Connect your mobile wallet with WalletConnect.

## Arc Mainnet

| | |
|---|---|
| Network name | Arc |
| Chain ID | `5042` |
| Currency | USDC |
| RPC | `https://rpc.mainnet.arc.io` |
| Explorer | [arc.etherscan.io](https://arc.etherscan.io) |
| Circle CCTP domain | `26` |

FlowFi adds Arc to your wallet automatically when needed. You only need these values if you want to add the network yourself.

## USDC on Arc

USDC is Arc's gas token. Wallets show it with 18 decimals as the native balance, while apps and contracts use the ERC-20 interface at `0x3600000000000000000000000000000000000000` with 6 decimals. Both are the same balance. FlowFi always shows amounts in normal units, so you never have to think about decimals.

## Tokens FlowFi works with on Arc

| Token | Address | Decimals |
|---|---|---|
| USDC | `0x3600000000000000000000000000000000000000` | 6 (ERC-20 interface) |
| EURC | `0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1` | 6 |
| cirBTC | `0x171A4217b86A807A64eB94757Db6849fb4bDbAA0` | 8 |
| USYC | `0x8a5D989Bbb96929F689B0200f435f53dA42bF490` | 6 |

Swap also supports other tokens on Arc, including those in the **Trending on Arc** list on Home.
