# Glossary

**Arc.** Circle's layer 1 blockchain for stablecoin finance. Uses USDC as its gas token and confirms transactions with deterministic finality in under a second.

**Attestation.** Circle's signature confirming that tokens were burned on the source chain, which allows them to be minted on the destination chain.

**Batch payment.** One transaction that pays many addresses at once.

**Bridge Kit.** Circle's SDK for moving USDC, EURC and cirBTC between chains with CCTP.

**CCTP.** Circle's Cross-Chain Transfer Protocol. Tokens are burned on one chain and native tokens are minted on another, with no wrapped copies.

**cirBTC.** Circle's bitcoin token, 8 decimals.

**Collateral.** Assets you lock to back a loan.

**EIP-3009.** A token standard that lets someone authorize a transfer with a signature instead of a transaction. Used for x402 payments.

**EIP-7702.** A standard that lets a regular wallet delegate its behaviour to a contract. Useful, but also used in phishing, which is why FlowFi checks for unknown delegations.

**EURC.** Circle's euro stablecoin.

**Forwarding Service.** A Circle service that submits the destination-chain transaction for you, so you don't need gas there.

**Gateway.** Circle's unified balance. Deposit USDC, EURC or cirBTC once and spend it on several chains in seconds.

**Health factor.** Aave's measure of a loan's safety. Below 1, the position can be liquidated.

**Leg.** One part of a split swap, sent to one source.

**Liquidation.** When a loan's collateral is partly sold because the loan grew too large relative to the collateral's value.

**LTV (loan-to-value).** Your debt divided by the value of your collateral. The cirBTC markets liquidate at 86%; FlowFi caps new borrows at 70%.

**Minimum output.** The least you will accept from a swap. If the swap would give less, it reverts.

**Post-mint action.** A CCTP feature where the transfer carries instructions that run right after the mint on the destination chain, such as depositing into a vault.

**Slippage.** The difference between the quoted price and the price you actually get. FlowFi sets 0.5%.

**Unified Balance Kit.** Circle's SDK for Gateway.

**USYC.** Circle's tokenized money market fund token, 6 decimals.

**Vault.** An ERC-4626 contract that pools deposits and lends them out according to a curator's strategy.

**x402.** An open standard for paying for an HTTP request with a stablecoin, using the `402 Payment Required` status code.
