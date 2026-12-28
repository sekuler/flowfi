// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error -- plain JavaScript that runs on the server
import { ACTIONS, COINS, createLink, NETWORKS, PLACES, SITE } from "../agent-mcp/link.mjs";
import { AGENT_TEXT, ASSISTANT_TEXT } from "./assistantText";
import { CHAT_TOKENS } from "./copilotCommand";
import { NETS, type Read } from "./copilotMoves";
import { VAULTS } from "./components/morpho";
import { readJob } from "./jobLink";
import { captureJobLink, dropJobLink, seeJobLink } from "./jobLinkStore";

const read = (q: string) => readJob(new URLSearchParams(q));
const card = (r: Read) => JSON.stringify(r && "move" in r ? r.move : r && "swap" in r ? r.swap : r && "ask" in r ? { ask: r.ask } : r && "page" in r ? { page: r.page } : r && "tell" in r ? "tell" : r);
const says = (q: string) => { const j = read(q); return j === null || j === "invalid" ? j : `${j.says} | ${card(j.read)}`; };

describe("a link with something to do", () => {
  it.each([
    ["do=swap&amount=100&token=USDC&buy=EURC", 'Swap 100 USDC to EURC | {"from":"USDC","to":"EURC","amount":{"exact":"100"}}'],
    ["do=swap&amount=half&token=usyc&buy=usdc", 'Swap half of the USYC to USDC | {"from":"USYC","to":"USDC","amount":{"part":0.5}}'],
    ["do=swap&amount=0.01&token=ETH&buy=USDC&from=base&to=arc", 'Swap 0.01 ETH from Base to USDC on Arc | {"do":"bridge","token":"ETH","as":"USDC","from":"base","to":"arc","amount":{"exact":"0.01"}}'],
    ["do=swap&amount=0.01&token=ETH&buy=USDC&from=base&to=base", 'Swap 0.01 ETH to USDC on Base | {"do":"bridge","token":"ETH","as":"USDC","from":"base","to":"base","amount":{"exact":"0.01"}}'],
    ["do=swap&amount=0.01&token=ETH&buy=USDC&from=base&to=arbitrum", 'Swap 0.01 ETH from Base to USDC on Arbitrum | {"do":"bridge","token":"ETH","as":"USDC","from":"base","to":"arbitrum","amount":{"exact":"0.01"}}'],
    ["do=swap&amount=10&token=USDC&buy=EURC&from=arbitrum&to=arbitrum", 'Swap 10 USDC to EURC on Arbitrum | "tell"'],
    ["do=bridge&amount=50&token=USDC&from=base&to=arc", 'Move 50 USDC from Base to Arc | {"do":"bridge","token":"USDC","as":"USDC","from":"base","to":"arc","amount":{"exact":"50"}}'],
    ["do=deposit&amount=20&place=galaxy", 'Deposit 20 USDC into Galaxy USDC | {"do":"in","place":"earn","vault":"galaxy","from":"arc","amount":{"exact":"20"}}'],
    ["do=deposit&amount=20&place=galaxy-usdc&from=base", 'Deposit 20 USDC from Base into Galaxy USDC | {"do":"in","place":"earn","vault":"galaxy","from":"base","amount":{"exact":"20"}}'],
    ["do=deposit&amount=20&place=keyrock&from=gateway", 'Deposit 20 USDC from Gateway into Keyrock Prime USDC | {"ask":"balance"}'],
    ["do=deposit&amount=5&place=gateway&token=USDC&from=base", 'Deposit 5 USDC from Base into Gateway | {"do":"in","place":"gateway","token":"USDC","from":"base","amount":{"exact":"5"}}'],
    ["do=withdraw&amount=all&place=steakhouse", 'Withdraw all EURC from Steakhouse Prime EURC | {"do":"out","place":"earn","vault":"steakhouse-eurc","amount":{"part":1}}'],
    ["do=withdraw&amount=5&place=gateway&token=USDC&from=arc&to=base", 'Withdraw 5 USDC from Gateway to Base | {"do":"out","place":"gateway","token":"USDC","to":"base","balance":"arc","amount":{"exact":"5"}}'],
    ["do=bridge&amount=50&token=USDC&from=solana&to=arc", 'Move 50 USDC from Solana to Arc | {"page":"mainnetbridge"}'],
  ])("%s", (q, wanted) => expect(says(q)).toBe(wanted));

  it("asks for what is missing instead of guessing", () => {
    expect(says("do=swap&token=USDC&buy=EURC")).toBe('Swap USDC to EURC | {"ask":"amount"}');
    expect(says("do=deposit&amount=20&token=USDC")).toBe('Deposit 20 USDC | {"ask":"place"}');
    expect(says("do=bridge&amount=5&token=USDC&to=base")).toBe('Move 5 USDC to Base | {"ask":"from"}');
  });

  // Anybody can send somebody a link, so these are what an attacker would try.
  it.each([
    "do=send&amount=20&token=USDC&to=0x000000000000000000000000000000000000dEaD", "do=swap&amount=20&token=USDC&buy=EURC&to=0x000000000000000000000000000000000000dEaD",
    "do=bridge&amount=20&token=USDC&from=base&to=ali.eth", "do=deposit&amount=20&place=0x8E357432CC12ff425c36432F312968aEb16112AF", "do=deposit&amount=20&place=__proto__", "do=swap&amount=20&token=constructor&buy=EURC",
    "do=swap&amount=1e9&token=USDC&buy=EURC", "do=swap&amount=-5&token=USDC&buy=EURC", "do=swap&amount=0&token=USDC&buy=EURC", "do=swap&amount=1.000,5&token=USDC&buy=EURC", "do=swap&amount=5&token=USDC<img src=x>&buy=EURC", "do=", "do=approve&amount=5",
    "do=withdraw&amount=5&place=galaxy&to=base",
  ])("refuses %s", (q) => expect(read(q)).toBe("invalid"));
  it("never becomes a payment to somebody, whatever it says", () => {
    const words = ["", "send", "0x000000000000000000000000000000000000dEaD", "ali.eth", "gateway", "arc", "base", "all"];
    for (const act of ["swap", "bridge", "deposit", "withdraw", "send"]) for (const from of words) for (const to of words) for (const place of ["", "galaxy", "gateway", "ali.eth"]) {
      const j = read(new URLSearchParams({ do: act, amount: "5", token: "USDC", buy: act === "swap" ? "EURC" : "", from, to, place, who: "ali.eth", pay: words[2] }).toString());
      expect(JSON.stringify(j)).not.toMatch(/"send"|who|0x|\.eth/i);
    }
  });
  it("leaves other addresses alone", () => { expect(read("pay=0x1&token=0x2")).toBeNull(); expect(read("")).toBeNull(); });
});

describe("the assistant's side makes the same links", () => {
  it("knows the same coins, networks and vaults", () => {
    expect([...COINS].sort()).toEqual([...new Set([...CHAT_TOKENS, ...NETS.flatMap((n) => n.coins.map((c) => c.symbol))])].sort());
    expect(NETWORKS.filter((n: string) => !["solana", "sui", "bitcoin"].includes(n)).sort()).toEqual(NETS.map((n) => n.key).sort());
    for (const v of VAULTS) expect(PLACES[v.curator.toLowerCase()], v.name).toBe(v.asset);
    expect(Object.keys(PLACES)).toHaveLength(VAULTS.length + 1);
  });
  it("every link it makes is one the site understands", () => {
    let made = 0;
    for (const action of ACTIONS) for (const token of [undefined, ...COINS]) for (const buy of [undefined, "USDC", "EURC", "ETH"]) for (const from of [undefined, ...NETWORKS, "gateway"]) for (const to of [undefined, "arc", "base", "robinhood", "solana"]) for (const place of action === "swap" || action === "bridge" ? [undefined] : Object.keys(PLACES)) {
      const { url } = createLink({ action, amount: "5", token, buy, from, to, place });
      if (!url) continue;
      made++;
      const j = readJob(new URL(url).searchParams);
      if (j === "invalid" || j === null) throw new Error(`${url} isn't understood`);
    }
    expect(made).toBeGreaterThan(1000);
  });
  it("the text to copy is the same everywhere", () => {
    const flat = (s: string) => s.replaceAll("&amp;", "&").replace(/\s+/g, " ");
    for (const file of ["agent-api/landing.html", "site-docs/use/ai-assistant.md"]) expect(flat(readFileSync(file, "utf8")), file).toContain(flat(ASSISTANT_TEXT));
    for (const file of ["agent-api/landing.html", "site-docs/use/ai-agent.md"]) expect(flat(readFileSync(file, "utf8")), file).toContain(flat(AGENT_TEXT));
  });
  it("the links written for people and assistants work, and none of them needs a question", () => {
    for (const file of ["agent-api/assistants.md", "agent-api/landing.html", "src/assistantText.ts", "public/llms.txt", "index.html", "site-docs/use/ai-assistant.md"]) {
      const links = [...readFileSync(file, "utf8").replaceAll("&amp;", "&").matchAll(/https:\/\/flowfi\.finance\/\?do=[\w=&.-]+/g)].map((m) => m[0]);
      expect(links.length, file).toBeGreaterThan(0);
      for (const l of links) { const j = readJob(new URL(l).searchParams); expect(j !== null && j !== "invalid" && ("swap" in j.read || "move" in j.read), `${file}: ${l}`).toBe(true); }
    }
    expect(SITE).toBe("https://flowfi.finance/");
  });
});

describe("the link in the address bar", () => {
  afterEach(() => vi.unstubAllGlobals());
  function open(url: string) {
    const kept = new Map<string, string>(), u = new URL(url), replaced: string[] = [];
    vi.stubGlobal("window", { location: { search: u.search, pathname: u.pathname, hash: u.hash }, history: { replaceState: (_: unknown, __: string, to: string) => replaced.push(to) } });
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    return replaced;
  }
  it("is kept for Home, taken out of the address, and dropped after use", () => {
    const bar = open("https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC&ref=x&junk=1");
    expect(captureJobLink()).toBe(true);
    expect(bar).toEqual(["/?ref=x&junk=1"]);
    expect(seeJobLink()!.toString()).toBe("do=swap&amount=100&token=USDC&buy=EURC");
    dropJobLink(); expect(seeJobLink()).toBeNull();
  });
  it("does nothing on a normal visit", () => { const bar = open("https://flowfi.finance/?pay=0x1&token=0x2"); expect(captureJobLink()).toBe(false); expect(bar).toEqual([]); });
  it("cuts off what is too long to mean anything", () => { open(`https://flowfi.finance/?do=swap&token=${"A".repeat(5000)}`); captureJobLink(); expect(seeJobLink()!.get("token")).toHaveLength(40); });
});
