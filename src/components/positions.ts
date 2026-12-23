import { createPublicClient, erc20Abi, formatUnits, http, parseAbi } from "viem";
import { arcMainnet } from "../chains";
import { AAVE_MAIN_SPOKE, CIRBTC, EURC, MARKETS, MORPHO_ABI, MORPHO_BLUE, USDC, VAULTS, VAULT_ABI, toAssetsUp } from "./morpho";

// Everything a wallet has on FlowFi's screens, read from the chain: wallet balances, Earn deposits, collateral, loans and
// the Circle Gateway balance. One rule runs through this file: a read that failed is "unknown", never 0. A wrong zero looks
// exactly like lost money, so callers get the name of what couldn't be read and show that instead.

/** The Aave V4 Forex market on Arc (EURC collateral, USDC loan). Same address as in AaveForexBorrow.tsx. */
export const FOREX_SPOKE = "0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB" as const;
const USYC = "0x8a5D989Bbb96929F689B0200f435f53dA42bF490" as const;

const SPOKE_READ_ABI = parseAbi([
  "struct Reserve { address underlying; address hub; uint16 assetId; uint8 decimals; uint24 collateralRisk; uint8 flags; uint32 dynamicConfigKey; }",
  "function getReserveCount() view returns (uint256)",
  "function getReserve(uint256 reserveId) view returns (Reserve)",
  "function getUserSuppliedAssets(uint256 reserveId, address user) view returns (uint256)",
  "function getUserTotalDebt(uint256 reserveId, address user) view returns (uint256)",
]);

export type GatewayToken = "USDC" | "EURC" | "cirBTC";
/** Where Gateway can hold each token (Circle's domain numbers). Must match the chain list in GatewayMainnet.tsx. */
export const GATEWAY_SOURCES: Record<GatewayToken, number[]> = {
  USDC: [26, 6, 0, 3, 1, 14], // Arc, Base, Ethereum, Arbitrum, Avalanche, World Chain
  EURC: [26, 6, 0, 1, 14],
  cirBTC: [26, 0],
};

/** Tokens on Arc that FlowFi bridges or swaps, besides the four with their own balance. All have 18 decimals. */
export const MORE_TOKENS = [
  { symbol: "WETH", address: "0x128cC466B61f542da60c70e3aA11c10e19B84EDB" },
  { symbol: "ARGUS", address: "0xeCe5cA8bf9220718E5727754026757512212cb3c" },
  { symbol: "AF", address: "0x75d658f8101fBE6DC217FBba7E20a0312af5Fa2E" },
  { symbol: "COOL", address: "0xEb64987643db71c76b2a2BE7E723DECC995E5b37" },
  { symbol: "ASTOCK", address: "0x4C9b47Dbd5933aa4574B2c27F82419E4DBBD0222" },
  { symbol: "TOLLY", address: "0xBc43CE8DEc648EA298C4275559b81D6261c90b67" },
] as const;

export interface Positions {
  earnUsd: number;
  earnEur: number;
  collBtc: number;
  collEur: number;
  debtUsd: number;
  debtEur: number;
  debtBtc: number;
  gateway: Record<GatewayToken, number>;
  /** Amounts of MORE_TOKENS in the wallet, only those that aren't 0. */
  tokens: Record<string, number>;
  /** What couldn't be read, in words for the screen. Empty = every number above is real. */
  unknown: string[];
}

export const emptyPositions = (): Positions => ({
  earnUsd: 0, earnEur: 0, collBtc: 0, collEur: 0, debtUsd: 0, debtEur: 0, debtBtc: 0,
  gateway: { USDC: 0, EURC: 0, cirBTC: 0 }, tokens: {}, unknown: [],
});

type Addr = `0x${string}`;
/** The two things this file needs from viem, so tests can stand in for the chain. */
export interface Reader {
  readContract(args: { address: Addr; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
}
const arcReader = () => createPublicClient({ chain: arcMainnet, transport: http(undefined, { batch: { batchSize: 10, wait: 8 }, timeout: 15_000 }) }) as unknown as Reader;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Which token each Aave reserve holds. It never changes for an existing reserve, so it is read once per visit.
// Matched by token address, not by position in the list, so a new reserve on Aave can't shift the numbers.
type SpokeToken = { id: bigint; token: GatewayToken };
const spokeTokens = new Map<string, Promise<SpokeToken[]>>();
function tokensOf(pc: Reader, spoke: Addr): Promise<SpokeToken[]> {
  let list = spokeTokens.get(spoke);
  if (!list) {
    list = (async () => {
      const count = (await pc.readContract({ address: spoke, abi: SPOKE_READ_ABI, functionName: "getReserveCount" })) as bigint;
      const all = await Promise.all(Array.from({ length: Number(count) }, async (_, i) => {
        const r = (await pc.readContract({ address: spoke, abi: SPOKE_READ_ABI, functionName: "getReserve", args: [BigInt(i)] })) as { underlying: string };
        const token: GatewayToken | null = same(r.underlying, USDC) ? "USDC" : same(r.underlying, EURC) ? "EURC" : same(r.underlying, CIRBTC) ? "cirBTC" : null;
        return token ? { id: BigInt(i), token } : null;
      }));
      return all.filter((x): x is SpokeToken => x !== null);
    })();
    spokeTokens.set(spoke, list);
    list.catch(() => spokeTokens.delete(spoke)); // a failed read is tried again next time
  }
  return list;
}
/** Tests only: forget what was read from another fake chain. */
export const resetPositionsCache = () => spokeTokens.clear();

async function readSpoke(pc: Reader, spoke: Addr, owner: Addr, p: Positions) {
  const rows = await Promise.all((await tokensOf(pc, spoke)).map(async ({ id, token }) => {
    const [supplied, debt] = (await Promise.all([
      pc.readContract({ address: spoke, abi: SPOKE_READ_ABI, functionName: "getUserSuppliedAssets", args: [id, owner] }),
      pc.readContract({ address: spoke, abi: SPOKE_READ_ABI, functionName: "getUserTotalDebt", args: [id, owner] }),
    ])) as [bigint, bigint];
    const n = (v: bigint) => Number(formatUnits(v, token === "cirBTC" ? 8 : 6));
    return { token, supplied: n(supplied), debt: n(debt) };
  }));
  const forex = same(spoke, FOREX_SPOKE);
  for (const r of rows) {
    if (r.token === "USDC") { p.earnUsd += r.supplied; p.debtUsd += r.debt; }
    // On the Forex market EURC is what the loan stands on; anywhere else it is a deposit like any other.
    else if (r.token === "EURC") { if (forex) p.collEur += r.supplied; else p.earnEur += r.supplied; p.debtEur += r.debt; }
    else { p.collBtc += r.supplied; p.debtBtc += r.debt; }
  }
}

async function readGateway(owner: Addr, token: GatewayToken, get: typeof fetch): Promise<number> {
  const domains = GATEWAY_SOURCES[token];
  const r = await get("https://gateway-api.circle.com/v1/balances", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, sources: domains.map((domain) => ({ domain, depositor: owner })) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`Gateway ${r.status}`);
  const rows = ((await r.json()) as { balances?: { balance?: unknown }[] })?.balances;
  if (!Array.isArray(rows)) throw new Error("Gateway: unexpected answer");
  return rows.reduce((t, b) => t + (Number(b?.balance) || 0), 0);
}

export async function loadPositions(owner: Addr, pc: Reader = arcReader(), get: typeof fetch = (...a) => fetch(...a)): Promise<Positions> {
  const p = emptyPositions();
  const missed = new Set<string>();
  // Each part adds its numbers only once it has all of them, and reports itself by name when it can't.
  const part = (name: string, read: (into: Positions) => Promise<void>) => {
    const into = emptyPositions();
    return read(into).then(() => {
      for (const k of ["earnUsd", "earnEur", "collBtc", "collEur", "debtUsd", "debtEur", "debtBtc"] as const) p[k] += into[k];
      for (const t of ["USDC", "EURC", "cirBTC"] as const) p.gateway[t] += into.gateway[t];
      Object.assign(p.tokens, into.tokens);
    }).catch(() => { missed.add(name); });
  };

  await Promise.all([
    ...VAULTS.filter((v) => v.kind === "morpho").map((v) => part(v.name, async (into) => {
      const shares = (await pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "balanceOf", args: [owner] })) as bigint;
      if (shares === 0n) return;
      const assets = (await pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "convertToAssets", args: [shares] })) as bigint;
      into[v.asset === "EURC" ? "earnEur" : "earnUsd"] += Number(formatUnits(assets, 6));
    })),
    ...MORE_TOKENS.map((t) => part(t.symbol, async (into) => {
      const held = (await pc.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [owner] })) as bigint;
      if (held > 0n) into.tokens[t.symbol] = Number(formatUnits(held, 18));
    })),
    part("Aave", (into) => readSpoke(pc, AAVE_MAIN_SPOKE, owner, into)),
    part("Aave Forex", (into) => readSpoke(pc, FOREX_SPOKE, owner, into)),
    ...(Object.keys(MARKETS) as (keyof typeof MARKETS)[]).map((k) => part("Morpho loans", async (into) => {
      const { id } = MARKETS[k];
      const pos = (await pc.readContract({ address: MORPHO_BLUE, abi: MORPHO_ABI, functionName: "position", args: [id, owner] })) as readonly bigint[];
      into.collBtc += Number(formatUnits(pos[2], 8));
      if (pos[1] === 0n) return;
      const mk = (await pc.readContract({ address: MORPHO_BLUE, abi: MORPHO_ABI, functionName: "market", args: [id] })) as readonly bigint[];
      into[k === "EURC" ? "debtEur" : "debtUsd"] += Number(formatUnits(toAssetsUp(pos[1], mk[2], mk[3]), 6));
    })),
    ...(Object.keys(GATEWAY_SOURCES) as GatewayToken[]).map((t) => part("Gateway", async (into) => { into.gateway[t] += await readGateway(owner, t, get); })),
  ]);
  p.unknown = [...missed];
  return p;
}

/** Wallet balances on Arc. null = that one couldn't be read (after viem's own retries). */
export interface WalletAmounts { usdc: bigint | null; eurc: bigint | null; usyc: bigint | null; cirbtc: bigint | null }
export async function loadWalletAmounts(owner: Addr, pc: Reader = arcReader()): Promise<WalletAmounts> {
  const read = (address: Addr) => pc.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
    .then((v) => (typeof v === "bigint" ? v : null))
    .catch((e) => { console.error("Arc balance read failed:", address, e); return null; });
  const [usdc, eurc, usyc, cirbtc] = await Promise.all([read(USDC), read(EURC), read(USYC), read(CIRBTC)]);
  return { usdc, eurc, usyc, cirbtc };
}
