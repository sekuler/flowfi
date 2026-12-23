# Security

FlowFi is built by the FlowFi team with security at the core of every feature. This page explains how FlowFi protects its users and how to reach the team about a security matter.

## Independent security reviews

The FlowFi app has been through **three independent security reviews**, including one by open-source security researchers whose work is supported by Anthropic.

The reports are shared with partners on request at **contact@flowfi.finance**.

## How FlowFi protects users

### Self-custody by design

Every transaction is signed in the user's own wallet. FlowFi never takes custody of user assets, never holds private keys and has no signing authority over any user wallet. FlowFi is never a counterparty to a trade.

### Built on proven infrastructure

Every mainnet feature runs on established, already-live protocols:

| Feature | Infrastructure |
|---|---|
| Bridge | Circle Bridge Kit (CCTP V2) with Circle's Forwarding Service; any-token routes from LI.FI, Relay and Eco |
| Gateway | Circle Gateway, through Circle's Unified Balance Kit |
| Swap | KyberSwap, De¹, Uniswap and LI.FI on Arc; LI.FI, Relay and Eco across chains |
| Earn & Borrow | Morpho vaults and Morpho Blue markets, Aave V4 |
| Agent API payments | x402, settled by Circle's Facilitator Service |

### Minimal FlowFi contracts

FlowFi has two contracts on Arc Mainnet, both verified on the explorer.

**FlowFiSplitRouter** (`0x053bd67670f6c85facbdff65721ecfb5a3ef50a6`) runs the FlowFi route: one swap split across up to four allowlisted DEX routers in a single transaction. It pulls input only from the caller, approves each DEX router for exactly its leg and clears the approval, and reverts if the total output is below the user's minimum. It holds no user balances between transactions and takes no fee. The owner can pause new swaps and manage the DEX allowlist, and cannot move user funds.

**FlowFiMultiSend** (`0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761`) is used for batch payments. It has no owner, no admin functions and no fee, and it never holds funds: tokens move straight from the sender's wallet to each recipient in the same transaction. The source is in [`contracts/mainnet/`](./contracts/mainnet).

### Checked before you sign

- **Swaps:** quotes are compared across sources and the expected output is checked onchain before the wallet opens.
- **Batch payments and Borrow:** every call is simulated before the wallet opens, so a transaction that would fail is caught first.
- **Borrow limits:** Morpho markets liquidate at 86% LTV; FlowFi caps new borrows and collateral withdrawals at 70%, and shows live LTV, liquidation price and borrow rate.
- **Earn:** each vault's underlying asset is verified onchain (`asset()`) before every deposit, and Morpho market parameters were verified onchain (`idToMarketParams`).
- **Bridge:** a transfer interrupted after the burn resumes safely without burning twice (`MessageTransmitterV2.usedNonces` is checked before any manual mint).
- **Agent API:** every swap is dry-run onchain before it is returned to the agent.

### Wallet protection

When a wallet connects, FlowFi checks whether the address has an EIP-7702 delegation to an unknown contract and warns the user before they continue.

### Hardened backend

- API keys for every third-party service live only on the server and never reach the browser.
- Every API endpoint is rate-limited per IP, with global daily caps on paid services.
- RPC and explorer requests pass through strict allowlists of methods and queries.
- The site is served with a Content Security Policy, HSTS, `X-Frame-Options: DENY` and a strict referrer policy.

### Continuous security checks

- CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs the contract tests (unit, fuzz and invariant), the app's unit tests (the FlowFi route and every Circle screen), the Agent API and MCP server tests, a frontend type-check, lint and build on every push and pull request to `main`.
- CodeQL code scanning, secret scanning and Dependabot alerts are enabled on the repository.

## Contract ownership

FlowFiSplitRouter on Arc Mainnet is owned by FlowFi's **2-of-3 Safe multisig** (`0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0`), not a single wallet. Pausing it, changing its allowlist or transferring ownership needs two of the three signers, so no single key can do any of these.

FlowFiMultiSend on Arc Mainnet has no owner at all.

FlowFi's earlier Arc Testnet contracts are owned by the same 2-of-3 Safe (same address on Arc Testnet), so no single key can change them either. Their addresses are listed in [`ADDRESSES.md`](./ADDRESSES.md).

## Retired testnet contracts

The contracts below are earlier testnet versions that the app no longer uses. They hold test tokens only. Please don't interact with them directly.

| Contract | Address |
|---|---|
| ArcLending v2 | `0x5d52D4c13FBEBB7FCd4852bD4876D2A12a7B100a` |
| ArcPerps | `0x3B4cE1734087e1c67474Ff42982063febE3E4B20` |
| ArcSwap v2 | `0x13bD5D32509bC5D03811B3e5F86952a8C2BD0521` |
| ArcEscrow v3 | `0xCe6c2B0EAbC86974c653020467c05Ce5e1eB418C` |

## Reporting a vulnerability

If you believe you've found a security issue, email **contact@flowfi.finance** with a description and, if possible, steps to reproduce it. Please report privately rather than opening a public GitHub issue, and allow the team time to respond before any public disclosure. Every report is read and taken seriously.
