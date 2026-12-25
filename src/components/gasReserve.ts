// Gas kept back when sending a chain's own coin (ETH, SOL, BTC...) with MAX/%: LI.FI's own recommendation
// for that chain, exactly what the LI.FI widget reserves. Cached for a minute.
const gasCache = new Map<number, { at: number; amount: bigint }>();
export async function gasReserve(chainId: number): Promise<bigint> {
  const hit = gasCache.get(chainId);
  if (hit && Date.now() - hit.at < 60_000) return hit.amount;
  const d = await fetch(`/api/lifi-proxy/gas/suggestion/${chainId}`).then((r) => r.json()).catch(() => null);
  const raw = d?.recommended?.amount;
  const amount = typeof raw === "string" && /^\d+$/.test(raw) ? BigInt(raw) : 0n;
  gasCache.set(chainId, { at: Date.now(), amount });
  return amount;
}
