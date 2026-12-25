// Names of the contracts FlowFi's own transactions go through on Arc Mainnet, so the screens can say "Circle CCTP"
// instead of 0x81d4…. Every address is in ADDRESSES.md or in the file that uses it.
import { VAULTS, MORPHO_BLUE } from "./components/morpho";

export type ContractKind = "flowfi" | "swap" | "bridge" | "earn" | "borrow" | "gateway" | "deposit" | "batch" | "token";
export interface KnownContract { name: string; kind: ContractKind }

const LIST: [string, string, ContractKind][] = [
  ["0x053bd67670f6c85facbdff65721ecfb5a3ef50a6", "FlowFi Route", "swap"], // FlowFiSplitRouter
  ["0xe1aec7af5da3b981a8e627ffadc9b980c499b761", "FlowFi batch payment", "batch"], // FlowFiMultiSend
  ["0x6131b5fae19ea4f9d964eac0408e4408b66337b5", "KyberSwap", "swap"],
  ["0x6352a56caadc4f1e25cd6c75970fa768a3304e64", "De¹", "swap"],
  ["0x8702463e73f74d0b6765abceb314ef07acb92650", "Uniswap", "swap"],
  ["0xa4072583658fae592a3506a42431cb6316a8d40b", "LI.FI", "swap"], // LiFiDiamond: also used for cross-chain routes
  ["0x28b5a0e9c621a5badaa536219b3a228c8168cf5d", "Circle CCTP", "bridge"], // TokenMessengerV2
  ["0x81d40f21f12a8f0e3252bccb954d722d4c464b64", "Circle CCTP", "bridge"], // MessageTransmitterV2
  ["0x71f54f818671cd0d7ea140da213e5c8b5c92a408", "Circle CCTP", "bridge"], // TokenMessengerWithFees
  ["0x431871229103b780868f8c6bb820cd16ecf942bc", "Circle CCTP", "bridge"], // CrossChainTokenService (EURC, cirBTC, WETH)
  ["0xfa7be2f04f3ad4ca969260729c6d45b5625984a7", "Circle deposit", "deposit"], // GenericExecutor (post-mint actions: USDC that arrives goes straight into a vault or Gateway)
  ["0x16529813203f77e036576666336554a1210dce4d", "Circle deposit", "deposit"], // DepositForHandler (the same)
  ["0x77777777dcc4d5a8b6e418fd04d8997ef11000ee", "Circle Gateway", "gateway"], // Gateway Wallet
  ["0x2222222d7164433c4c09b0b0d809a9b52c04c205", "Circle Gateway", "gateway"], // Gateway Minter
  ["0x4164ebcaf74670aa74c8d4f59de6157c0780f1bb", "Aave Forex", "borrow"],
  [MORPHO_BLUE.toLowerCase(), "Morpho", "borrow"],
  ...VAULTS.map((v): [string, string, ContractKind] => [v.address.toLowerCase(), v.name, "earn"]),
  ["0x3600000000000000000000000000000000000000", "USDC", "token"],
  ["0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", "EURC", "token"],
  ["0x171a4217b86a807a64eb94757db6849fb4bdbaa0", "cirBTC", "token"],
  ["0x8a5d989bbb96929f689b0200f435f53da42bf490", "USYC", "token"],
];

const KNOWN = new Map(LIST.map(([address, name, kind]) => [address, { name, kind } as KnownContract]));

export const knownContract = (address: string | null | undefined): KnownContract | null => KNOWN.get(String(address ?? "").toLowerCase()) ?? null;
