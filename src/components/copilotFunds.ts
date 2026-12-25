import { createPublicClient, erc20Abi, formatUnits, http, parseUnits, type Chain } from "viem";
import { robinhood } from "viem/chains";
import { arcMainnet } from "../chains";
import { ARC, coinIn, coinOn, netOf, vaultOf, type Move } from "../copilotMoves";
import type { Amount } from "../copilotCommand";
import { gatewayBalances } from "../gatewayEarn";
import { SOURCE_CHAINS } from "./cctpSourceChains";
import { depositIn } from "./flowmap/vaultList";
import { gasReserve } from "./gasReserve";
import { chainsFor, DECIMALS, type GToken } from "./gatewayChains";
import { VAULT_ABI } from "./morpho";

// What there is to move, read before the Copilot shows an amount, so "half" and "all" become real numbers and a card
// never offers something the wallet doesn't have.

const ARC_USDC = ARC.coins[0].address!.toLowerCase();
const ARC_GAS = 50_000n; // 0.05 USDC stays for the network fee on Arc, the same as on the Swap and Earn pages
const chainOf = (key: string): Chain => (key === "arc" ? arcMainnet : key === "robinhood" ? robinhood : SOURCE_CHAINS.find((c) => c.key === key)!.chain);
const clientOf = (key: string) => createPublicClient({ chain: chainOf(key), transport: http(undefined, { timeout: 12_000 }) });

/** The coin's balance on a network and whether there is something to pay the fees with. Throws when the network doesn't answer. */
export async function balanceOn(key: string, symbol: string, owner: `0x${string}`): Promise<{ have: bigint; decimals: number; gas: bigint }> {
  const pc = clientOf(key), coin = coinIn(key, symbol) ?? (symbol === "USDC" ? { address: SOURCE_CHAINS.find((c) => c.key === key)?.usdc } : undefined);
  if (!coin || coin.address === undefined) throw new Error(`${symbol} isn't known on ${key}`); // never taken for the network's own coin
  const token = coin.address as `0x${string}` | null;
  if (!token) { const have = await pc.getBalance({ address: owner }); return { have, decimals: 18, gas: have }; }
  const known = symbol === "USDC" || symbol === "EURC" ? 6 : symbol === "cirBTC" ? 8 : null;
  const [have, decimals, gas] = await Promise.all([
    pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    known ?? pc.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
    pc.getBalance({ address: owner }),
  ]);
  return { have, decimals, gas };
}

export const gatewayOn = (owner: string, token: GToken) => gatewayBalances(owner, token, chainsFor(token), DECIMALS[token]);

export interface Funds { have: bigint; decimals: number; /** Stays behind for the network fee. */ keep: bigint; /** false: nothing to pay the network fee with. */ gas: boolean; /** The coin that is missing on the other side to move it on from there. */ dry?: string; /** The vault holds another coin than FlowFi thinks: no deposit. */ bad?: boolean }

export async function fundsFor(m: Move, owner: `0x${string}`): Promise<Funds> {
  if (m.do === "out" && m.place === "earn") {
    const [have, arc] = await Promise.all([depositIn(m.vault, owner), balanceOn("arc", "USDC", owner)]);
    return { have, decimals: 6, keep: 0n, gas: arc.have > 0n };
  }
  if (m.do === "send" && !m.balance) {
    const native = coinIn(m.on, m.token)?.address === null;
    const [b, reserve] = await Promise.all([balanceOn(m.on, m.token, owner), native ? gasReserve(netOf(m.on).chainId) : 0n]);
    // The Send screen wants at least this much of the network's own coin left (SendOnArc.tsx, NATIVE_GAS_BUFFER).
    const least = m.token === "AVAX" ? 10n ** 16n : 3n * 10n ** 14n;
    return { have: b.have, decimals: b.decimals, gas: b.gas > 0n, keep: native ? (reserve > least ? reserve : least) : m.on === "arc" && m.token === "USDC" ? ARC_GAS : 0n };
  }
  // The Earn page makes the same check before it offers a deposit (MorphoMainnet.tsx, assetOk).
  const bad = m.do === "in" && m.place === "earn" && m.from !== "arc" ? clientOf("arc").readContract({ address: vaultOf(m.vault).address, abi: VAULT_ABI, functionName: "asset" }).then((a) => a.toLowerCase() !== ARC_USDC) : false;
  if (m.do === "send" || m.do === "out" || (m.do === "in" && m.from === "gateway")) {
    const token = (m.do === "send" || m.place === "gateway" ? m.token : "USDC") as GToken, at = (m as { balance?: string }).balance!;
    const [all, wrong] = await Promise.all([gatewayOn(owner, token), bad]);
    return { have: all[at] ?? 0n, decimals: DECIMALS[token], keep: 0n, gas: true, bad: wrong }; // Circle takes its fee from the balance
  }
  const token = m.do === "bridge" || m.place === "gateway" ? m.token : vaultOf(m.vault).asset, native = !!coinOn(m.from, token) && coinOn(m.from, token)!.address === null;
  const there = m.do === "bridge" && m.to !== "arc" && m.to !== m.from && coinOn(m.to, m.as)!.address !== null ? clientOf(m.to).getBalance({ address: owner }).catch(() => null)
    : m.do === "bridge" && m.to === "arc" && m.as !== "USDC" ? balanceOn("arc", "USDC", owner).then((b) => b.have, () => null) : null;
  const [b, reserve, dry, wrong] = await Promise.all([balanceOn(m.from, token, owner), native ? gasReserve(netOf(m.from).chainId) : 0n, there, bad]);
  return {
    have: b.have, decimals: b.decimals, gas: b.gas > 0n, bad: wrong, keep: native ? reserve : m.from === "arc" && token === "USDC" ? ARC_GAS : 0n,
    ...(dry === 0n && m.do === "bridge" ? { dry: netOf(m.to).gasCoin } : {}),
  };
}

/** Two decimals for dollars and euros, six for the others, cut and never rounded up: 7.23 USDC, 0.001285 ETH. */
export function shorten(raw: bigint, symbol: string, decimals: number): bigint {
  const places = Math.min(decimals, /USD|EUR/.test(symbol) ? 2 : 6), step = 10n ** BigInt(decimals - places), cut = raw - (raw % step);
  return cut > 0n ? cut : raw;
}

/** The most that can go. */
export const roomIn = (f: Funds) => (f.have > f.keep ? f.have - f.keep : 0n);

/** The amount of the sentence in the coin's own units. "fine": more decimals than the coin has. `whole`: everything, to the last bit. */
export function amountIn(a: Exclude<Amount, { either: unknown }>, f: Funds, symbol: string, whole = false): bigint | "fine" {
  if ("exact" in a) return (a.exact.split(".")[1]?.length ?? 0) > f.decimals ? "fine" : parseUnits(a.exact, f.decimals);
  const room = roomIn(f);
  if (a.part >= 1) return whole ? room : shorten(room, symbol, f.decimals);
  const v = shorten((f.have * BigInt(Math.round(a.part * 10_000))) / 10_000n, symbol, f.decimals);
  return v < room ? v : shorten(room, symbol, f.decimals);
}
export const plain = (v: bigint, decimals: number) => formatUnits(v, decimals);
