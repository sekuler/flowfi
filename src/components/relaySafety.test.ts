// Tests for the Relay transaction safety check (relaySafety.ts), used by FlowFi Swap / Bridge before the wallet
// sees any transaction from a Relay quote. The chain list fixture has the shape of Relay's GET /chains.
import { describe, expect, it } from "vitest";
import { classifyRelayTx, parseRelayChains, relayTxsOk, type RelayRequest } from "./relaySafety";

const NATIVE = "0x0000000000000000000000000000000000000000";
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const BASE_WETH = "0x4200000000000000000000000000000000000006";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const RELAY_ROUTER = "0xaaaa6d4f3a7a6f4b1b2b3b4b5b6b7b8b9b0b1b2b";
const RELAY_APPROVAL_PROXY = "0xbbbb6d4f3a7a6f4b1b2b3b4b5b6b7b8b9b0b1b2b";
const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
const SOLVER = "0xf70da97812cb96acdf810712aa562db8dfa3dbef";
const FAKE_WETH = "0x000000000000000000000000000000000000beef";
const EVIL = "0x000000000000000000000000000000000000bad1";
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";

const chains = parseRelayChains({
  chains: [
    {
      id: 1,
      currency: { symbol: "ETH", address: NATIVE },
      contracts: {
        router: RELAY_ROUTER,
        approvalProxy: RELAY_APPROVAL_PROXY,
        v3: { erc20Router: RELAY_ROUTER },
        multicall3: MULTICALL3,
      },
      protocol: { v2: { depository: DEPOSITORY } },
      solverAddresses: [SOLVER],
      featuredTokens: [
        { symbol: "ETH", address: NATIVE },
        { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
        { symbol: "USDC", address: USDC },
      ],
      // A look-alike token under a different symbol must not count as wrapped native.
      erc20Currencies: [{ symbol: "WETH.e", address: FAKE_WETH }],
    },
    {
      id: 8453,
      currency: { symbol: "ETH" },
      contracts: { router: RELAY_ROUTER },
      featuredTokens: [{ symbol: "WETH", address: BASE_WETH }],
    },
    {
      id: 5042,
      currency: { symbol: "USDC" },
      contracts: { router: RELAY_ROUTER },
      featuredTokens: [{ symbol: "EURC", address: EVIL }],
    },
  ],
});

const AMOUNT = 1_597_000_000_000_000n;
const withdraw = (amount: bigint) => `0x2e1a7d4d${amount.toString(16).padStart(64, "0")}`;
const approve = (spender: string, amount = 1_000_000n) =>
  `0x095ea7b3${spender.slice(2).padStart(64, "0")}${amount.toString(16).padStart(64, "0")}`;
const wrapReq: RelayRequest = {
  fromChainId: 1,
  toChainId: 1,
  fromToken: NATIVE,
  toToken: WETH,
  amountIn: AMOUNT,
};
const unwrapReq: RelayRequest = {
  fromChainId: 8453,
  toChainId: 8453,
  fromToken: BASE_WETH,
  toToken: NATIVE,
  amountIn: AMOUNT,
};
const bridgeReq: RelayRequest = {
  fromChainId: 1,
  toChainId: 8453,
  fromToken: USDC,
  toToken: BASE_WETH,
  amountIn: 1_000_000n,
};

describe("parseRelayChains", () => {
  it("collects Relay's contracts, depository and solver addresses, lowercased", () => {
    const eth = chains.get(1)!;
    expect([...eth.contracts].sort()).toEqual(
      [DEPOSITORY, RELAY_APPROVAL_PROXY, RELAY_ROUTER, SOLVER].sort(),
    );
  });
  it("finds the wrapped native token by its W + native symbol only", () => {
    expect([...chains.get(1)!.wrappedNative]).toEqual([WETH]);
    expect([...chains.get(8453)!.wrappedNative]).toEqual([BASE_WETH]);
    expect(chains.get(5042)!.wrappedNative.size).toBe(0); // Arc: native is USDC, no WUSDC listed
  });
  it("survives an empty or malformed response", () => {
    expect(parseRelayChains(null).size).toBe(0);
    expect(parseRelayChains({ chains: [{ id: 7 }] }).get(7)).toEqual({
      contracts: new Set(),
      spenders: new Set(),
      wrappedNative: new Set(),
    });
  });
});

describe("classifyRelayTx", () => {
  it("accepts a call to a contract Relay publishes", () => {
    expect(
      classifyRelayTx(
        { to: RELAY_ROUTER, data: "0x1234", value: "0", chainId: 1 },
        chains.get(1),
        bridgeReq,
      ),
    ).toBe("relay");
    expect(
      classifyRelayTx(
        { to: DEPOSITORY.toUpperCase().replace("0X", "0x"), data: "0x", value: "5", chainId: 1 },
        chains.get(1),
        wrapReq,
      ),
    ).toBe("relay");
  });

  it("accepts an approval of the token being sent to a Relay contract only", () => {
    expect(
      classifyRelayTx(
        { to: USDC, data: approve(RELAY_APPROVAL_PROXY), value: "0", chainId: 1 },
        chains.get(1),
        bridgeReq,
      ),
    ).toBe("approve");
    expect(
      classifyRelayTx(
        { to: USDC, data: approve(EVIL), value: "0", chainId: 1 },
        chains.get(1),
        bridgeReq,
      ),
    ).toBeNull();
    expect(
      classifyRelayTx(
        { to: WETH, data: approve(RELAY_APPROVAL_PROXY), value: "0", chainId: 1 },
        chains.get(1),
        bridgeReq,
      ),
    ).toBeNull();
  });

  it("rejects anything else, and everything on a chain Relay doesn't list", () => {
    expect(
      classifyRelayTx({ to: EVIL, data: "0x", value: "0", chainId: 1 }, chains.get(1), bridgeReq),
    ).toBeNull();
    expect(
      classifyRelayTx(
        { to: RELAY_ROUTER, data: "0x", value: "0", chainId: 999 },
        chains.get(999),
        bridgeReq,
      ),
    ).toBeNull();
  });

  // What a broken-into Relay could answer (audit of Dec 28, 2026: N11, #3, #17).
  describe("never more than the amount typed", () => {
    const MAX = 2n ** 256n - 1n;
    const kind = (to: string, data: string, value = "0", req = bridgeReq, chainId = 1) => classifyRelayTx({ to, data, value, chainId }, chains.get(chainId), req);
    it("approves up to the amount being sent, to the approval proxy or the depository", () => {
      expect(kind(USDC, approve(DEPOSITORY))).toBe("approve");
      expect(kind(USDC, approve(RELAY_APPROVAL_PROXY, 0n))).toBe("approve"); // the reset some tokens need
      expect(kind(USDC, approve(DEPOSITORY, 1_000_001n))).toBeNull();
      expect(kind(USDC, approve(DEPOSITORY, MAX))).toBeNull();
    });
    it("never approves a solver, a router or a multicall, although Relay lists them", () => {
      for (const spender of [SOLVER, RELAY_ROUTER, MULTICALL3]) expect(kind(USDC, approve(spender))).toBeNull();
      expect(kind(MULTICALL3, "0x1234")).toBeNull();
    });
    it("reads an approval only when it is exactly that call", () => {
      expect(kind(USDC, `${approve(DEPOSITORY)}00`)).toBeNull();
      expect(kind(USDC, approve(DEPOSITORY).slice(0, -2))).toBeNull();
      expect(kind(USDC, approve(DEPOSITORY).replace("095ea7b3000000", "095ea7b30000ff"))).toBeNull();
    });
    it("carries the network's own coin only when that is what is sent, and no more of it", () => {
      const eth = { ...bridgeReq, fromToken: NATIVE, amountIn: AMOUNT };
      expect(kind(DEPOSITORY, "0x1234", String(AMOUNT), eth)).toBe("relay");
      expect(kind(DEPOSITORY, "0x1234", String(AMOUNT + 1n), eth)).toBeNull();
      expect(kind(DEPOSITORY, "0x1234", "99000000000000000000")).toBeNull(); // sending USDC
      expect(kind(USDC, approve(DEPOSITORY), "1")).toBeNull();
      expect(kind(DEPOSITORY, "0x1234", "-1")).toBeNull();
    });
    it("stays on the network the user sends from", () => {
      expect(kind(RELAY_ROUTER, "0x1234", "0", bridgeReq, 8453)).toBeNull();
    });
    it("counts all transactions of a quote together", () => {
      const eth = { ...bridgeReq, fromToken: NATIVE, amountIn: AMOUNT }, tx = (to: string, data: string, value = "0") => ({ to, data, value, chainId: 1 });
      const ok = (list: ReturnType<typeof tx>[], req = bridgeReq) => relayTxsOk(list, (id) => chains.get(id), req);
      const pay = tx(DEPOSITORY, "0x1234"), ask = tx(USDC, approve(DEPOSITORY));
      expect(ok([ask, pay])).toBe(true);
      expect(ok([tx(USDC, approve(DEPOSITORY, 0n)), ask, pay])).toBe(true);
      expect(ok([ask, pay, ask, pay])).toBe(false);
      expect(ok([tx(DEPOSITORY, "0x12", String(AMOUNT))], eth)).toBe(true);
      expect(ok([tx(DEPOSITORY, "0x12", String(AMOUNT)), tx(DEPOSITORY, "0x12", String(AMOUNT))], eth)).toBe(false);
    });
  });

  describe("same-chain wrap (ETH → WETH)", () => {
    // The transaction Relay returned for 0.000285 ETH → WETH on Ethereum (Dec 2026): deposit() followed by
    // Relay's 28-byte tag.
    const TAG = "3f2e24c6531d8ae2f6c09d8e7a6ad7f7e87a81cb75dfda61c9d83286";
    const relayWrap = {
      to: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
      data: `0xd0e30db0${TAG}`,
      value: "1597000000000000",
      chainId: 1,
    };

    it("accepts Relay's deposit() on the chain's WETH with exactly the amount sent, with or without its tag", () => {
      expect(classifyRelayTx(relayWrap, chains.get(1), wrapReq)).toBe("wrap");
      expect(classifyRelayTx({ ...relayWrap, data: "0xd0e30db0" }, chains.get(1), wrapReq)).toBe(
        "wrap",
      );
    });
    it.each([
      ["a different amount", { ...relayWrap, value: String(AMOUNT + 1n) }, wrapReq],
      [
        "a trailing part that isn't whole bytes",
        { ...relayWrap, data: `0xd0e30db0${TAG}0` },
        wrapReq,
      ],
      ["non-hex trailing data", { ...relayWrap, data: `0xd0e30db0${"zz".repeat(28)}` }, wrapReq],
      ["another function on WETH", { ...relayWrap, data: "0xa9059cbb" }, wrapReq],
      [
        "a look-alike token Relay doesn't list as wrapped native",
        { ...relayWrap, to: FAKE_WETH },
        { ...wrapReq, toToken: FAKE_WETH },
      ],
      ["a destination token other than WETH", relayWrap, { ...wrapReq, toToken: USDC }],
      ["a source token that isn't native", relayWrap, { ...wrapReq, fromToken: USDC }],
      ["a cross-chain request", relayWrap, { ...wrapReq, toChainId: 8453 }],
      ["a transaction on another chain", { ...relayWrap, chainId: 8453 }, wrapReq],
      ["a malformed value", { ...relayWrap, value: "lots" }, wrapReq],
    ])("rejects %s", (_name, tx, req) => {
      expect(classifyRelayTx(tx, chains.get(tx.chainId), req)).toBeNull();
    });
  });

  describe("same-chain unwrap (WETH → ETH)", () => {
    // The exact shape Relay returns for WETH → ETH on Base.
    const relayUnwrap = { to: BASE_WETH, data: withdraw(AMOUNT), value: "0", chainId: 8453 };

    it("accepts Relay's withdraw(amount) on the chain's WETH with no value, with or without a tag", () => {
      expect(classifyRelayTx(relayUnwrap, chains.get(8453), unwrapReq)).toBe("unwrap");
      expect(
        classifyRelayTx(
          { ...relayUnwrap, data: `${withdraw(AMOUNT)}${"ab".repeat(32)}` },
          chains.get(8453),
          unwrapReq,
        ),
      ).toBe("unwrap");
    });
    it.each([
      ["a different amount", { ...relayUnwrap, data: withdraw(AMOUNT + 1n) }, unwrapReq],
      ["native value attached", { ...relayUnwrap, value: "1" }, unwrapReq],
      ["a destination other than native", relayUnwrap, { ...unwrapReq, toToken: USDC }],
      ["a source token other than that WETH", relayUnwrap, { ...unwrapReq, fromToken: USDC }],
    ])("rejects %s", (_name, tx, req) => {
      expect(classifyRelayTx(tx, chains.get(8453), req)).toBeNull();
    });
  });
});
