// @vitest-environment happy-dom
// How History names a deposit that starts on another chain and ends in an Arc vault or in the Gateway balance.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { counterpartOf, describeTx, metaFor, type Transfer, type Tx } from "./txUtils";

const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da", CIRCLE = "0x71f54F818671cD0D7ea140Da213e5C8b5C92a408", EXECUTOR = "0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7";
const tx = (o: Partial<Tx>): Tx => ({ hash: "0x1", method: "0x", age: "", ts: 0, from: ME, to: CIRCLE, status: "ok", input: "0x12", value: "0", ...o });
const out = (amount: number, counterparty = "0x0000000000000000000000000000000000000000"): Transfer => ({ symbol: "USDC", amount, dir: "out", counterparty });
const says = (t: Tx) => [metaFor(t, ME, null).label, renderToStaticMarkup(describeTx(t, ME, "mainnet", null) as ReactElement).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(), counterpartOf(t, ME)];

describe("a deposit from another chain", () => {
  it.each(["send", "execute", "burn", null])("is a deposit, whatever the indexer calls it (%s)", (op) => {
    expect(says(tx({ chain: "base", chainName: "Base", app: "Circle", op, transfers: [out(100)] }))).toEqual(["Deposit", "Deposited 100 USDC on Arc", "Via Circle"]);
  });
  it("is recognised when only the transfer names Circle's contract", () => { expect(says(tx({ to: "0x1111111111111111111111111111111111111111", chain: "base", op: "send", transfers: [out(25, CIRCLE)] }))[0]).toBe("Deposit"); });
  it("finished by hand on Arc it is a deposit too, not a bridge", () => { for (const transfers of [undefined, [{ symbol: "arcUSDC", amount: 99, dir: "in", counterparty: "0x0000000000000000000000000000000000000000" } as Transfer]]) // Gateway, and a vault that sends its shares
      expect(says(tx({ to: EXECUTOR, method: "0x1f6a1eb9", input: "0x1f6a1eb9", transfers }))).toEqual(["Deposit", "Finished a deposit from another chain", "Via Circle"]);
  });
  it("made by Circle on Arc, all the wallet sees is new shares: named after the vault. Other tokens aren't", () => {
    const zero = "0x0000000000000000000000000000000000000000", got = (contract: string, counterparty = zero): Partial<Tx> => ({ from: counterparty, to: ME, input: "0x", transfers: [{ symbol: "arcUSDC", amount: 9.9, dir: "in", counterparty, contract }] });
    expect(says(tx(got("0x8e357432cc12ff425c36432f312968aeb16112af")))).toEqual(["Deposit", "Deposited into Galaxy USDC", "Via Circle"]);
    expect(says(tx(got("0x1111111111111111111111111111111111111111")))[0]).toBe("Receive"); expect(says(tx(got("0x8E357432CC12ff425c36432F312968aEb16112AF", CIRCLE)))[0]).toBe("Receive");
  });
  it("leaves the bridge as it was", () => {
    expect(says(tx({ to: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", chain: "base", app: "Circle CCTP", op: "send", transfers: [out(100)] }))[0]).toBe("Bridge");
    expect(metaFor(tx({ to: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", method: "0x57ecfd28", input: "0x57ecfd28" }), ME, null).label).toBe("Bridge");
  });
});
