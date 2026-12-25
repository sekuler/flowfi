// Contracts the Flow Print recognises, by what using them means. The same list as src/arcContracts.ts;
// src/components/print/printApi.test.ts fails if the two ever differ.
const POOLS = {
  '0x053bd67670f6c85facbdff65721ecfb5a3ef50a6': 'swap', // FlowFiSplitRouter
  '0x6131b5fae19ea4f9d964eac0408e4408b66337b5': 'swap', // KyberSwap
  '0x6352a56caadc4f1e25cd6c75970fa768a3304e64': 'swap', // De¹
  '0x8702463e73f74d0b6765abceb314ef07acb92650': 'swap', // Uniswap
  '0xa4072583658fae592a3506a42431cb6316a8d40b': 'swap', // LI.FI
  '0xe1aec7af5da3b981a8e627ffadc9b980c499b761': 'batch', // FlowFiMultiSend
  '0x28b5a0e9c621a5badaa536219b3a228c8168cf5d': 'bridge', // CCTP TokenMessengerV2
  '0x81d40f21f12a8f0e3252bccb954d722d4c464b64': 'bridge', // CCTP MessageTransmitterV2
  '0x71f54f818671cd0d7ea140da213e5c8b5c92a408': 'bridge', // CCTP TokenMessengerWithFees
  '0x431871229103b780868f8c6bb820cd16ecf942bc': 'bridge', // CCTP CrossChainTokenService
  '0xfa7be2f04f3ad4ca969260729c6d45b5625984a7': 'deposit', // GenericExecutor
  '0x16529813203f77e036576666336554a1210dce4d': 'deposit', // DepositForHandler
  '0x77777777dcc4d5a8b6e418fd04d8997ef11000ee': 'gateway', // Gateway Wallet
  '0x2222222d7164433c4c09b0b0d809a9b52c04c205': 'gateway', // Gateway Minter
  '0x34cd04070dd72b14e241112f6d83812df5af7fcd': 'borrow', // Morpho Blue
  '0x4164ebcaf74670aa74c8d4f59de6157c0780f1bb': 'borrow', // Aave V4 Forex Spoke
  '0x8e357432cc12ff425c36432f312968aeb16112af': 'earn', // Galaxy USDC
  '0x5befab92a5a3d60f578cb51eeb4e4fd50a1e3123': 'earn', // Keyrock Prime USDC
  '0x7610094b846657dcf166d59e42973db52c7015f9': 'earn', // Bitwise Premium RWA USDC
  '0xb843bdc3a87a05e77e07df9fe48928b3a34b134d': 'earn', // Aave V4 Main Spoke
  '0xbeef00be37bde921bae06fad223125bab16c41d1': 'earn', // Steakhouse Prime EURC
  '0x05863f54b05e96092069ef30c9ca6060336e50b9': 'earn', // Gauntlet EURC Prime
};
const knownPool = (address) => {
  const kind = POOLS[String(address ?? '').toLowerCase()];
  return kind ? { kind } : null;
};
module.exports = { POOLS, knownPool };
