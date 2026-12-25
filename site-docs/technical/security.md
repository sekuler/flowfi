# Security

## Independent security reviews

The FlowFi app has been through three independent security reviews, including one by open-source security researchers whose work is supported by Anthropic. The reports are shared with partners on request at [contact@flowfi.finance](mailto:contact@flowfi.finance).

## Self-custody

Every transaction is signed in your own wallet. FlowFi never takes custody of your assets, never holds private keys and has no signing authority over any wallet. FlowFi is never a counterparty to a trade.

## Checked before you sign

| Feature | Check |
|---|---|
| Swap | Quotes are compared, the FlowFi route is run against the current block, and the expected output is checked onchain before the wallet opens. Every swap carries a minimum output |
| Batch payments | The whole batch is simulated first. A recipient that can't receive the token is caught before anything is sent |
| Borrow | Every borrow, repayment and collateral withdrawal is simulated. New borrows and collateral withdrawals are capped at 70% LTV, well below the 86% liquidation threshold |
| Earn | Each vault's underlying asset is verified onchain (`asset()`) before every deposit. Morpho market parameters were verified onchain (`idToMarketParams`) |
| Earn from another chain | The deposit is simulated against the real vault on Arc before any USDC is burned on the source chain |
| Earn from the Gateway balance | The deposit is simulated before the signature, the signature limits the fee, and it is shown as done only when the vault shares are in the Arc transaction |
| Bridge | An interrupted transfer resumes safely. `MessageTransmitterV2.usedNonces` is checked before any manual mint, so a transfer can't be minted twice |
| Agent API | Every swap is dry-run onchain before it is returned. See the [Agent API threat model](/technical/agent-api-security) |
| Approvals | FlowFi asks for exact-amount approvals, never unlimited ones |

## Wallet protection

When a wallet connects, FlowFi checks whether the address has an EIP-7702 delegation to an unknown contract and warns you before you continue.

## FlowFi's contracts

FlowFi has two contracts on Arc Mainnet. Both are verified on the explorer, and their source code is public in the repository.

**FlowFiMultiSend** has no owner, no admin functions, no upgrades and no fee. It never holds funds: tokens move straight from the sender to each recipient in the same transaction.

**FlowFiSplitRouter** holds no user balances between transactions and takes no fee. It only pulls tokens from the caller, grants each DEX router an allowance for exactly its leg and clears it after the call, and reverts if the total output is below your minimum. The owner, FlowFi's 2-of-3 Safe multisig, can pause new swaps and manage the list of DEX routers the split router may call; each change needs two of the three signers. The owner cannot move user funds. See [Swap routing and the split router](/technical/swap-routing#flowfisplitrouter).

## Backend

- API keys for every third-party service live only on the server and never reach the browser.
- Every API endpoint is rate-limited per IP, with global daily caps on paid services.
- RPC and explorer requests pass through strict allowlists of methods and queries.
- The site is served with a Content Security Policy, HSTS, `X-Frame-Options: DENY` and a strict referrer policy.

## Continuous checks

- CI runs the contract tests (unit, fuzz and invariant), the FlowFi route's unit tests, the Agent API's payment and swap safety tests, a type-check, lint and build on every push and pull request.
- CodeQL code scanning, secret scanning and Dependabot alerts are enabled on the repository.

## Reporting a vulnerability

Email [contact@flowfi.finance](mailto:contact@flowfi.finance) with a description and, if possible, steps to reproduce. Please report privately rather than publicly, and give the team time to respond before any disclosure. Every report is read.
