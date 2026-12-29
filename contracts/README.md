# Contracts

| Folder | What's inside |
|---|---|
| [`mainnet/`](./mainnet) | **FlowFiSplitRouter** and **FlowFiMultiSend**, live on Arc Mainnet and verified on the [Arc explorer](https://arc.etherscan.io). Neither charges a fee or holds user funds. Tests: [`test/mainnet/`](../test/mainnet) |
| [`tools/`](./tools) | **RouteSimulator**, never deployed. The app runs it inside an `eth_call` to dry-run a swap route and check its output before the wallet opens |

All addresses are in [`ADDRESSES.md`](../ADDRESSES.md).
