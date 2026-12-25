# Earn

Earn lets you lend USDC or EURC on Arc through Morpho vaults and the Aave V4 USDC market. Borrowers post collateral first and pay interest on what they borrow, and that interest grows your balance over time.

FlowFi charges no fee on Earn. Your deposit goes straight from your wallet into the vault or market, and you can take it back whenever there is enough available liquidity.

## Where you can deposit

| Asset | Option | Type |
|---|---|---|
| USDC | Bitwise Premium RWA USDC | Morpho vault |
| USDC | Galaxy USDC | Morpho vault |
| USDC | Keyrock Prime USDC | Morpho vault |
| USDC | Aave V4 USDC (Main Spoke) | Aave V4 market |
| EURC | Steakhouse Prime EURC | Morpho vault |
| EURC | Gauntlet EURC Prime | Morpho vault |

Each option has its own page with the current rate after vault fees, its history, total deposits, available liquidity and the markets it lends to. The options are shown side by side so you can compare them before choosing.

## Deposit

1. Open **Earn & Borrow** and choose a vault or market.
2. Enter an amount. FlowFi shows an estimate of monthly earnings at today's rate.
3. Approve the token if needed (exact amount only) and confirm the deposit.

Before every deposit, FlowFi checks onchain that the vault's underlying asset is the token you are depositing. If it ever doesn't match, the deposit is blocked.

You can also deposit USDC into a Morpho vault straight [from another chain](/use/earn-from-another-chain), or [from your Gateway balance](/use/earn-from-another-chain#from-your-gateway-balance) with one signature.

## Withdraw

Choose the position under **Your positions** and withdraw part or all of it. If most of a vault's funds are lent out at that moment, a large withdrawal may have to wait until borrowers repay.

## Good to know

- Rates are variable. They move with borrower demand, and estimates use today's rate.
- Vault curators (Bitwise, Galaxy, Keyrock, Steakhouse, Gauntlet) choose which markets their vault lends to. Morpho and Aave run the underlying contracts.
- Loans in these markets are backed by collateral, but a sharp price drop can still cause losses, and smart contracts carry technical risk. Read [Terms, privacy and risk](/help/legal) before depositing.
