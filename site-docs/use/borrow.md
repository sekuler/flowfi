# Borrow

You can borrow stablecoins on Arc against collateral you already hold, without selling it.

| Collateral | Borrow | Market |
|---|---|---|
| cirBTC | USDC | Morpho Blue, liquidation at 86% LTV |
| cirBTC | EURC | Morpho Blue, liquidation at 86% LTV |
| EURC | USDC | Aave V4 Forex Spoke |

## Borrow against cirBTC (Morpho)

1. Open **Earn & Borrow → Borrow** and choose the USDC or EURC market.
2. **Add cirBTC as collateral.** Your cirBTC goes into the Morpho market and stays yours. It backs your loan.
3. **Borrow.** Enter an amount up to the FlowFi safe limit and confirm.
4. **Repay** part or all of the loan whenever you want, then withdraw your collateral.

### The 70% safe limit

These Morpho markets liquidate a position when its loan-to-value (LTV) reaches 86%. FlowFi lets you borrow, or withdraw collateral, only up to **70% LTV**. That leaves room for the BTC price to fall before your position is at risk.

While you have a loan, FlowFi shows your live LTV, the BTC price at which you would be liquidated, and the current borrow rate. Every borrow, repayment and collateral withdrawal is simulated before your wallet opens, so a transaction that would fail is caught first.

## Borrow USDC against EURC (Aave V4)

1. Supply EURC. It becomes your collateral.
2. Turn EURC on as collateral when your wallet asks.
3. Borrow USDC and keep an eye on the **health factor**. Below 1, the position can be liquidated.

FlowFi keeps the health factor above a safety margin when you withdraw collateral.

## Risks

- If the collateral price falls far enough, the market liquidates part of your position and you lose some collateral. The 70% limit lowers this risk but doesn't remove it.
- Loan health is measured with each market's price oracle, which can differ briefly from exchange prices.
- The borrow rate moves with demand and rises sharply when a market is nearly fully borrowed.
- Your collateral sits in Morpho's or Aave's smart contracts, which carry technical risk.

See [Terms, privacy and risk](/help/legal).
