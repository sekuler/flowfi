// The chains of the USDC bridge against Circle's own list (Bridge Kit): one wrong chain number or letter and the wallet is
// sent to the wrong network, or the balance and the transfer fail.
import { expect, it } from "vitest";
import * as circle from "@circle-fin/bridge-kit/chains";
import { isAddress } from "viem";
import { SOURCE_CHAINS } from "./cctpSourceChains";

type Known = { chainId?: number; isTestnet?: boolean; usdcAddress?: string; cctp?: { domain: number } | null };
const known = (Object.values(circle) as Known[]).filter((c) => c && typeof c === "object" && c.isTestnet === false && c.cctp);

it.each(SOURCE_CHAINS.map((c) => [c.name, c] as const))("%s has Circle's chain number, domain and USDC", (_name, c) => {
  expect(known.length).toBeGreaterThan(15);
  const k = known.find((x) => x.cctp!.domain === c.domain && x.chainId);
  expect(k && { id: k.chainId, usdc: k.usdcAddress!.toLowerCase() }).toEqual({ id: c.chain.id, usdc: c.usdc.toLowerCase() });
  expect(isAddress(c.usdc)).toBe(true); // capital letters are a checksum, and viem refuses an address where it is wrong
});
