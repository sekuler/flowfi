import { useEffect, useState } from "react";
import { BaseError, ContractFunctionRevertedError, createPublicClient, getAddress, http, toCoinType, type Address } from "viem";
import { mainnet } from "viem/chains";
import { getEnsAddress } from "viem/ens";

// Finds the address behind a wallet name such as ali.eth (Ethereum Name Service). Used by Send and by the Copilot.
//
// What is sent can't be taken back, so one wrong answer must not be enough: two independent public Ethereum nodes have to
// give the same one. A name can hold another address for each network, so the one for the network it is sent on comes first.
// Without it the Ethereum address is used, but only when it is an ordinary wallet: the same key owns it on every network.
// A smart contract wallet exists only where it was made, and what is sent to its address elsewhere can be lost.

/** ali.eth, pay.ali.eth, ali.base.eth */
export const isWalletName = (s: string) => /^[^\s@/:,;'’"]+\.eth$/i.test(s.trim()) && s.trim().length <= 100;

// The nodes FlowFi already uses for Ethereum: viem's own, the one of the approvals check, and the second one LI.FI lists.
const NODES = ["https://ethereum.reth.rs/rpc", "https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"];
const KEEP_MS = 5 * 60_000;

export class NameProblem extends Error {}
type Records = { own: Address | null; eth: Address | null; contract: boolean };

/** What the name says according to one node. Throws when the node (or the name's own server) didn't answer. */
async function ask(node: string, name: string, chainId: number): Promise<Records> {
  const pc = createPublicClient({ chain: mainnet, transport: http(node, { timeout: 8_000, retryCount: 1 }) });
  const read = async (coinType?: bigint): Promise<Address | null> => {
    try { return await getEnsAddress(pc, { name, coinType, strict: true }); } catch (e) {
      const cause = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
      const why = cause instanceof ContractFunctionRevertedError ? cause.data?.errorName ?? "" : "";
      if (["ResolverError", "ResolverNotContract", "ResolverNotFound", "UnsupportedResolverProfile"].includes(why)) return null; // nothing is set
      throw e;
    }
  };
  const [own, eth] = await Promise.all([chainId === 1 ? null : read(toCoinType(chainId)), read()]);
  if (own || !eth || chainId === 1) return { own, eth, contract: false };
  const code = await pc.getCode({ address: eth });
  return { own, eth, contract: !!code && code !== "0x" && !/^0xef0100/i.test(code) }; // EIP-7702: still an ordinary wallet
}

const kept = new Map<string, { at: number; found: Promise<Address> }>();

/** The address a name stands for on this network. Throws a NameProblem that can be shown as it is. */
export function findWallet(name: string, chain: { id: number; name: string }): Promise<Address> {
  const key = `${name.trim().toLowerCase()}|${chain.id}`, hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.found;
  const found = find(name.trim(), chain);
  kept.set(key, { at: Date.now(), found });
  found.catch(() => kept.delete(key));
  return found;
}

async function find(typed: string, chain: { id: number; name: string }): Promise<Address> {
  let name: string;
  // Refuses letters that only look like others (аli.eth with a Cyrillic а).
  try { name = (await import("viem/ens")).normalize(typed); } catch { throw new NameProblem(`${typed} isn't a valid name.`); }
  if (!isWalletName(name)) throw new NameProblem(`${typed} isn't a valid name.`);

  const same = (a: Records, b: Records) => JSON.stringify(a) === JSON.stringify(b), said: Records[] = [];
  const take = (r: PromiseSettledResult<Records>[]) => { for (const x of r) if (x.status === "fulfilled") said.push(x.value); };
  take(await Promise.allSettled(NODES.slice(0, 2).map((n) => ask(n, name, chain.id))));
  if (said.length < 2 || !same(said[0], said[1])) take(await Promise.allSettled([ask(NODES[2], name, chain.id)]));
  const r = said.find((a, i) => said.some((b, j) => j > i && same(a, b)));
  if (!r) throw new NameProblem(`Couldn't look up ${name} safely just now. Try again, or paste the address.`);

  const to = r.own ?? r.eth;
  if (!to) throw new NameProblem(`There is no wallet address behind ${name}. Check the spelling.`);
  if (r.contract) throw new NameProblem(`${name} is a smart contract wallet on Ethereum and gives no address for ${chain.name}. Ask for the address on ${chain.name} and paste it.`);
  return getAddress(to);
}

export interface FoundName { state: "looking" | "found" | "failed"; address?: Address; problem?: string }
/** null while there is no complete name in the field. */
export function useWalletName(text: string | null, chain: { id: number; name: string }): FoundName | null {
  const name = text && isWalletName(text) ? text.trim() : null, key = name && `${name.toLowerCase()}|${chain.id}`;
  const [got, setGot] = useState<{ key: string; found: FoundName } | null>(null);
  const { id, name: network } = chain;
  useEffect(() => {
    if (!name || !key) return;
    let on = true;
    const t = setTimeout(() => {
      findWallet(name, { id, name: network }).then((address): FoundName => ({ state: "found", address }), (e): FoundName => ({ state: "failed", problem: e instanceof NameProblem ? e.message : `Couldn't look up ${name} just now.` }))
        .then((found) => { if (on) setGot({ key, found }); });
    }, 350);
    return () => { on = false; clearTimeout(t); };
  }, [name, key, id, network]);
  if (!key) return null;
  return got?.key === key ? got.found : { state: "looking" }; // an answer about another name is never shown
}
