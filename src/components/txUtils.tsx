import type { ReactNode } from "react";
import { ArrowUpRight, ArrowDownLeft, Repeat, Link2, ShieldCheck, Route as RouteIcon, PiggyBank, HandCoins } from "lucide-react";
import { decodeFunctionData, parseAbi } from "viem";
import { VAULTS, MORPHO_BLUE, VAULT_ABI, AAVE_SPOKE_ABI, MORPHO_ABI } from "./morpho";
import { lastMoveAt } from "../activity";
import { contactNameFor } from "../contacts";
import { knownContract } from "../arcContracts";
import { USDC_ADDRESS, EURC_ADDRESS, USYC_ADDRESS, CIRBTC_ADDRESS } from "../contracts";
import { ARC_MAINNET_CHAIN_ID } from "../chains";

// One token movement in or out of the user's address, from the explorer's token-transfer list.
export interface Transfer {
  symbol: string;
  amount: number;
  dir: "in" | "out";
  counterparty: string;
  /** The token's address. Arc rows only. */
  contract?: string;
}

export interface Tx {
  hash: string;
  method: string;
  age: string;
  ts: number;
  from: string;
  to: string;
  status: string;
  input: string;
  value: string;
  transfers?: Transfer[];
  // Set only for transactions on other chains (from Zerion, see fetchAllActivity); Arc rows leave these empty.
  chain?: string;
  chainName?: string;
  chainIcon?: string | null;
  explorer?: string | null;
  op?: string | null;
  app?: string | null;
  approve?: { symbol: string; amount: number } | null;
}

// Adds up a transaction's token movements per token and direction (a swap can be split across several transfers).
function summarize(tx: Tx) {
  const groups = new Map<string, Transfer>();
  for (const t of tx.transfers ?? []) {
    const key = t.dir + t.symbol;
    const g = groups.get(key);
    if (g) g.amount += t.amount;
    else groups.set(key, { ...t });
  }
  const all = [...groups.values()];
  return { ins: all.filter((g) => g.dir === "in"), outs: all.filter((g) => g.dir === "out") };
}
const BRIDGE_METHODS = ["0x57ecfd28", "0x8e0250ee"];


const KNOWN_TOKENS: Record<string, string> = {
  [USDC_ADDRESS.toLowerCase()]: "USDC",
  [EURC_ADDRESS.toLowerCase()]: "EURC",
  "0x3600000000000000000000000000000000000000": "USDC", // Arc Mainnet USDC
  "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1": "EURC", // Arc Mainnet EURC
  "0x8a5d989bbb96929f689b0200f435f53da42bf490": "USYC", // Arc Mainnet USYC
  "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": "cirBTC", // Arc Mainnet cirBTC
};

// Token decimals (default 6). cirBTC uses 8, so its amounts must be decoded differently.
const TOKEN_DECIMALS: Record<string, number> = {
  "0x171a4217b86a807a64eb94757db6849fb4bdbaa0": 8,
};
const decimalsOf = (addr: string) => TOKEN_DECIMALS[addr.toLowerCase()] ?? 6;

const METHOD_META: Record<string, { label: string; color: string }> = {
  "0xa9059cbb": { label: "Send", color: "#16A34A" },
  "0x095ea7b3": { label: "Approve", color: "#D97706" },
  "0x74b30078": { label: "Swap", color: "#7C3AED" },
  "0x9cd441da": { label: "Swap", color: "#7C3AED" },
  "0xe334e8dd": { label: "Escrow", color: "#5B21B6" },
  "0x8e0250ee": { label: "Bridge", color: "#5B21B6" },
  "0x57ecfd28": { label: "Bridge", color: "#5B21B6" },
};
/** Circle's TokenMessengerWithFees on the other chains: USDC on its way straight into an Arc vault or the Gateway balance. */
const DEPOSIT_FROM_ELSEWHERE = "0x71f54f818671cd0d7ea140da213e5c8b5c92a408";
/** The user finished such a deposit on Arc by hand: execute(bytes,bytes) on Circle's GenericExecutor. */
const finishedDeposit = (tx: Tx) => !tx.chain && tx.method === "0x1f6a1eb9" && (tx.to ?? "").toLowerCase() === "0xfa7be2f04f3ad4ca969260729c6d45b5625984a7";

/** Circle made the deposit on Arc for the user (from another chain, or from the Gateway balance): all the wallet sees is new vault shares. */
function depositedByCircle(tx: Tx) {
  const [t, ...more] = tx.transfers ?? [];
  if (tx.chain || !t || more.length || t.dir !== "in" || !/^0x0{40}$/.test(t.counterparty ?? "")) return undefined;
  return VAULTS.find((v) => v.kind === "morpho" && v.address.toLowerCase() === t.contract?.toLowerCase());
}

export const TYPE_ICON: Record<string, ReactNode> = {
  Send: <ArrowUpRight size={12} />,
  Receive: <ArrowDownLeft size={12} />,
  Swap: <Repeat size={12} />,
  Route: <RouteIcon size={12} />,
  Bridge: <Link2 size={12} />,
  Approve: <ShieldCheck size={12} />,
  Earn: <PiggyBank size={12} />,
  Deposit: <PiggyBank size={12} />,
  Borrow: <HandCoins size={12} />,
};

// Earn (Morpho vaults, Aave) and Borrow (Morpho market) transactions. The user's wallet calls these contracts
// directly, so the destination address tells which product it was and the call itself tells what was done.
// Amounts come from the actual token movements; the call's own amount is the fallback (e.g. for a failed tx).
const BASE_ASSETS = ["USDC", "EURC", "cirBTC"];
// Aave V4 Forex: EURC goes in as collateral, USDC comes out as the loan (AaveForexBorrow.tsx).
const FOREX_SPOKE = "0x4164ebcaf74670aa74c8d4f59de6157c0780f1bb";
const FOREX_ABI = parseAbi([
  "function supply(uint256 reserveId, uint256 amount, address onBehalfOf)",
  "function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf)",
  "function borrow(uint256 reserveId, uint256 amount, address onBehalfOf)",
  "function repay(uint256 reserveId, uint256 amount, address onBehalfOf)",
  "function setUsingAsCollateral(uint256 reserveId, bool usingAsCollateral, address onBehalfOf)",
]);
type ProtoAction = { kind: "Earn" | "Borrow"; text: ReactNode; amount: { text: string; tone: "in" | "out" } | null };

function protocolAction(tx: Tx): ProtoAction | null {
  const to = (tx.to ?? "").toLowerCase();
  const vault = VAULTS.find((v) => v.address.toLowerCase() === to);
  const isBlue = to === MORPHO_BLUE.toLowerCase();
  const isForex = to === FOREX_SPOKE;
  if (!vault && !isBlue && !isForex) return null;

  let fn: string | null = null;
  let args: readonly unknown[] = [];
  try {
    const abi = isForex ? FOREX_ABI : isBlue ? MORPHO_ABI : vault!.kind === "aave" ? AAVE_SPOKE_ABI : VAULT_ABI;
    const d = decodeFunctionData({ abi, data: tx.input as `0x${string}` });
    fn = d.functionName; args = (d.args ?? []) as readonly unknown[];
  } catch { /* not one of the calls FlowFi makes */ }

  const { ins, outs } = summarize(tx);
  const bIn = ins.find((t) => BASE_ASSETS.includes(t.symbol));
  const bOut = outs.find((t) => BASE_ASSETS.includes(t.symbol));
  const amt = (t: Transfer | undefined, raw: unknown, decimals: number, sym: string) => {
    if (t) return { n: t.amount, sym: t.symbol };
    if (typeof raw === "bigint" && raw > 0n) return { n: Number(raw) / 10 ** decimals, sym };
    return null;
  };
  const show = (a: { n: number; sym: string } | null) => a ? <>{formatAmount(a.n, 4)} <Tok s={a.sym} /></> : null;
  const money = (a: { n: number; sym: string } | null, tone: "in" | "out") =>
    a ? { text: `${tone === "in" ? "+" : "−"}${formatAmount(a.n, 4)} ${a.sym}`, tone } : null;

  if (vault) {
    const name = vault.name;
    if (fn === "deposit" || fn === "supply" || (!fn && bOut)) {
      const a = amt(bOut, fn === "supply" ? args[1] : args[0], 6, vault.asset);
      return { kind: "Earn", text: a ? <>Deposited {show(a)} into {name}</> : <>Deposited into {name}</>, amount: money(a, "out") };
    }
    if (fn === "withdraw" || fn === "redeem" || (!fn && bIn)) {
      const a = amt(bIn, fn === "withdraw" ? (vault.kind === "aave" ? null : args[0]) : null, 6, vault.asset);
      return { kind: "Earn", text: a ? <>Withdrew {show(a)} from {name}</> : <>Withdrew from {name}</>, amount: money(a, "in") };
    }
    return { kind: "Earn", text: <>{name} interaction</>, amount: null };
  }

  if (isForex) {
    // The call's own amount can be "everything" (the largest number there is), so only real token movements are quoted.
    const inn = amt(bIn, null, 6, "USDC"), out = amt(bOut, null, 6, "EURC");
    switch (fn) {
      case "supply": return { kind: "Borrow", text: out ? <>Added {show(out)} as collateral on Aave</> : <>Added collateral on Aave</>, amount: money(out, "out") };
      case "withdraw": return { kind: "Borrow", text: inn ? <>Withdrew {show(inn)} collateral from Aave</> : <>Withdrew collateral from Aave</>, amount: money(inn, "in") };
      case "borrow": return { kind: "Borrow", text: inn ? <>Borrowed {show(inn)} on Aave</> : <>Borrowed on Aave</>, amount: money(inn, "in") };
      case "repay": return { kind: "Borrow", text: out ? <>Repaid {show(out)} on Aave</> : <>Repaid a loan on Aave</>, amount: money(out, "out") };
      case "setUsingAsCollateral": return { kind: "Borrow", text: args[1] ? <>Turned on EURC as collateral on Aave</> : <>Turned off EURC as collateral on Aave</>, amount: null };
      default: return { kind: "Borrow", text: <>Aave Forex interaction</>, amount: null };
    }
  }

  const params = args[0] as { loanToken?: string; collateralToken?: string } | undefined;
  const loanSym = KNOWN_TOKENS[String(params?.loanToken ?? "").toLowerCase()] ?? "USDC";
  const collSym = KNOWN_TOKENS[String(params?.collateralToken ?? "").toLowerCase()] ?? "cirBTC";
  switch (fn) {
    case "supplyCollateral": {
      const a = amt(bOut, args[1], 8, collSym);
      return { kind: "Borrow", text: a ? <>Added {show(a)} as collateral</> : <>Added collateral</>, amount: money(a, "out") };
    }
    case "withdrawCollateral": {
      const a = amt(bIn, args[1], 8, collSym);
      return { kind: "Borrow", text: a ? <>Withdrew {show(a)} collateral</> : <>Withdrew collateral</>, amount: money(a, "in") };
    }
    case "borrow": {
      const a = amt(bIn, args[1], 6, loanSym);
      return { kind: "Borrow", text: a ? <>Borrowed {show(a)} against <Tok s={collSym} /></> : <>Borrowed <Tok s={loanSym} /></>, amount: money(a, "in") };
    }
    case "repay": {
      const a = amt(bOut, args[1], 6, loanSym);
      return { kind: "Borrow", text: a ? <>Repaid {show(a)}</> : <>Repaid <Tok s={loanSym} /></>, amount: money(a, "out") };
    }
    default:
      return { kind: "Borrow", text: <>Morpho interaction</>, amount: null };
  }
}

// CCTP domain IDs -> human-readable chain names (Circle's CCTP domain list).
const DOMAIN_NAMES: Record<number, string> = {
  0: "Ethereum Sepolia",
  3: "Arbitrum Sepolia",
  6: "Base Sepolia",
  26: "Arc Testnet",
};

// Mainnet CCTP domains (same numbering as NativeCctpBridge's source-chain list).
const DOMAIN_NAMES_MAINNET: Record<number, string> = {
  0: "Ethereum", 1: "Avalanche", 2: "Optimism", 3: "Arbitrum", 6: "Base", 7: "Polygon",
  10: "Unichain", 11: "Linea", 12: "Codex", 13: "Sonic", 14: "World Chain", 15: "Monad",
  16: "Sei", 18: "XDC", 19: "HyperEVM", 21: "Ink", 22: "Plume", 26: "Arc", 30: "Morph",
};

// LI.FI's router ("diamond") contract on Arc, from LI.FI's public chain list. Used only to label
// transactions sent to it as LI.FI routes. Looked up once; if it can't be found, those stay generic.
// LiFiDiamond on Arc, from LI.FI's public deployment list (lifinance/contracts, deployments/arc.json).
// Used when LI.FI's chain list doesn't include a diamondAddress for Arc.
const LIFI_DIAMOND_ARC = "0xa4072583658fae592a3506a42431cb6316a8d40b";

let diamondPromise: Promise<string | null> | null = null;
export function loadLifiDiamond(): Promise<string | null> {
  if (!diamondPromise) {
    diamondPromise = fetch("https://li.quest/v1/chains?chainTypes=EVM")
      .then((r) => r.json())
      .then((d) => {
        const c = (d?.chains ?? []).find((x: { id?: number; diamondAddress?: string }) => x.id === ARC_MAINNET_CHAIN_ID);
        return (c?.diamondAddress as string | undefined)?.toLowerCase() ?? LIFI_DIAMOND_ARC;
      })
      .catch(() => LIFI_DIAMOND_ARC);
  }
  return diamondPromise;
}

export function timeAgo(sec: number) {
  const diff = Math.floor(Date.now() / 1000) - sec;
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function shortAddr(addr: string) {
  return addr.length > 10 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

export function shortHash(h: string) {
  return h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h;
}

// Label/color for a transaction. Plain native transfers (empty calldata) are Send or Receive depending on
// direction; only a transaction with no recipient is a contract deployment.
export function metaFor(tx: Tx, me: string, diamond: string | null) {
  if (tx.chain) return otherChainMeta(tx);
  if (finishedDeposit(tx)) return { label: "Deposit", color: "#0B7A53" };
  const pa = protocolAction(tx);
  if (pa) return pa.kind === "Earn" ? { label: "Earn", color: "#0B7A53" } : { label: "Borrow", color: "#C2410C" };
  if (depositedByCircle(tx)) return { label: "Deposit", color: "#0B7A53" };
  if (tx.transfers?.length && !BRIDGE_METHODS.includes(tx.method)) {
    const { ins, outs } = summarize(tx);
    if (ins.length && outs.length) return { label: "Swap", color: "#7C3AED" };
    if (diamond && tx.to.toLowerCase() === diamond) return { label: "Route", color: "#6D5EF7" };
    if (ins.length) return { label: "Receive", color: "#0D9488" };
    if (outs.length) return { label: "Send", color: "#16A34A" };
  }
  if (tx.input === "0x" || tx.method === "0x") {
    if (!tx.to || tx.to === "—") return { label: "Deploy", color: "#4B5563" };
    return tx.from.toLowerCase() === me.toLowerCase()
      ? { label: "Send", color: "#16A34A" }
      : { label: "Receive", color: "#0D9488" };
  }
  if (diamond && tx.to.toLowerCase() === diamond) return { label: "Route", color: "#6D5EF7" };
  return METHOD_META[tx.method] ?? { label: "Contract", color: "#6B7280" };
}

// Reads the 32-byte word at `wordIndex` (0-based, after the 4-byte selector) from raw calldata.
function decodeWord(input: string, wordIndex: number): string | null {
  const start = 10 + wordIndex * 64;
  if (input.length < start + 64) return null;
  return input.slice(start, start + 64);
}

function decodeUint(input: string, wordIndex: number, decimals = 6): number | null {
  const word = decodeWord(input, wordIndex);
  if (!word) return null;
  try {
    const value = BigInt("0x" + word);
    return Number(value) / 10 ** decimals;
  } catch {
    return null;
  }
}

function decodeAddress(input: string, wordIndex: number): string | null {
  const word = decodeWord(input, wordIndex);
  if (!word) return null;
  return "0x" + word.slice(24);
}

export function formatAmount(n: number, max = 2): string {
  // Unlimited/near-unlimited approvals show as a word instead of a huge number.
  if (n > 1e12) return "unlimited";
  return n.toLocaleString("en-US", { maximumFractionDigits: max });
}

export function nativeValue(tx: Tx): number | null {
  try { return Number(BigInt(tx.value || "0")) / 1e18; } catch { return null; }
}

const tokStyle = { color: "#6D5EF7", fontWeight: 700 } as const;
const addrStyle = { color: "#6D5EF7", fontFamily: "ui-monospace, 'JetBrains Mono', monospace", fontSize: "0.94em" } as const;
const Tok = ({ s }: { s: string }) => <span style={tokStyle}>{s}</span>;
const Addr = ({ a }: { a: string }) => {
  const name = contactNameFor(a) ?? knownContract(a)?.name;
  return name ? <span style={{ fontWeight: 600 }}>{name}</span> : <span style={addrStyle}>{shortAddr(a)}</span>;
};

// Plain-English description of what a transaction did, decoded from the raw calldata.
// compact = leave the counterparty out of the text (for rows that show it on a second line).
export function describeTx(tx: Tx, me: string, network: "testnet" | "mainnet", diamond: string | null, compact = false): ReactNode {
  if (tx.chain) return describeOtherChain(tx, compact);
  if (finishedDeposit(tx)) return <>Finished a deposit from another chain</>;
  const tokenSymbol = KNOWN_TOKENS[tx.to.toLowerCase()] ?? "tokens";
  const domainNames = network === "mainnet" ? DOMAIN_NAMES_MAINNET : DOMAIN_NAMES;
  const pa = protocolAction(tx);
  if (pa) return pa.text;
  const into = depositedByCircle(tx);
  if (into) return <>Deposited into {into.name}</>;

  // Token movements from the explorer describe what actually happened (swaps, incoming tokens, bridge mints).
  if (tx.transfers?.length) {
    const { ins, outs } = summarize(tx);
    if (tx.method === "0x57ecfd28" && ins.length) return <>Received bridged {formatAmount(ins[0].amount, 4)} <Tok s={ins[0].symbol} /></>;
    if (!BRIDGE_METHODS.includes(tx.method)) {
      if (ins.length && outs.length) return <>Swapped {formatAmount(outs[0].amount, 4)} <Tok s={outs[0].symbol} /> for {formatAmount(ins[0].amount, 4)} <Tok s={ins[0].symbol} /></>;
      if (diamond && tx.to.toLowerCase() === diamond && outs.length) return <>LI.FI route · sent {formatAmount(outs[0].amount, 4)} <Tok s={outs[0].symbol} /></>;
      if (ins.length) {
        return compact
          ? <>Received {formatAmount(ins[0].amount, 4)} <Tok s={ins[0].symbol} /></>
          : <>Received {formatAmount(ins[0].amount, 4)} <Tok s={ins[0].symbol} /> from <Addr a={ins[0].counterparty} /></>;
      }
      if (outs.length) {
        return compact
          ? <>Sent {formatAmount(outs[0].amount, 4)} <Tok s={outs[0].symbol} /></>
          : <>Sent {formatAmount(outs[0].amount, 4)} <Tok s={outs[0].symbol} /> to <Addr a={outs[0].counterparty} /></>;
      }
    }
  }

  // Plain native USDC transfer (Arc's gas token): no calldata, just a value.
  if (tx.input === "0x" && tx.to && tx.to !== "—") {
    const amt = nativeValue(tx);
    const amtNode = amt !== null && amt > 0 ? <>{formatAmount(amt, 4)} <Tok s="USDC" /></> : <Tok s="USDC" />;
    const incoming = tx.from.toLowerCase() !== me.toLowerCase();
    if (compact) return incoming ? <>Received {amtNode}</> : <>Sent {amtNode}</>;
    return incoming
      ? <>Received {amtNode} from <Addr a={tx.from} /></>
      : <>Sent {amtNode} to <Addr a={tx.to} /></>;
  }

  if (diamond && tx.to.toLowerCase() === diamond) return <>LI.FI route · contract interaction</>;

  switch (tx.method) {
    case "0xa9059cbb": { // transfer(address,uint256)
      const amount = decodeUint(tx.input, 1, decimalsOf(tx.to));
      const recipient = decodeAddress(tx.input, 0);
      if (amount === null || !recipient) return <>Sent <Tok s={tokenSymbol} /></>;
      if (compact) return <>Sent {formatAmount(amount)} <Tok s={tokenSymbol} /></>;
      return <>Sent {formatAmount(amount)} <Tok s={tokenSymbol} /> to <Addr a={recipient} /></>;
    }
    case "0x095ea7b3": { // approve(address,uint256)
      const amount = decodeUint(tx.input, 1, decimalsOf(tx.to));
      const spender = decodeAddress(tx.input, 0);
      const amtText = amount === null ? "" : `${formatAmount(amount)} `;
      if (compact) return <>Approved {amtText}<Tok s={tokenSymbol} /> spend</>;
      return <>Approved {amtText}<Tok s={tokenSymbol} />{spender ? <> for spender <Addr a={spender} /></> : " for spending"}</>;
    }
    case "0x74b30078": { // swapUsdcToEurc(uint256)
      const amount = decodeUint(tx.input, 0);
      return amount === null ? <>Swapped <Tok s="USDC" /> for <Tok s="EURC" /></> : <>Swapped {formatAmount(amount)} <Tok s="USDC" /> for <Tok s="EURC" /></>;
    }
    case "0x9cd441da": { // swapEurcToUsdc(uint256)
      const amount = decodeUint(tx.input, 0);
      return amount === null ? <>Swapped <Tok s="EURC" /> for <Tok s="USDC" /></> : <>Swapped {formatAmount(amount)} <Tok s="EURC" /> for <Tok s="USDC" /></>;
    }
    case "0x8e0250ee": { // depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32)
      const amount = decodeUint(tx.input, 0);
      const domainWord = decodeWord(tx.input, 1);
      const domain = domainWord ? parseInt(domainWord, 16) : null;
      const chainName = domain !== null ? domainNames[domain] : null;
      if (amount === null) return <>Bridged <Tok s="USDC" /> via CCTP</>;
      return chainName ? <>Bridged {formatAmount(amount)} <Tok s="USDC" /> to {chainName}</> : <>Bridged {formatAmount(amount)} <Tok s="USDC" /> via CCTP</>;
    }
    case "0x57ecfd28": // receiveMessage(bytes,bytes): the amount is inside a nested CCTP message body, not decodable from top-level calldata.
      return <>Received bridged <Tok s="USDC" /></>;
    case "0xe334e8dd":
      return <>Escrow transaction</>;
    case "0x":
      return <>Deployed a contract</>;
    default:
      return <>Contract interaction</>;
  }
}

// Amount column: signed for real value movements, plain for approvals, dash when it can't be decoded.
export function amountCell(tx: Tx, me: string): { text: string; tone: "in" | "out" | "neutral" } | null {
  if (tx.chain && !tx.transfers?.length) {
    if (tx.approve && Number.isFinite(tx.approve.amount) && tx.approve.amount > 0) return { text: `${formatAmount(tx.approve.amount)} ${tx.approve.symbol}`, tone: "neutral" };
    return null;
  }
  const pa = protocolAction(tx);
  if (pa) return pa.amount;
  if (tx.transfers?.length && tx.method !== "0x8e0250ee") {
    const { ins, outs } = summarize(tx);
    if (ins.length) return { text: `+${formatAmount(ins[0].amount, 4)} ${ins[0].symbol}`, tone: "in" };
    if (outs.length) return { text: `−${formatAmount(outs[0].amount, 4)} ${outs[0].symbol}`, tone: "out" };
  }
  const symbol = KNOWN_TOKENS[tx.to.toLowerCase()] ?? "USDC";
  if (tx.input === "0x" && tx.to && tx.to !== "—") {
    const v = nativeValue(tx);
    if (v === null || v <= 0) return null;
    const incoming = tx.from.toLowerCase() !== me.toLowerCase();
    return { text: `${incoming ? "+" : "−"}${formatAmount(v, 4)} USDC`, tone: incoming ? "in" : "out" };
  }
  if (tx.method === "0xa9059cbb") {
    const a = decodeUint(tx.input, 1, decimalsOf(tx.to));
    return a === null ? null : { text: `−${formatAmount(a)} ${symbol}`, tone: "out" };
  }
  if (tx.method === "0x095ea7b3") {
    const a = decodeUint(tx.input, 1, decimalsOf(tx.to));
    return a === null ? null : { text: `${formatAmount(a)} ${symbol}`, tone: "neutral" };
  }
  if (tx.method === "0x74b30078" || tx.method === "0x9cd441da" || tx.method === "0x8e0250ee") {
    const a = decodeUint(tx.input, 0);
    if (a === null) return null;
    return { text: `${formatAmount(a)} ${tx.method === "0x9cd441da" ? "EURC" : "USDC"}`, tone: "neutral" };
  }
  return null;
}



// Raw explorer item -> Tx.
export function toTx(tx: any): Tx {
  return {
    hash: tx.hash,
    method: tx.methodId ?? "0x",
    age: tx.timeStamp ? timeAgo(Number(tx.timeStamp)) : "—",
    ts: Number(tx.timeStamp ?? 0),
    from: tx.from ?? "—",
    to: tx.to ?? "—",
    status: tx.txreceipt_status === "1" ? "ok" : tx.txreceipt_status === "0" ? "error" : "pending",
    input: tx.input ?? "0x",
    value: tx.value ?? "0",
  };
}

// Token this transaction is about, for an "Asset" column (null when it can't be told).
export function assetOf(tx: Tx): string | null {
  if (tx.chain && !tx.transfers?.length) return tx.approve?.symbol ?? null;
  const pa = protocolAction(tx);
  if (pa?.amount) return pa.amount.text.split(" ").pop() ?? null;
  if (tx.transfers?.length) {
    const { ins, outs } = summarize(tx);
    return (ins[0] ?? outs[0])?.symbol ?? null;
  }
  if (tx.input === "0x" && tx.to && tx.to !== "—") return nativeValue(tx) ? "USDC" : null;
  const sym = KNOWN_TOKENS[tx.to.toLowerCase()];
  return sym ?? null;
}

// Short "From 0x1a…b2c3" / "To 0x…" / "Spender 0x…" text for a table cell.
export function counterpartOf(tx: Tx, me: string): string {
  const isMe = (a: string) => a.toLowerCase() === me.toLowerCase();
  // Contract names are Arc addresses only; a row from another chain keeps its raw address.
  const nice = (a: string) => contactNameFor(a) ?? (tx.chain ? null : knownContract(a)?.name) ?? shortAddr(a);
  if (tx.chain) {
    const { ins, outs } = summarize(tx);
    if (outs.length && !ins.length && isDepositToArc(tx)) return "Via Circle";
    if (tx.app) return tx.app;
    if (ins.length && outs.length) return "Swap";
    if (ins.length && ins[0].counterparty) return `From ${nice(ins[0].counterparty)}`;
    if (outs.length && outs[0].counterparty) return `To ${nice(outs[0].counterparty)}`;
    return tx.to ? `To ${nice(tx.to)}` : "—";
  }
  if (finishedDeposit(tx) || depositedByCircle(tx)) return "Via Circle";
  const v = VAULTS.find((x) => x.address.toLowerCase() === (tx.to ?? "").toLowerCase());
  if (v) return v.name;
  if ((tx.to ?? "").toLowerCase() === MORPHO_BLUE.toLowerCase()) return "Morpho";
  if ((tx.to ?? "").toLowerCase() === FOREX_SPOKE) return "Aave Forex";
  if (tx.method === "0x57ecfd28") return "Circle CCTP";
  if (tx.transfers?.length && !BRIDGE_METHODS.includes(tx.method)) {
    const { ins, outs } = summarize(tx);
    if (ins.length && outs.length) return tx.to && tx.to !== "—" && !isMe(tx.to) ? `Via ${nice(tx.to)}` : "Swap";
    if (ins.length) return `From ${nice(ins[0].counterparty)}`;
    if (outs.length) return `To ${nice(outs[0].counterparty)}`;
  }
  if (tx.input === "0x" && tx.to && tx.to !== "—") return isMe(tx.from) ? `To ${nice(tx.to)}` : `From ${nice(tx.from)}`;
  if (tx.method === "0x095ea7b3") {
    const w = decodeAddress(tx.input, 0);
    return w ? `Spender ${nice(w)}` : "—";
  }
  if (tx.method === "0xa9059cbb") {
    const w = decodeAddress(tx.input, 0);
    return w ? `To ${nice(w)}` : "—";
  }
  return isMe(tx.from) ? (tx.to && tx.to !== "—" ? `To ${nice(tx.to)}` : "—") : `From ${nice(tx.from)}`;
}

const NATIVE_PSEUDO_TOKEN = "0xfffffffffffffffffffffffffffffffffffffffe";

// Official contracts of the assets FlowFi shows, on Arc Mainnet and Testnet. A token that uses one of these
// symbols from any other contract is a fake (for example a "USDC" airdropped to look like real money).
const OFFICIAL_TOKENS: Record<string, string[]> = {
  USDC: [USDC_ADDRESS.toLowerCase()],
  EURC: ["0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", EURC_ADDRESS.toLowerCase()],
  USYC: ["0x8a5d989bbb96929f689b0200f435f53da42bf490", USYC_ADDRESS.toLowerCase()],
  CIRBTC: ["0x171a4217b86a807a64eb94757db6849fb4bdbaa0", CIRBTC_ADDRESS.toLowerCase()],
};
const DOLLAR_TOKENS = new Set(["USDC", "EURC", "USYC"]);

const isZero = (v: unknown) => {
  try { return BigInt(String(v ?? "0")) === 0n; } catch { return false; }
};

// Address-poisoning and scam-airdrop guard, applied to token movements in transactions the user did not send:
// - a known symbol on a contract that isn't the official one (fake USDC, EURC, ...),
// - a symbol with look-alike non-Latin letters, or one that reads like a link or a "claim" prompt,
// - a dust amount of a dollar token, the usual bait to plant a look-alike address in someone's history.
function isSuspiciousTransfer(t: any, amount: number): boolean {
  const symbol = String(t.tokenSymbol ?? "");
  const contract = String(t.contractAddress ?? "").toLowerCase();
  if (/[^\x20-\x7E]/.test(symbol)) return true;
  if (/https?:|www\.|\.(com|io|xyz|org|net|app|finance|site|live|info)\b|claim|visit|reward|airdrop|voucher/i.test(symbol)) return true;
  const key = symbol.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const official = OFFICIAL_TOKENS[key];
  if (official && !official.includes(contract)) return true;
  if (DOLLAR_TOKENS.has(key) && amount > 0 && amount < 0.001) return true;
  return false;
}

// The user's activity on Arc: normal transactions merged with token transfers, newest first.
// A swap done through another app (Relay, for example) is often sent by that app's own address, so it only
// shows up as tokens leaving and arriving at the user's address, never as a transaction the user sent.
export async function fetchActivity(address: string, network: "testnet" | "mainnet", limit: number): Promise<Tx[]> {
  const base = `/api/arcscan-proxy?${network === "mainnet" ? "network=mainnet&" : ""}module=account`;
  const paging = `sort=desc&page=1&offset=${limit}&limit=${limit}`;
  const [txRes, tokRes] = await Promise.all([
    fetch(`${base}&action=txlist&address=${address}&${paging}`),
    fetch(`${base}&action=tokentx&address=${address}&${paging}`).catch(() => null),
  ]);
  if (!txRes.ok) throw new Error(`Arcscan returned ${txRes.status}`);
  const txData = await txRes.json();
  const rawTx: any[] = Array.isArray(txData.result) ? txData.result : [];

  let rawTok: any[] = [];
  try {
    if (tokRes && tokRes.ok) {
      const d = await tokRes.json();
      if (Array.isArray(d.result)) rawTok = d.result;
    }
  } catch { /* token transfers are an extra; the page still works without them */ }

  const me = address.toLowerCase();
  const items = new Map<string, Tx>();
  const sentByMe = new Set<string>();
  for (const raw of rawTx) {
    const sender = String(raw.from ?? "").toLowerCase();
    // A zero-value plain transfer someone else sent here carries nothing; it only plants their (often look-alike)
    // address in the history, so it is left out.
    if (sender !== me && (raw.input ?? "0x") === "0x" && isZero(raw.value)) continue;
    if (sender === me) sentByMe.add(raw.hash);
    items.set(raw.hash, toTx(raw));
  }

  for (const t of rawTok) {
    const from = String(t.from ?? "").toLowerCase();
    const to = String(t.to ?? "").toLowerCase();
    if (from !== me && to !== me) continue;
    // Arc also reports native USDC movements as transfers of a pseudo-token at 0xff…fe (18 decimals, no symbol).
    // The same movement already appears as a normal USDC transfer, so this duplicate is skipped.
    if (String(t.contractAddress ?? "").toLowerCase() === NATIVE_PSEUDO_TOKEN || !t.tokenSymbol || t.tokenDecimal === undefined || t.tokenDecimal === "") continue;
    // Zero-value token transfers are the classic address-poisoning trick (a transferFrom of 0 that makes it look as
    // if the user sent tokens to a look-alike address), so they never show.
    if (isZero(t.value)) continue;
    let amount: number;
    try { amount = Number(BigInt(t.value)) / 10 ** Number(t.tokenDecimal); } catch { continue; }
    if (!sentByMe.has(t.hash) && isSuspiciousTransfer(t, amount)) continue;
    const dir: "in" | "out" = to === me ? "in" : "out";
    const transfer: Transfer = { symbol: t.tokenSymbol, amount, dir, counterparty: dir === "in" ? t.from : t.to, contract: t.contractAddress };
    let tx = items.get(t.hash);
    if (!tx) {
      tx = {
        hash: t.hash, method: "0x", age: t.timeStamp ? timeAgo(Number(t.timeStamp)) : "—", ts: Number(t.timeStamp ?? 0),
        from: t.from ?? "—", to: t.to ?? "—", status: "ok", input: "0x", value: "0",
      };
      items.set(t.hash, tx);
    }
    tx.transfers = [...(tx.transfers ?? []), transfer];
  }

  return [...items.values()].sort((a, b) => b.ts - a.ts).slice(0, limit);
}


// ---- Other chains (Zerion) ----
// Bridges and swaps that never touch Arc (Base <-> Robinhood Chain, for example) are invisible to Arc's explorer.
// /api/zerion?kind=tx returns the wallet's transactions on every other chain, already reduced to plain fields.

// Apps whose sends and receives are cross-chain transfers, so the row says Bridge instead of Send/Receive.
const BRIDGE_APP = /bridge|relay|across|cctp|circle|li\.?fi|jumper|stargate|\beco\b|gas\.?zip|mayan|debridge|squid|socket|bungee|orbiter|\bhop\b|synapse|wormhole|layerzero/i;

const isDepositToArc = (tx: Tx) => (tx.to ?? "").toLowerCase() === DEPOSIT_FROM_ELSEWHERE || !!tx.transfers?.some((t) => t.counterparty?.toLowerCase() === DEPOSIT_FROM_ELSEWHERE);
function otherChainMeta(tx: Tx): { label: string; color: string } {
  const { ins, outs } = summarize(tx);
  const bridge = !!tx.app && BRIDGE_APP.test(tx.app);
  if (outs.length && !ins.length && isDepositToArc(tx)) return { label: "Deposit", color: "#0B7A53" };
  switch (tx.op) {
    case "trade": return { label: "Swap", color: "#7C3AED" };
    case "send": return bridge ? { label: "Bridge", color: "#5B21B6" } : { label: "Send", color: "#16A34A" };
    case "receive": return bridge ? { label: "Bridge", color: "#5B21B6" } : { label: "Receive", color: "#0D9488" };
    case "approve": case "revoke": return { label: "Approve", color: "#D97706" };
    case "deposit": case "withdraw": case "claim": return { label: "Earn", color: "#0B7A53" };
    default:
      if (ins.length && outs.length) return { label: "Swap", color: "#7C3AED" };
      if (bridge && (ins.length || outs.length)) return { label: "Bridge", color: "#5B21B6" };
      if (ins.length) return { label: "Receive", color: "#0D9488" };
      if (outs.length) return { label: "Send", color: "#16A34A" };
      return { label: "Contract", color: "#6B7280" };
  }
}

function describeOtherChain(tx: Tx, compact: boolean): ReactNode {
  const { ins, outs } = summarize(tx);
  const meta = otherChainMeta(tx);
  const amt = (t: Transfer) => <>{formatAmount(t.amount, 4)} <Tok s={t.symbol} /></>;
  const via = tx.app ? <> via {tx.app}</> : null;
  if (meta.label === "Swap" && ins.length && outs.length) return <>Swapped {amt(outs[0])} for {amt(ins[0])}{tx.app ? <> on {tx.app}</> : null}</>;
  if (meta.label === "Deposit") return <>Deposited {amt(outs[0])} on Arc</>;
  if (meta.label === "Bridge") {
    if (outs.length) return <>Bridged {amt(outs[0])}{via}</>;
    if (ins.length) return <>Received bridged {amt(ins[0])}{via}</>;
    return <>Bridge transaction{via}</>;
  }
  if (meta.label === "Approve") {
    const a = tx.approve;
    const what = a ? <>{Number.isFinite(a.amount) && a.amount > 0 ? `${formatAmount(a.amount)} ` : ""}<Tok s={a.symbol} /></> : <>tokens</>;
    return <>{tx.op === "revoke" ? "Revoked" : "Approved"} {what}{tx.app ? <> for {tx.app}</> : null}</>;
  }
  if (meta.label === "Earn") {
    const t = tx.op === "deposit" ? outs[0] : ins[0];
    const verb = tx.op === "deposit" ? "Deposited" : tx.op === "withdraw" ? "Withdrew" : "Claimed";
    const prep = tx.op === "deposit" ? " into " : " from ";
    return <>{verb}{t ? <> {amt(t)}</> : null}{tx.app ? <>{prep}{tx.app}</> : null}</>;
  }
  if (ins.length && !outs.length) return compact || !ins[0].counterparty ? <>Received {amt(ins[0])}</> : <>Received {amt(ins[0])} from <Addr a={ins[0].counterparty} /></>;
  if (outs.length && !ins.length) return compact || !outs[0].counterparty ? <>Sent {amt(outs[0])}</> : <>Sent {amt(outs[0])} to <Addr a={outs[0].counterparty} /></>;
  const op = tx.op ? tx.op.charAt(0).toUpperCase() + tx.op.slice(1) : "Contract interaction";
  return <>{op}{tx.app ? <> on {tx.app}</> : null}</>;
}

// Explorer link for a row: Arc's explorer for Arc, the chain's own explorer (from Zerion) otherwise.
export function txLink(tx: Tx): string | null {
  if (tx.chain) return tx.explorer ?? null;
  return `https://arc.etherscan.io/tx/${tx.hash}`;
}

// Home, Dashboard and History all ask on the same visit: one request per wallet per minute is shared.
const otherChainsCache = new Map<string, { at: number; p: Promise<Tx[]> }>();
function fetchOtherChains(address: string): Promise<Tx[]> {
  const key = address.toLowerCase();
  const hit = otherChainsCache.get(key);
  if (hit && hit.at > lastMoveAt() && Date.now() - hit.at < 60_000) return hit.p;
  const p = loadOtherChains(address, Date.now() - lastMoveAt() < 5 * 60_000);
  otherChainsCache.set(key, { at: Date.now(), p });
  p.catch(() => { if (otherChainsCache.get(key)?.p === p) otherChainsCache.delete(key); });
  return p;
}

async function loadOtherChains(address: string, justMoved: boolean): Promise<Tx[]> {
  const r = await fetch(`/api/zerion?kind=tx&address=${address}${justMoved ? "&maxage=10" : ""}`);
  if (!r.ok) throw new Error(`Zerion returned ${r.status}`);
  const d = await r.json();
  const out: Tx[] = [];
  for (const t of Array.isArray(d?.txs) ? d.txs : []) {
    if (typeof t?.hash !== "string" || typeof t?.chain !== "string" || !Number.isFinite(t?.ts)) continue;
    const transfers: Transfer[] = (Array.isArray(t.transfers) ? t.transfers : [])
      .filter((x: any) => (x?.dir === "in" || x?.dir === "out") && Number.isFinite(x?.amount) && x.amount > 0)
      .map((x: any) => ({ symbol: String(x.symbol ?? "?"), amount: Number(x.amount), dir: x.dir, counterparty: String(x.counterparty ?? "") }));
    out.push({
      hash: t.hash, method: "0x", age: timeAgo(t.ts), ts: t.ts, from: String(t.from ?? ""), to: String(t.to ?? ""),
      status: t.status === "ok" || t.status === "error" ? t.status : "pending", input: "0x", value: "0",
      transfers: transfers.length ? transfers : undefined,
      chain: t.chain, chainName: String(t.chainName ?? t.chain), chainIcon: typeof t.chainIcon === "string" ? t.chainIcon : null,
      explorer: typeof t.explorer === "string" && t.explorer.startsWith("https://") ? t.explorer : null,
      op: typeof t.op === "string" ? t.op : null, app: typeof t.app === "string" ? t.app : null,
      approve: t.approve && typeof t.approve.symbol === "string" ? { symbol: t.approve.symbol, amount: Number(t.approve.amount) } : null,
    });
  }
  return out;
}

// Arc activity (Arc's explorer) merged with the user's transactions on other chains (Zerion), newest first.
// Either source can fail on its own: the other one still shows. Only when Arc fails and nothing else is
// available does this throw Arc's error, so the page explains what went wrong exactly as before.
export async function fetchAllActivity(address: string, limit: number): Promise<Tx[]> {
  const [arc, other] = await Promise.allSettled([fetchActivity(address, "mainnet", limit), fetchOtherChains(address)]);
  const arcTxs = arc.status === "fulfilled" ? arc.value : [];
  const otherTxs = other.status === "fulfilled" ? other.value : [];
  if (arc.status === "rejected" && otherTxs.length === 0) throw arc.reason;
  const seen = new Set<string>();
  const all: Tx[] = [];
  for (const tx of [...arcTxs, ...otherTxs]) {
    const key = `${tx.chain ?? "arc"}:${tx.hash.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(tx);
  }
  return all.sort((a, b) => b.ts - a.ts).slice(0, limit);
}
