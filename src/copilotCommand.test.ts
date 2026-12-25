import { describe, expect, it } from "vitest";
import { fromAi, readNumber, readSwap } from "./copilotCommand";

const said = (t: string) => { const r = readSwap(t); return r && "swap" in r ? `${"exact" in r.swap.amount ? r.swap.amount.exact : "part" in r.swap.amount ? `${r.swap.amount.part * 100}%` : r.swap.amount.either.join("|")} ${r.swap.from}>${r.swap.to}` : r ? `ask ${r.ask} ${r.from}>${r.to}` : null; };

describe("a clear swap", () => {
  it.each([
    ["swap 100 USDC to EURC", "100 USDC>EURC"], ["Swap 100 usdc for eurc", "100 USDC>EURC"], ["convert 0.5 USDC into cirBTC", "0.5 USDC>cirBTC"],
    ["100 USDC to EURC", "100 USDC>EURC"], ["100 usdc -> eurc", "100 USDC>EURC"], ["100 usdc eurc", "100 USDC>EURC"], ["sell 20 EURC for USDC", "20 EURC>USDC"],
    ["buy cirBTC with 100 USDC", "100 USDC>cirBTC"], ["buy EURC for 100 USDC", "100 USDC>EURC"], ["get some EURC with 50 USDC please", "50 USDC>EURC"], ["turn my 25 eurc into usdc", "25 EURC>USDC"],
    ["swap $100 to EURC", "100 USDC>EURC"], ["100$ to euro", "100 USDC>EURC"], ["swap 100 dollars to bitcoin", "100 USDC>cirBTC"], ["swap 0.001 cirBTC to USDC.", "0.001 cirBTC>USDC"],
    ["How much EURC for 100 USDC?", "100 USDC>EURC"], ["swap usdc to eurc 100", "100 USDC>EURC"], ["Swap 2.5k USDC to EURC", "2500 USDC>EURC"],
    ["100 USDC'yi EURC yap", "100 USDC>EURC"], ["100 usdcyi eurc yap", "100 USDC>EURC"], ["100 USDC’yi EURC’ye çevir", "100 USDC>EURC"], ["100 usdc yi eurc ye cevir", "100 USDC>EURC"],
    ["EURC'yi USDC yap 20", "20 EURC>USDC"], ["100 USDC ile cirBTC al", "100 USDC>cirBTC"], ["100 dolarlık cirBTC al", "100 USDC>cirBTC"], ["100 dolarla euro al", "100 USDC>EURC"],
    ["100 USDC'den EURC'ye geç, çevir", "100 USDC>EURC"], ["USDC'mden 50 tanesini EURC yap", "50 USDC>EURC"], ["50 USDC EURC olsun", "50 USDC>EURC"], ["100 USDC KAÇ EURC EDER?", "100 USDC>EURC"], ["2 bin usdc'yi eurc yap", "2000 USDC>EURC"], ["1,5 usdc'yi eurc yap", "1.5 USDC>EURC"],
    ["100 DOLARI EURO YAP", "100 USDC>EURC"], ["İki değil 100 USDC'yi EURC yap", null],
  ])("%s", (t, want) => expect(said(t)).toBe(want));
});

describe("a part of the balance", () => {
  it.each([
    ["swap all my USDC to EURC", "100% USDC>EURC"], ["swap half of my usdc to cirbtc", "50% USDC>cirBTC"], ["convert 25% of my USDC to EURC", "25% USDC>EURC"], ["swap max eurc to usdc", "100% EURC>USDC"],
    ["USDC'nin yarısını EURC yap", "50% USDC>EURC"], ["bütün USDC'mi EURC'ye çevir", "100% USDC>EURC"], ["USDC'lerimin hepsini EURC yap", "100% USDC>EURC"], ["%50 USDC'yi EURC yap", "50% USDC>EURC"], ["yüzde 10 usdc'yi eurc yap", "10% USDC>EURC"], ["tüm eurc'yi usdc yap", "100% EURC>USDC"],
  ])("%s", (t, want) => expect(said(t)).toBe(want));
  it("more than everything isn't an amount", () => { expect(said("swap 150% of my usdc to eurc")).toBeNull(); expect(said("swap 0% of my usdc to eurc")).toBeNull(); });
});

describe("asked about, not guessed", () => {
  it.each([
    ["swap USDC to EURC", "ask amount USDC>EURC"], ["USDC'yi EURC yap", "ask amount USDC>EURC"], ["buy EURC with USDC", "ask amount USDC>EURC"],
    ["buy 100 EURC with USDC", "ask buy USDC>EURC"], ["USDC ile 100 EURC al", "ask buy USDC>EURC"], ["swap USDC to 100 EURC", "ask buy USDC>EURC"],
    ["swap 1.000 USDC to EURC", "1000|1 USDC>EURC"], ["1.500 usdc'yi eurc yap", "1500|1.5 USDC>EURC"], ["swap 12,345 USDC to EURC", "12345|12.345 USDC>EURC"],
  ])("%s", (t, want) => expect(said(t)).toBe(want));
  it("the answer to How much?", () => {
    const p = { from: "USDC", to: "EURC" } as const;
    expect(readSwap("100", p)).toEqual({ swap: { ...p, amount: { exact: "100" } } });
    expect(readSwap("100 usdc", p)).toEqual({ swap: { ...p, amount: { exact: "100" } } });
    expect(readSwap("hepsini", p)).toEqual({ swap: { ...p, amount: { part: 1 } } });
    expect(readSwap("all of it", p)).toEqual({ swap: { ...p, amount: { part: 1 } } });
    for (const no of ["100 eurc", "never mind 100", "not 100", "what is 100", "tell me about the 100 biggest coins", "hello"]) expect(readSwap(no, p), no).toBeNull();
    expect(readSwap("100")).toBeNull();
  });
});

describe("never a swap card", () => {
  it.each([
    "should I swap 100 USDC to EURC?", "is it safe to swap 100 USDC to EURC", "don't swap 100 USDC to EURC", "do not convert 100 usdc to eurc", "100 USDC'yi EURC yapma", "100 USDC'yi EURC'ye çevirme", "cancel swap 100 usdc to eurc",
    "swap 100 USDC to EURC when it hits 0.95", "swap 100 USDC to EURC tomorrow", "every day swap 10 USDC to EURC", "EURC düşerse 100 USDC'yi EURC yap", "yarın 100 usdc'yi eurc yap", "limit order 100 usdc to eurc",
    "bridge 100 USDC from Base to Arc", "swap 100 USDC on Base to EURC", "Base'den 100 USDC getir EURC yap", "swap 100 usdc to eurc and send to 0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da", "swap 100 USDC to EURC and send it to mom", "100 USDC'yi EURC yapıp gönder", "swap 100 usdc to eurc then deposit",
    "swap 100 USDT to EURC", "swap 100 usdc to eth", "100 USDC to ARGUS", "swap 100 usdc to usdc", "swap 100 usdc 200 eurc cirbtc", "swap 100 or 200 usdc to eurc", "USDC EURC cirBTC 100",
    "how much USDC do I have?", "what is EURC", "hello", "", "100", "usdc", "swap", "EURC ve USDC nedir", "swap -5 or 0 usdc to eurc", "swap 0 USDC to EURC", "swap 1.2.3 usdc to eurc", "swap 1,00,0 usdc to eurc", "compare USDC and EURC",
    "swap 100 usdc to eurc with 5% slippage", "sell USDC and sell EURC 100", `swap 100 usdc to eurc ${"x".repeat(200)}`,
  ])("%s", (t) => expect(said(t)).toBeNull());
});

describe("numbers", () => {
  it.each([["100", "100"], ["007", "7"], ["0,5", "0.5"], [".5", "0.5"], ["1.50", "1.5"], ["1.234,5", "1234.5"], ["1,234.5", "1234.5"], ["1.000.000", "1000000"], ["1 000", "1000"], ["12 500,25", "12500.25"], ["0.125", "0.125"], ["1234.567", "1234.567"], ["1.0000", "1"]])("%s", (t, want) => expect(readNumber(t)).toEqual({ exact: want }));
  it.each(["1.2.3", "1,2,3", "1.000,000,5", "a", "", "1..2", "1.23,456"])("not a number: %s", (t) => expect(readNumber(t)).toBeNull());
});

describe("the AI's reading", () => {
  const ai = { action: "swap", amount: "100", fromToken: "USDC", toToken: "EURC" };
  it("is used when everything in it was typed", () => {
    expect(fromAi("cambia 100 USDC por EURC", ai)).toEqual({ from: "USDC", to: "EURC", amount: { exact: "100" } });
    expect(fromAi("tausche 1.000 USDC gegen EURC", { ...ai, amount: "1000" })).toEqual({ from: "USDC", to: "EURC", amount: { either: ["1000", "1"] } });
  });
  it.each([
    ["another number", "cambia 100 USDC por EURC", { ...ai, amount: "1000" }], ["no number typed", "cambia mis USDC por EURC", ai], ["a token that wasn't typed", "cambia 100 USDC", ai], ["no token to sell", "cambia 100 USDC por EURC", { ...ai, fromToken: null }],
    ["an unknown token", "cambia 100 USDC por EURC", { ...ai, toToken: "PEPE" }], ["the same token twice", "cambia 100 USDC por EURC", { ...ai, toToken: "USDC" }], ["a bridge", "cambia 100 USDC por EURC", { ...ai, action: "bridge" }], ["an address in it", "cambia 100 USDC por EURC 0x000077D4cAd5a94A", ai],
    ["two numbers", "cambia 100 o 200 USDC por EURC", ai], ["another coin", "cambia 100 USDC por EURC o USDT", ai],
  ])("not with %s", (_n, t, a) => expect(fromAi(t, a)).toBeNull());
});
