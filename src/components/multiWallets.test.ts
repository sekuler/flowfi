// @vitest-environment happy-dom
// Bitcoin wallets are found and connected in the real wallet library, with made-up wallets in the browser.
import { beforeEach, expect, it, vi } from "vitest";

const SEGWIT = "bc1q4vxn43l44h30nkluqfxd9eckf45vr2awz38lwa", P2SH = "3EktnHQD7RiAE6uzMj2ZifT9YgRrkSgzQX", KEY = `02${"11".repeat(32)}`;
type Fakes = { unisat?: unknown; XverseProviders?: unknown };
const w = window as unknown as Fakes;
async function load() { vi.resetModules(); return import("./multiWallets"); }
beforeEach(() => { delete w.unisat; delete w.XverseProviders; localStorage.clear(); });

const unisat = () => ({ requestAccounts: async () => [SEGWIT], getAccounts: async () => [SEGWIT], getPublicKey: async () => KEY, getChain: async () => ({ enum: "BITCOIN_MAINNET" }), addListener() {}, removeListener() {} });
const xverse = () => ({ BitcoinProvider: { addListener() {}, removeListener() {}, request: async (m: string) => ({ result: m === "getAddresses" ? { addresses: [{ address: P2SH, publicKey: KEY, addressType: "p2sh", purpose: "payment" }] } : m === "wallet_getNetwork" ? { bitcoin: { name: "Mainnet" } } : {} }) } });

it("lists the Bitcoin wallets that are installed, and none when there is none", async () => {
  expect(await (await load()).listBitcoinWallets()).toEqual([]);
  w.unisat = unisat(); w.XverseProviders = xverse();
  expect((await (await load()).listBitcoinWallets()).map((x) => x.name)).toEqual(["Xverse Wallet", "Unisat"]);
});
it.each([["Unisat", SEGWIT, () => { w.unisat = unisat(); }], ["Xverse Wallet", P2SH, () => { w.XverseProviders = xverse(); }]] as const)("connects %s, and hands out the address and key that signing needs", async (name, address, install) => {
  install();
  const m = await load(), [found] = await m.listBitcoinWallets();
  expect(found.name).toBe(name);
  await m.connectBitcoin(found.id);
  expect((await m.bitcoinWalletClient()).account).toMatchObject({ address, publicKey: KEY });
  await m.disconnectBitcoin();
  await expect(m.bitcoinWalletClient()).rejects.toThrow();
});
