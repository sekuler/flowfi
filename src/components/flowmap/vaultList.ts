import { createPublicClient, formatUnits, http } from "viem";
import { arcMainnet } from "../../chains";
import { AAVE_SPOKE_ABI, AAVE_USDC_RESERVE_ID, VAULTS, VAULT_ABI, fetchAaveUsdcApy, fetchVaultApy } from "../morpho";
import type { Vault } from "./mapModel";

/** A vault as the map lists it. apy / mine: undefined while loading, null when it couldn't be read. */
export interface VaultRow extends Vault { curator: string; apy?: number | null; mine?: string | null }

export const VAULT_ROWS: VaultRow[] = VAULTS.map((v) => ({ key: v.key, name: v.name, asset: v.asset, kind: v.kind, logo: v.logo, curator: v.curator }));

/** What a wallet has in one vault, in the vault's own token (USDC and EURC both have 6 decimals). */
export async function depositIn(key: string, owner: `0x${string}`, pc = createPublicClient({ chain: arcMainnet, transport: http(undefined, { batch: true, timeout: 15_000 }) })): Promise<bigint> {
  const v = VAULTS.find((x) => x.key === key)!;
  if (v.kind === "aave") return pc.readContract({ address: v.address, abi: AAVE_SPOKE_ABI, functionName: "getUserSuppliedAssets", args: [AAVE_USDC_RESERVE_ID, owner] });
  const shares = await pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "balanceOf", args: [owner] });
  return shares > 0n ? pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "convertToAssets", args: [shares] }) : 0n;
}

/** Reads each vault's rate and the user's deposit in it (owner null: only the rates), one answer at a time as they arrive. Same sources as the Earn page. */
export function loadVaultRows(owner: `0x${string}` | null, got: (key: string, part: Pick<VaultRow, "apy"> | Pick<VaultRow, "mine">) => void) {
  const pc = createPublicClient({ chain: arcMainnet, transport: http(undefined, { batch: true, timeout: 15_000 }) });
  for (const v of VAULTS) {
    (v.kind === "aave" ? fetchAaveUsdcApy() : fetchVaultApy(v.address)).catch(() => null).then((apy) => got(v.key, { apy }));
    if (!owner) continue;
    depositIn(v.key, owner, pc).then((n) => formatUnits(n, 6)).catch(() => null).then((m) => got(v.key, { mine: m }));
  }
}
