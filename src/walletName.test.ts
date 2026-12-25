import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeFunctionResult, namehash, parseAbi, toCoinType, type Hex } from "viem";
import { isWalletName } from "./walletName";

const RESOLVE = parseAbi(["function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes, address)", "error UnsupportedResolverProfile(bytes4 selector)", "error ResolverNotFound(bytes name)", "error HttpError(uint16 status, string message)"]);
const ADDR = parseAbi(["function addr(bytes32 node) view returns (address)", "function addr(bytes32 node, uint256 coinType) view returns (bytes)"]);
const ETH = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", ARC = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", EVIL = "0x00000000000000000000000000000000DeaDBeef";
const arc = { id: 5042, name: "Arc" }, ethereum = { id: 1, name: "Ethereum" };

interface Node { eth?: Hex; arc?: Hex | "http"; code?: Hex; down?: boolean }
let nodes: Node[], asked: string[];
/** Three stand-in Ethereum nodes that answer the way the real name service does. */
beforeEach(() => {
  vi.resetModules();
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | Request, init?: RequestInit) => {
    const req = new Request(input as string, init), url = req.url, b = await req.json() as { id: number; method: string; params: [{ data: Hex }] };
    const n = nodes[/reth/.test(url) ? 0 : /publicnode/.test(url) ? 1 : 2];
    asked.push(new URL(url).host);
    if (n.down) return new Response("busy", { status: 503 });
    const say = (o: object) => Response.json({ jsonrpc: "2.0", id: b.id, ...o }), revert = (data: Hex) => say({ error: { code: 3, message: "execution reverted", data } });
    if (b.method === "eth_getCode") return say({ result: n.code ?? "0x" });
    const { args } = decodeFunctionData({ abi: RESOLVE, data: b.params[0].data }), q = decodeFunctionData({ abi: ADDR, data: args[1] }).args, node = q[0], coin = q[1] ?? 60n;
    expect(node).toBe(namehash("ali.eth"));
    const v = (coin === 60n ? n.eth : coin === toCoinType(5042) ? n.arc : undefined) ?? "none";
    if (v === "http") return revert(encodeErrorResult({ abi: RESOLVE, errorName: "HttpError", args: [500, "x"] }));
    if (v === "none" && coin !== 60n) return revert(encodeErrorResult({ abi: RESOLVE, errorName: "UnsupportedResolverProfile", args: ["0xf1cb7e06"] }));
    return say({ result: encodeFunctionResult({ abi: RESOLVE, functionName: "resolveWithGateways", result: [coin === 60n ? encodeAbiParameters([{ type: "address" }], [v === "none" ? `0x${"0".repeat(40)}` : v]) : encodeAbiParameters([{ type: "bytes" }], [v as Hex]), ETH] }) });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const find = async (name: string, chain = arc) => (await import("./walletName")).findWallet(name, chain);
const all = (n: Node) => { nodes = [n, n, n]; };

describe("the address behind a wallet name", () => {
  it("knows what a name looks like", () => {
    for (const s of ["ali.eth", "Ali.ETH", " pay.ali.eth ", "ali.base.eth"]) expect(isWalletName(s), s).toBe(true);
    for (const s of ["ali", "ali.arc", ".eth", "ali.eth.limo", "a li.eth", "https://ali.eth", "0x1234", ""]) expect(isWalletName(s), s).toBe(false);
  });
  it("uses the address for the network it is sent on, and the Ethereum one when there is no other", async () => {
    all({ eth: ETH, arc: ARC });
    expect(await find("ali.eth")).toBe(ARC);
    expect(await find("ALI.eth", ethereum)).toBe(ETH);
    vi.resetModules(); all({ eth: ETH });
    expect(await find("ali.eth")).toBe(ETH);
    vi.resetModules(); all({ eth: ETH, code: `0xef0100${"1".repeat(40)}` }); // an ordinary wallet with a delegation
    expect(await find("ali.eth")).toBe(ETH);
  });
  it("stops for a smart contract wallet that names no address there", async () => {
    all({ eth: ETH, code: "0x6080" });
    await expect(find("ali.eth")).rejects.toThrow(/smart contract wallet/);
    expect(await find("ali.eth", ethereum)).toBe(ETH);
  });
  it("needs two nodes that say the same", async () => {
    nodes = [{ eth: EVIL }, { eth: ETH }, { eth: ETH }];
    expect(await find("ali.eth")).toBe(ETH);
    vi.resetModules(); nodes = [{ eth: EVIL }, { eth: ETH }, { down: true }];
    await expect(find("ali.eth")).rejects.toThrow(/Couldn't look up ali.eth safely/);
    vi.resetModules(); nodes = [{ down: true }, { eth: ETH }, { eth: ETH }];
    expect(await find("ali.eth")).toBe(ETH);
    vi.resetModules(); nodes = [{ down: true }, { eth: ETH }, { down: true }];
    await expect(find("ali.eth")).rejects.toThrow(/safely/);
  }, 20_000);
  it("never falls back to another address when the name's own server didn't answer", async () => {
    all({ eth: ETH, arc: "http" });
    await expect(find("ali.eth")).rejects.toThrow(/safely/);
  });
  it("says so when there is nothing behind it, or the letters are not what they look like", async () => {
    all({});
    await expect(find("ali.eth")).rejects.toThrow(/no wallet address behind ali.eth/);
    await expect(find("аli.eth")).rejects.toThrow(/isn't a valid name/); // Cyrillic а
    await expect(find("a_li.eth")).rejects.toThrow(/isn't a valid name/);
  });
  it("asks once for the same name", async () => {
    all({ eth: ETH });
    const m = await import("./walletName");
    await m.findWallet("ali.eth", arc);
    const n = asked.length;
    await m.findWallet("ALI.eth", arc);
    expect(asked.length).toBe(n);
  });
});
