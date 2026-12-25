# Contract addresses

Every contract FlowFi uses on **Arc Mainnet** (chain ID `5042`, explorer [arc.etherscan.io](https://arc.etherscan.io)).

## FlowFi

| Contract | Address | Notes |
|---|---|---|
| FlowFiSplitRouter | [`0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6`](https://arc.etherscan.io/address/0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6) | Split swaps across up to four sources. Holds no user balances, no fee. Owned by FlowFi's 2-of-3 Safe. [How it works](/technical/swap-routing#flowfisplitrouter) |
| FlowFiMultiSend | [`0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761`](https://arc.etherscan.io/address/0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761) | Batch payments. No owner, no fee, holds no funds |
| FlowFi Owner Safe | [`0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0`](https://arc.etherscan.io/address/0xa50FFedfC93eDB81F8Bcc23507db8aDdE7EE8Be0) | 2-of-3 Safe multisig, owner of FlowFiSplitRouter |

Both are verified on the Arc explorer. Source code is in [`contracts/mainnet/`](https://github.com/sekuler/flowfi/tree/main/contracts/mainnet).

## Tokens

| Token | Address | Decimals |
|---|---|---|
| USDC (Arc system contract, ERC-20 interface) | [`0x3600000000000000000000000000000000000000`](https://arc.etherscan.io/address/0x3600000000000000000000000000000000000000) | 6 |
| EURC | [`0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1`](https://arc.etherscan.io/address/0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1) | 6 |
| cirBTC | [`0x171A4217b86A807A64eB94757Db6849fb4bDbAA0`](https://arc.etherscan.io/address/0x171A4217b86A807A64eB94757Db6849fb4bDbAA0) | 8 |
| USYC | [`0x8a5D989Bbb96929F689B0200f435f53dA42bF490`](https://arc.etherscan.io/address/0x8a5D989Bbb96929F689B0200f435f53dA42bF490) | 6 |

## Circle

| Contract | Address |
|---|---|
| CCTP V2 TokenMessengerV2 | [`0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d`](https://arc.etherscan.io/address/0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d) |
| CCTP V2 MessageTransmitterV2 | [`0x81D40F21F12A8F0E3252Bccb954D722d4c464B64`](https://arc.etherscan.io/address/0x81D40F21F12A8F0E3252Bccb954D722d4c464B64) |
| CrossChainTokenService (EURC, cirBTC, WETH) | [`0x431871229103b780868f8C6BB820cd16ECf942BC`](https://arc.etherscan.io/address/0x431871229103b780868f8C6BB820cd16ECf942BC) |
| Gateway Wallet | [`0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE`](https://arc.etherscan.io/address/0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE) |
| Gateway Minter | [`0x2222222d7164433c4C09B0b0D809a9b52C04C205`](https://arc.etherscan.io/address/0x2222222d7164433c4C09B0b0D809a9b52C04C205) |
| GenericExecutor (post-mint actions) | [`0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7`](https://arc.etherscan.io/address/0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7) |
| DepositForHandler (post-mint actions) | [`0x16529813203f77E036576666336554a1210dce4D`](https://arc.etherscan.io/address/0x16529813203f77E036576666336554a1210dce4D) |

CCTP V2, CrossChainTokenService and Gateway use the same addresses on every mainnet chain Circle supports. Arc's CCTP domain is `26`.

CCTP token IDs for non-USDC tokens (bytes32, not addresses):

| Token | Token ID |
|---|---|
| EURC | `0x6ca9e29fa53becc29becaf4a90b9ca7a995ad4d2234880da13ca38c657fb241c` |
| cirBTC | `0x3d26699fb5d40190fc3fa0dcbc1cd24e558355043c1997572ff9fd6efbb3fdca` |

## Morpho

| Contract | Address |
|---|---|
| Morpho Blue | [`0x34CD04070dD72b14E241112F6d83812Df5Af7fCD`](https://arc.etherscan.io/address/0x34CD04070dD72b14E241112F6d83812Df5Af7fCD) |
| Bitwise Premium RWA USDC vault | [`0x7610094B846657dCF166D59e42973db52c7015F9`](https://arc.etherscan.io/address/0x7610094B846657dCF166D59e42973db52c7015F9) |
| Galaxy USDC vault | [`0x8E357432CC12ff425c36432F312968aEb16112AF`](https://arc.etherscan.io/address/0x8E357432CC12ff425c36432F312968aEb16112AF) |
| Keyrock Prime USDC vault | [`0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123`](https://arc.etherscan.io/address/0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123) |
| Steakhouse Prime EURC vault | [`0xbeef00be37BdE921BAE06fad223125BAB16c41D1`](https://arc.etherscan.io/address/0xbeef00be37BdE921BAE06fad223125BAB16c41D1) |
| Gauntlet EURC Prime vault | [`0x05863F54B05e96092069eF30c9Ca6060336e50B9`](https://arc.etherscan.io/address/0x05863F54B05e96092069eF30c9Ca6060336e50B9) |
| Oracle, cirBTC / USDC market | [`0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab`](https://arc.etherscan.io/address/0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab) |
| Oracle, cirBTC / EURC market | [`0x6945246777DfdF4744D957323857F797Ec19Ca1e`](https://arc.etherscan.io/address/0x6945246777DfdF4744D957323857F797Ec19Ca1e) |
| Interest rate model (AdaptiveCurveIRM) | [`0xF02615d094Fc02fC031C35fe705e175aA4653f20`](https://arc.etherscan.io/address/0xF02615d094Fc02fC031C35fe705e175aA4653f20) |

Borrow markets (Morpho market IDs, bytes32):

| Market | Market ID |
|---|---|
| cirBTC collateral, USDC loan, LLTV 86% | `0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d` |
| cirBTC collateral, EURC loan, LLTV 86% | `0x6ea1ea96a1cc671615f3a3bdf51481c5b79e362a8b634396e680d1070137daf4` |

Market parameters were verified onchain with `idToMarketParams`, and each vault's `asset()` is checked before every deposit.

## Aave V4

| Contract | Address |
|---|---|
| Main Spoke (USDC market) | [`0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d`](https://arc.etherscan.io/address/0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d) |
| Forex Spoke (EURC collateral, USDC loan) | [`0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB`](https://arc.etherscan.io/address/0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB) |
| Core Hub | [`0x17288dfc86205301064577b98B02b81017e6F79C`](https://arc.etherscan.io/address/0x17288dfc86205301064577b98B02b81017e6F79C) |

## Swap routers

| Router | Address |
|---|---|
| KyberSwap MetaAggregationRouterV2 | [`0x6131b5fae19ea4f9d964eac0408e4408b66337b5`](https://arc.etherscan.io/address/0x6131b5fae19ea4f9d964eac0408e4408b66337b5) |
| De¹ router | [`0x6352a56caadc4f1e25cd6c75970fa768a3304e64`](https://arc.etherscan.io/address/0x6352a56caadc4f1e25cd6c75970fa768a3304e64) |
| Uniswap Universal Router 2.1.2 | [`0x8702463e73f74d0b6765abceb314ef07acb92650`](https://arc.etherscan.io/address/0x8702463e73f74d0b6765abceb314ef07acb92650) |
| LI.FI Diamond (read from LI.FI's API at runtime; this is the fallback) | [`0xA4072583658Fae592A3506A42431cb6316a8d40b`](https://arc.etherscan.io/address/0xA4072583658Fae592A3506A42431cb6316a8d40b) |

## Other chains

| Contract | Chain | Address |
|---|---|---|
| TokenMessengerWithFees (Earn from another chain, USDC into Gateway) | CCTP source chains | `0x71f54F818671cD0D7ea140Da213e5C8b5C92a408` |

USDC addresses and CCTP domains for every source chain of the native USDC bridge:

| Chain | CCTP domain | USDC |
|---|---|---|
| Ethereum | 0 | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` |
| Avalanche | 1 | `0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E` |
| Optimism | 2 | `0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85` |
| Arbitrum | 3 | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` |
| Base | 6 | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Polygon | 7 | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` |
| Unichain | 10 | `0x078D782b760474a361dDA0AF3839290b0EF57AD6` |
| Linea | 11 | `0x176211869cA2b568f2A7D4EE941E073a821EE1ff` |
| Codex | 12 | `0xd996633a415985DBd7D6D12f4A4343E31f5037cf` |
| Sonic | 13 | `0x29219dd400f2Bf60E5a23d13Be72B486D4038894` |
| World Chain | 14 | `0x79A02482A880bCE3F13e09Da970dC34db4CD24d1` |
| Monad | 15 | `0x754704Bc059F8C67012fEd69BC8A327a5aafb603` |
| Sei | 16 | `0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392` |
| XDC | 18 | `0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1` |
| HyperEVM | 19 | `0xb88339CB7199b77E23DB6E890353E22632Ba630f` |
| Ink | 21 | `0x2D270e6886d130D724215A266106e6832161EAEd` |
| Plume | 22 | `0x222365EF19F7947e5484218551B56bb3965Aa7aF` |
| Morph | 30 | `0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B` |
