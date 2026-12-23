// @vitest-environment happy-dom
// The warning shown when a wallet has handed control to a contract (EIP-7702): official wallets must not trigger it,
// anything else must, on every chain that is checked and on the wallet's own chain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAddress } from "viem";
import { close, json, open, text, wait } from "../test/bridgeHarness";
import DelegationGuard, { KNOWN_DELEGATES } from "./DelegationGuard";

const ME = "0x1111111111111111111111111111111111111111", DRAINER = "0x2222222222222222222222222222222222222222";
const WARNING = "Your wallet is linked to an unknown contract";
const code = (delegate: string) => `0xef0100${delegate.slice(2)}`;
/** Arc answers with `arc`, the other public RPCs with `rest`. */
const network = (arc: string, rest = "0x") => vi.stubGlobal("fetch", vi.fn(async (u: string) => json({ jsonrpc: "2.0", id: 1, result: u.startsWith("/api/rpc-proxy") ? arc : rest })));
const show = async (provider?: object) => { await open(DelegationGuard, { address: ME, provider: provider as never }); await wait(100); expect(fetch).toHaveBeenCalledTimes(6); };
beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("EIP-7702 warning", () => {
  it("lists valid addresses in the lowercase form they are compared in", () => {
    for (const a of Object.keys(KNOWN_DELEGATES)) { expect(isAddress(a)).toBe(true); expect(a).toBe(a.toLowerCase()); }
  });
  it.each([
    ["Alchemy v1.0.0", "0x69007702764179f14F51cdce752f4f775d74E139"], ["Alchemy v1.1.0", "0x77021100bD87b7008E5E1989d0eB38555d0d0000"],
    ["Uniswap v1.0.0", "0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00"], ["Uniswap v1.1.0", "0x000000005c84F8Fd50b21CAC312528A64437030e"],
    ["Trust Wallet", "0xD2e28229F6f2c235e57De2EbC727025A1D0530FB"], ["Ambire", "0x5A7FC11397E9a8AD41BF10bf13F22B0a63f96f6d"],
    ["MetaMask", "0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B"],
  ])("says nothing for %s", async (_, a) => { network(code(a), code(a)); await show(); expect(text()).not.toContain(WARNING); });
  it("says nothing for a normal wallet", async () => { network("0x"); await show(); expect(text()).not.toContain(WARNING); });
  it("warns about any other contract and names the chain", async () => { network(code(DRAINER)); await show(); expect(text()).toContain(WARNING); expect(text()).toContain("On Arc,"); });
  it("a known wallet on one chain doesn't hide an unknown contract on another", async () => { network(code(DRAINER), code("0x69007702764179f14F51cdce752f4f775d74E139")); await show(); expect(text()).toContain(WARNING); });
  it("also checks the chain the wallet itself is on", async () => {
    network("0x"); await show({ request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x1237" : code(DRAINER)) });
    expect(text()).toContain(WARNING); expect(text()).toContain("chain 4663");
  });
});
