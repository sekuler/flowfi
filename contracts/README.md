# Contracts

| Folder | What's inside |
|---|---|
| [`mainnet/`](./mainnet) | **FlowFiSplitRouter** and **FlowFiMultiSend**, live on Arc Mainnet and verified on the [Arc explorer](https://arc.etherscan.io). Neither charges a fee or holds user funds. Tests: [`test/mainnet/`](../test/mainnet) |
| [`testnet/`](./testnet) | The original Arc Testnet contracts (Token Launch, Liquidity Pools, Swap, Escrow) and retired ones. Notes: [`testnet/README.md`](./testnet/README.md) and [`testnet/LEGACY.md`](./testnet/LEGACY.md). Tests: [`test/`](../test) |
| [`tools/`](./tools) | **RouteSimulator**, never deployed. The app runs it inside an `eth_call` to dry-run a swap route and check its output before the wallet opens |

All addresses, mainnet and testnet, are in [`ADDRESSES.md`](../ADDRESSES.md).
