import { describe, expect, it, vi } from "vitest";
import type { EIP1193Provider } from "viem";
import type { Holding } from "../usePortfolio";
import { VAULTS } from "../morpho";
import { SOURCE_CHAINS } from "../cctpSourceChains";
import type { OtherChains } from "../otherChains";
import { allNetworks, arcTokensOf, canGo, earnTokensOf, firstToken, floorAmount, hit, hop, maxAmount, placesOf, planFor, sameName, stageFor, stageHeight, tokenKey, typedAmount, wire, type MapToken, type Place } from "./mapModel";
import { movesSomething, watchSends } from "./watchSends";

const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", ARC_USDC = "0x3600000000000000000000000000000000000000", ARC_EURC = "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1";
const tok = (symbol: string, amount: string, value: number, address: string | null) => ({ symbol, amount, value, address, icon: null });
const chain = (id: string, chainId: number | null, tokens: ReturnType<typeof tok>[], more = {}) => ({ chain: id, chainId, value: 0, items: [], tokens, gas: true, ...more });
const other = (...chains: ReturnType<typeof chain>[]): OtherChains => ({ other: 0, chains });
const base = () => placesOf(other(chain("base", 8453, [tok("USDC", "40.25", 40.25, BASE_USDC), tok("ETH", "0.02", 30, null), tok("EURC", "12", 12.8, "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42")])))[0];
const eth = () => placesOf(other(chain("ethereum", 1, [tok("WETH", "0.1", 150, "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"), tok("USDT", "9", 9, "0xdAC17F958D2ee523a2206206994597C13D831ec7")])))[0];
const bnb = () => placesOf(other(chain("binance-smart-chain", 56, [tok("BNB", "0.004", 1.8, null)])))[0];
const of = (p: Place, s: string) => p.tokens.find((t) => t.symbol === s)!;

describe("what the map shows", () => {
  it("lists networks with free tokens, most valuable first, and skips Arc, unknown networks and empty ones", () => {
    const list = placesOf(other(
      chain("linea", 59144, [tok("ETH", "0.01", 15, null)]), chain("base", 8453, [tok("USDC", "40", 40, BASE_USDC)]), chain("polygon", 137, []),
      chain("arc", 5042, [tok("USDC", "9", 9, ARC_USDC)]), chain("somewhere", null, [tok("X", "9", 9, null)]),
    ));
    expect(list.map((p) => [p.key, p.name, p.cctp, p.value])).toEqual([["base", "Base", "base", 40], ["linea", "Linea", "linea", 15]]);
    expect(placesOf(null)).toEqual([]);
    expect(placesOf({ other: 5, chains: [{ chain: "base", value: 5, items: [] }] })).toEqual([]); // an answer cached before tokens were sent
  });
  it("knows Circle's networks even when Zerion's chain list was missing", () => {
    expect(placesOf(other(chain("world", null, [tok("ETH", "1", 9, null)])))[0]).toMatchObject({ chainId: 480, cctp: "worldchain", name: "World Chain", gasCoin: "ETH" });
  });
  it("keeps a little USDC on Arc for fees and leaves out what isn't free", () => {
    const h = (label: string, n: number, note?: string): Holding => ({ label, n, note, amount: String(n), value: n, color: "" });
    const all = [h("USDC", 10), h("EURC", 2), h("cirBTC", 0), h("USYC", 5), h("USDC", 122, "In Earn"), h("EURC", 3, "Borrow collateral"), h("USDC", 1, "In Gateway")];
    expect(arcTokensOf(all).map((t) => [t.symbol, t.amount])).toEqual([["USDC", "9.95"], ["EURC", "2"]]);
    expect(earnTokensOf(all).map((t) => [t.symbol, t.amount])).toEqual([["USDC", "122"]]);
    expect(arcTokensOf([h("USDC", 0.04)])).toEqual([]);
  });
  it("never rounds an amount up", () => {
    expect(["1.999999999", "0.000000019", "5", "5.10", "1e-7", "x", "-1"].map((a) => floorAmount(a))).toEqual(["1.99999999", "0.00000001", "5", "5.1", "0.0000001", "0", "0"]);
  });
  it("fills in short amounts with MAX", () => {
    const max = (symbol: string, amount: string, value: number | null) => maxAmount({ symbol, amount, value });
    expect(max("USDC", "7.234241", 7.23)).toBe("7.23");
    expect(max("ETH", "0.001285428281535572", 2.02)).toBe("0.001285");
    expect(max("NVDA", "0.0022191529204137735258064544579584", 0.31)).toBe("0.002219"); // comes with 34 decimals
    expect(max("EURC", "1.861516", 1.99)).toBe("1.86");
    expect(max("cirBTC", "0.00123456", 118)).toBe("0.001234");
    expect(max("MON", "93.778174927782023794", 0.8)).toBe("93.77");
    expect(max("USDC", "122.014312", null)).toBe("122.01"); // a vault's deposit has no value of its own
    expect(max("USDC", "7.204", 7.2)).toBe("7.2");
    expect(max("USDC", "0.004241", 0.004)).toBe("0.004241"); // never 0
    expect(max("cirBTC", "0.00000042", 0.04)).toBe("0.00000042");
  });
  it("takes amounts the way people type them", () => {
    expect(["", "5", "5,25", " 0.1 ", ".5", "1.2.3", "-1", "1e5", "5 USDC", "9".repeat(30)].map(typedAmount)).toEqual(["", "5", "5.25", "0.1", ".5", null, null, null, null, null]);
  });
  it("puts USDC in hand first, otherwise the most valuable token", () => {
    expect(firstToken(base().tokens).symbol).toBe("USDC");
    expect(firstToken(eth().tokens).symbol).toBe("WETH");
  });
});

const KEYROCK = VAULTS.find((v) => v.key === "keyrock")!, AAVE = VAULTS.find((v) => v.kind === "aave")!, EURV = VAULTS.find((v) => v.asset === "EURC")!;
const usdcOnArc = tok("USDC", "9.95", 9.95, ARC_USDC), btcOnArc = tok("cirBTC", "0.001", 47, "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0");

describe("which networks can be chosen", () => {
  it("lists the user's own first and then every other network Circle connects to Arc, each once", () => {
    const all = allNetworks([bnb(), base()]);
    expect(all.slice(0, 2).map((p) => p.key)).toEqual(["binance-smart-chain", "base"]);
    expect(all.slice(2, 4).map((p) => p.name)).toEqual(["Ethereum", "Robinhood Chain"]); // the ones on the map lead the rest
    expect(all.length).toBe(2 + SOURCE_CHAINS.length);
    expect(new Set(all.map((p) => p.chainId)).size).toBe(all.length);
    expect(all.find((p) => p.key === "linea")).toMatchObject({ value: 0, tokens: [{ symbol: "USDC", amount: "0" }] });
    // USDC can be chosen on the user's own networks too, but what they really have is in hand first.
    const arb = allNetworks(placesOf(other(chain("arbitrum", 42161, [tok("USDT0", "1.54", 1.54, "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9")]))))[0];
    expect(arb.tokens.map((t) => [t.symbol, t.amount])).toEqual([["USDT0", "1.54"], ["USDC", "0"]]);
    expect([firstToken(arb.tokens).symbol, arb.value]).toEqual(["USDT0", 1.54]);
    expect(allNetworks([base()])[0].tokens.filter((t) => t.symbol === "USDC").length).toBe(1);
    // Robinhood Chain: ETH and USDG, never through Circle, whatever name the balance service gives it.
    const rh = allNetworks(placesOf(other(chain("robinhood-chain", 4663, [tok("ETH", "0.01", 15, null)]))));
    expect(rh.filter((p) => p.chainId === 4663)).toMatchObject([{ name: "Robinhood Chain", cctp: null, gasCoin: "ETH", tokens: [{ symbol: "ETH", amount: "0.01" }, { symbol: "USDG", amount: "0" }, { symbol: "NVDA", amount: "0", icon: "/logos/nvda.png" }] }]);
    // What can arrive is asked on every network with a choice; the own coin only where a route to it exists.
    const coins = (key: string) => all.find((p) => p.key === key)!.coins.map((c) => c.symbol);
    expect([coins("ethereum"), coins("base"), coins("avalanche"), coins("arbitrum"), coins("polygon"), coins("robinhood")]).toEqual([["USDC", "EURC", "cirBTC", "ETH"], ["USDC", "EURC", "ETH"], ["USDC", "EURC", "AVAX"], ["USDC", "ETH"], ["USDC", "POL"], ["USDG", "NVDA", "ETH"]]);
    expect([coins("plume"), coins("codex"), coins("xdc")]).toEqual([["USDC"], [], []]);
    // Zerion calls World Chain "world"; it must not be listed a second time.
    expect(allNetworks(placesOf(other(chain("world", 480, [tok("ETH", "1", 9, null)])))).filter((p) => p.name === "World Chain").length).toBe(1);
  });
});

describe("where things can go", () => {
  it("knows what makes no sense", () => {
    const b = { place: base() }, usdc = of(base(), "USDC");
    expect([canGo(b, usdc, "arc"), canGo(b, usdc, { place: eth() }), canGo(b, usdc, { vault: KEYROCK }), canGo(b, usdc, "EURC"), canGo(b, usdc, "USDC"), canGo("arc", usdcOnArc, "EURC"), canGo("arc", usdcOnArc, b), canGo({ vault: KEYROCK }, usdcOnArc, "arc"), canGo({ vault: KEYROCK }, usdcOnArc, b)]).toEqual(Array(9).fill(true));
    expect([canGo(b, usdc, b), canGo("arc", usdcOnArc, "arc"), canGo("arc", usdcOnArc, "USDC"), canGo({ vault: KEYROCK }, usdcOnArc, "EURC"), canGo({ vault: KEYROCK }, usdcOnArc, { vault: AAVE })]).toEqual(Array(5).fill(false));
  });
});

describe("which screen does it", () => {
  const p = { place: base() };
  it("opens the best route first, with Circle's bridge beside it", () => {
    expect(planFor(p, of(base(), "USDC"), "arc")).toMatchObject({ from: "base", to: "arc", host: { kind: "route", title: "Bridge", from: { chainId: 8453, address: BASE_USDC }, to: { chainId: 5042, address: ARC_USDC }, amount: "40.25" }, alt: { kind: "circle-usdc", chain: "base", amount: "40.25" } });
  });
  it("treats USDC on Arc and Arc itself as the same place for what arrives as USDC", () => {
    const { to: a, ...onto } = planFor(p, of(base(), "USDC"), "arc"), { to: c, ...coin } = planFor(p, of(base(), "USDC"), "USDC");
    expect([a, c]).toEqual(["arc", "USDC"]);
    expect(coin).toEqual(onto);
    expect(planFor(p, of(base(), "EURC"), "USDC")).toMatchObject({ host: { kind: "route", to: { address: ARC_USDC } }, note: "Arrives as USDC on Arc." });
    expect(planFor(p, of(base(), "EURC"), "USDC").alt).toBeUndefined();
  });
  it("doesn't take a token for Circle's USDC because of its name", () => {
    const fake = tok("USDC", "5", 5, "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA");
    expect(planFor(p, fake, "arc").alt).toBeUndefined();
    expect(planFor(p, fake, "arc").host).toMatchObject({ kind: "route", from: { chainId: 8453, address: fake.address }, to: { chainId: 5042, address: ARC_USDC } });
    expect(planFor(p, fake, { vault: KEYROCK })).toMatchObject({ host: { kind: "route" }, next: { asset: "USDC" } }); // never through Circle's one-step deposit
  });
  it("keeps EURC and WETH what they are, and offers Circle's bridge only where it goes", () => {
    expect(planFor(p, of(base(), "EURC"), "arc")).toMatchObject({ host: { kind: "route", to: { chainId: 5042, address: ARC_EURC } }, alt: { kind: "circle-token", token: "EURC", chain: "base", amount: "12" }, note: "Arrives as EURC on Arc." });
    expect(planFor({ place: eth() }, of(eth(), "WETH"), "arc")).toMatchObject({ host: { to: { address: "0x128cC466B61f542da60c70e3aA11c10e19B84EDB" } }, alt: { kind: "circle-token", token: "WETH" } });
    expect([planFor(p, of(base(), "ETH"), "arc").alt, planFor(p, of(base(), "USDC"), "EURC").alt, planFor(p, of(base(), "USDC"), { place: eth() }).alt]).toEqual([undefined, undefined, undefined]);
    expect(planFor({ place: bnb() }, of(bnb(), "BNB"), "EURC").host).toMatchObject({ kind: "route", from: { chainId: 56 }, to: { chainId: 5042, address: ARC_EURC } });
  });
  it("puts USDC straight into the vault that was chosen", () => {
    const e = planFor(p, of(base(), "USDC"), { vault: KEYROCK });
    expect(e.host).toEqual({ kind: "earn", action: "deposit", asset: "USDC", chain: "base", amount: "40.25", vault: "keyrock" });
    expect([e.next, e.note, e.to]).toEqual([undefined, "Goes to Arc and straight into Keyrock Prime USDC.", "earn"]);
    expect(planFor("arc", usdcOnArc, { vault: AAVE }).host).toEqual({ kind: "earn", action: "deposit", asset: "USDC", chain: null, amount: "9.95", vault: "aave-usdc" });
  });
  it("says when it takes two steps, and the second one goes into the same vault", () => {
    const two = (t: MapToken, from: Parameters<typeof planFor>[0], v: typeof KEYROCK | typeof AAVE | typeof EURV) => planFor(from, t, { vault: v });
    expect(two(of(base(), "USDC"), p, AAVE)).toMatchObject({ host: { kind: "route" }, alt: { kind: "circle-usdc" }, next: { asset: "USDC", to: { vault: { key: "aave-usdc" } } }, note: expect.stringMatching(/^Two steps/) }); // Circle's one-step deposit only knows Morpho vaults
    expect(two(of(base(), "ETH"), p, KEYROCK)).toMatchObject({ host: { kind: "route", to: { address: ARC_USDC } }, next: { asset: "USDC", to: { vault: { key: "keyrock" } } } });
    expect(two(of(base(), "USDC"), p, EURV)).toMatchObject({ host: { kind: "route", to: { address: ARC_EURC } }, next: { asset: "EURC" } });
    expect(two(of(base(), "USDC"), p, EURV).alt).toBeUndefined(); // Circle's bridge would bring USDC, not the EURC this vault takes
    expect(two(of(base(), "EURC"), p, EURV)).toMatchObject({ alt: { kind: "circle-token" }, next: { asset: "EURC" } });
    expect(two(btcOnArc, "arc", KEYROCK)).toMatchObject({ host: { kind: "swap", from: "cirBTC", to: "USDC" }, next: { asset: "USDC" } });
    expect(two(usdcOnArc, "arc", EURV)).toMatchObject({ host: { kind: "swap", from: "USDC", to: "EURC" }, next: { asset: "EURC" } });
  });
  it("moves what is on Arc with the swap and route screens", () => {
    expect(planFor("arc", usdcOnArc, "EURC").host).toEqual({ kind: "swap", from: "USDC", to: "EURC", amount: "9.95" });
    expect(planFor("arc", tok("WETH", "0.1", 150, "0x128cC466B61f542da60c70e3aA11c10e19B84EDB"), "USDC").host).toMatchObject({ kind: "route", title: "Swap" }); // not on the Best price screen
    expect(planFor("arc", usdcOnArc, { place: base() }).host).toMatchObject({ kind: "route", title: "Bridge", from: { chainId: 5042 }, to: { chainId: 8453, address: BASE_USDC } });
  });
  it("sends from one network straight to another as the same coin, or as USDC", () => {
    const go = (from: Place, s: string, to: Place) => { const r = planFor({ place: from }, of(from, s), { place: to }); return [r.host, r.note] as const; };
    expect(go(base(), "USDC", eth())).toMatchObject([{ kind: "route", title: "Bridge", from: { chainId: 8453, address: BASE_USDC }, to: { chainId: 1, address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }, amount: "40.25" }, "Arrives as USDC on Ethereum."]);
    expect(go(base(), "ETH", eth())).toMatchObject([{ to: { chainId: 1, address: "0x0000000000000000000000000000000000000000" } }, "Arrives as ETH on Ethereum."]);
    expect(go(eth(), "USDT", base())[1]).toBe("Arrives as USDC on Base.");
    expect(go(base(), "ETH", bnb())[1]).toBe("Arrives as the network's own coin on BNB Chain."); // ETH there isn't ETH
  });
  it("knows Robinhood Chain's coins", () => {
    const rh = allNetworks([]).find((p) => p.chainId === 4663)!, USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
    expect(planFor("arc", usdcOnArc, { place: rh })).toMatchObject({ host: { kind: "route", to: { chainId: 4663, address: USDG } }, note: "Arrives as USDG on Robinhood Chain. You'll need a little ETH there to move it again." });
    expect(planFor(p, of(base(), "ETH"), { place: rh })).toMatchObject({ host: { to: { chainId: 4663, address: "0x0000000000000000000000000000000000000000" } }, note: "Arrives as ETH on Robinhood Chain." });
    expect(planFor({ place: rh }, of(rh, "ETH"), "arc")).toMatchObject({ host: { kind: "route", from: { chainId: 4663 }, to: { address: ARC_USDC } }, note: "Arrives as USDC on Arc." });
    expect(planFor({ place: rh }, of(rh, "USDG"), { vault: KEYROCK })).toMatchObject({ host: { kind: "route" }, next: { asset: "USDC" } });
    expect(planFor({ place: rh }, of(rh, "USDG"), "arc").alt).toBeUndefined();
  });
  it("brings the coin that was asked for on Robinhood Chain, and NVDA back as USDC", () => {
    const rh = allNetworks([]).find((p) => p.chainId === 4663)!, NVDA = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";
    const as = (s: string) => rh.coins.find((c) => c.symbol === s)!;
    expect(rh.coins.map((c) => c.symbol)).toEqual(["USDG", "NVDA", "ETH"]);
    expect(planFor("arc", usdcOnArc, { place: rh, as: as("NVDA") })).toMatchObject({ host: { kind: "route", title: "Bridge", from: { chainId: 5042, address: ARC_USDC }, to: { chainId: 4663, address: NVDA } }, note: "Arrives as NVDA on Robinhood Chain. You'll need a little ETH there to move it again." });
    expect(planFor(p, of(base(), "USDC"), { place: rh, as: as("ETH") })).toMatchObject({ host: { to: { chainId: 4663, address: "0x0000000000000000000000000000000000000000" } }, note: "Arrives as ETH on Robinhood Chain." });
    expect(planFor({ place: rh }, of(rh, "NVDA"), "arc")).toMatchObject({ host: { kind: "route", from: { chainId: 4663, address: NVDA }, to: { chainId: 5042, address: ARC_USDC } }, note: "Arrives as USDC on Arc." });
    // Out of a vault it takes two steps, and the second one still knows the coin.
    const two = planFor({ vault: KEYROCK }, tok("USDC", "50", 50, ARC_USDC), { place: rh, as: as("NVDA") });
    expect(two.note).toBe("Two steps: first out of Keyrock Prime USDC to your wallet on Arc, then to Robinhood Chain as NVDA.");
    expect(planFor("arc", usdcOnArc, two.next!.to).host).toMatchObject({ to: { chainId: 4663, address: NVDA } });
  });
  it("warns about network fees only where the coin for them is missing", () => {
    const rh = (tokens: MapToken[], gas: boolean) => allNetworks(placesOf(other(chain("robinhood-chain", 4663, tokens as never, { gas })))).find((x) => x.chainId === 4663)!;
    const some = rh([tok("ETH", "0.000594", 0.9, null)], true);
    expect(planFor("arc", usdcOnArc, { place: some, as: some.coins[1] }).note).toBe("Arrives as NVDA on Robinhood Chain.");
    // On Arc the fees are paid in USDC: bringing USDC is fine, anything else needs some of it there.
    expect(planFor(p, of(base(), "EURC"), "arc", false).note).toBe("Arrives as EURC on Arc. You'll need a little USDC on Arc too, it pays the network fees there.");
    expect(planFor(p, of(base(), "USDC"), "cirBTC", false).note).toMatch(/^Arrives as cirBTC on Arc\. You'll need a little USDC/);
    expect(planFor(p, of(base(), "USDC"), "arc", false).note).toBe("Arrives as USDC on Arc.");
    expect(planFor(p, of(base(), "EURC"), { vault: EURV }, false).note).toMatch(/fees there\.$/);
    expect(planFor(p, of(base(), "USDC"), { vault: KEYROCK }, false).note).toBe("Goes to Arc and straight into Keyrock Prime USDC.");
  });
  it("keeps a network's key when its balances arrive", () => {
    const before = allNetworks([]), after = allNetworks(placesOf(other(chain("robinhood-chain", 4663, [tok("ETH", "0.01", 15, null)]), chain("world", null, [tok("ETH", "1", 9, null)]), chain("base", 8453, [tok("USDC", "4", 4, BASE_USDC)]))));
    expect(new Set(after.map((x) => x.key))).toEqual(new Set(before.map((x) => x.key)));
  });
  it("sends the coin that was asked for to any network", () => {
    const all = allNetworks([]), at = (key: string) => all.find((x) => x.key === key)!;
    const go = (key: string, coin: string) => { const r = planFor("arc", usdcOnArc, { place: at(key), as: at(key).coins.find((c) => c.symbol === coin) }); return [r.gets, (r.host as { to: { address: string } }).to.address, r.note]; };
    expect(go("base", "ETH")).toEqual(["ETH", "0x0000000000000000000000000000000000000000", "Arrives as ETH on Base."]);
    expect(go("base", "EURC")).toEqual(["EURC", "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", "Arrives as EURC on Base. You'll need a little ETH there to move it again."]);
    expect(go("ethereum", "cirBTC").slice(0, 2)).toEqual(["cirBTC", "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E"]);
  });
  it("uses only Circle's bridge where no route exists, and never sends anything there", () => {
    const [xdc] = placesOf(other(chain("xdc", 50, [tok("USDC", "30", 30, "0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1"), tok("XDC", "900", 40, null)])));
    const usdc = of(xdc, "USDC");
    expect(planFor({ place: xdc }, usdc, "arc")).toMatchObject({ host: { kind: "circle-usdc", chain: "xdc", amount: "30" }, note: "Arrives as USDC on Arc." });
    expect(planFor({ place: xdc }, usdc, "arc").alt).toBeUndefined();
    expect([canGo({ place: xdc }, usdc, "arc"), canGo({ place: xdc }, usdc, { vault: KEYROCK }), canGo({ place: xdc }, usdc, { vault: AAVE }), canGo({ place: xdc }, usdc, "EURC"), canGo({ place: xdc }, of(xdc, "XDC"), "arc"), canGo("arc", usdcOnArc, { place: xdc })]).toEqual([true, true, false, false, false, false]);
  });
  it("tells two tokens with the same name on one network apart", () => {
    const real = tok("USDC", "6", 6, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"), old = tok("USDC", "2", 2, "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"), pol = tok("POL", "8", 1, null);
    expect(new Set([real, old, pol].map(tokenKey)).size).toBe(3);
    expect([real, old, pol].map((t) => sameName([real, old, pol], t))).toEqual([true, true, false]);
  });
  it("gives NVIDIA's picture to Robinhood's own token only", () => {
    const [rh] = placesOf(other(chain("robinhood-chain", 4663, [tok("NVDA", "0.5", 70, "0xD0601ce157db5bdc3162bbac2a2c8af5320d9eec"), tok("NVDA", "9", 9, "0x7d578ac588917519f339c70bdd991bf3aa9c0620")])));
    expect(rh.tokens.map((t) => t.icon)).toEqual(["/logos/nvda.png", null]);
  });
  it("takes a deposit out of its vault, and to another network in two steps", () => {
    expect(planFor({ vault: EURV }, tok("EURC", "3", 3, ARC_EURC), "arc")).toMatchObject({ from: "earn", to: "arc", host: { kind: "earn", action: "withdraw", asset: "EURC", chain: null, amount: "3", vault: EURV.key } });
    expect(planFor({ vault: KEYROCK }, tok("USDC", "50", 50, ARC_USDC), { place: base() })).toMatchObject({ host: { action: "withdraw", vault: "keyrock", amount: "50" }, next: { asset: "USDC", to: { place: { key: "base" } } }, note: "Two steps: first out of Keyrock Prime USDC to your wallet on Arc, then to Base." });
  });
});

describe("the drawing", () => {
  it("keeps every bubble inside the panel and apart from the others", () => {
    for (const w of [320, 390, 600, 819, 820, 1000, 1200]) for (const h of [100, 400, 900].map(stageHeight)) for (const l of [1, 3, 4]) for (const r of [0, 1, 4]) {
      const s = stageFor(w, h, l, r), all = [s.arc, ...s.left, ...s.right];
      expect([s.left.length, s.right.length]).toEqual([l, r]);
      for (const a of all) { expect(a.x - a.r).toBeGreaterThanOrEqual(0); expect(a.x + a.r).toBeLessThanOrEqual(w); expect(a.y + a.r).toBeLessThanOrEqual(s.height); }
      for (const a of all) for (const b of all) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
    }
  });
  it("finds the nearest bubble under the pointer", () => {
    const spots = [{ key: "a", spot: { x: 0, y: 0, r: 10, side: "left" as const } }, { key: "b", spot: { x: 60, y: 0, r: 10, side: "left" as const } }];
    expect([hit(spots, 5, 5), hit(spots, 35, 0), hit(spots, 200, 0)]).toEqual(["a", "b", null]);
    expect(wire(spots[0].spot, spots[1].spot, true)).toBe("M0 0 C30 0 30 0 60 0");
    expect(hop(spots[0].spot, spots[1].spot, true)).toBe("M0 0 C150 0 210 0 60 0");
  });
});

describe("listening to the wallet", () => {
  const send = (data?: string) => ({ method: "eth_sendTransaction", params: [{ data }] });
  it("tells a transfer from a permission", () => {
    expect([send("0xa9059cbb00"), send(undefined), send("0x095ea7b300"), send("0x87517c4500"), { method: "eth_chainId" }].map(movesSomething)).toEqual([true, true, false, false, false]);
  });
  it("passes everything through unchanged and reports only what was sent", async () => {
    const on = vi.fn(), request = vi.fn(async (a: { method: string }) => { if (a.method === "wallet_no") throw Object.assign(new Error("no"), { code: 4001 }); return a.method === "eth_sendTransaction" ? "0xhash" : "0x1"; });
    const sent = vi.fn(() => { throw new Error("a broken picture"); });
    const p = watchSends({ request, on, name: "w" } as unknown as EIP1193Provider, sent) as unknown as { request: (a: unknown) => Promise<unknown>; on: () => void; name: string };
    await expect(p.request(send("0x095ea7b3"))).resolves.toBe("0xhash");
    await expect(p.request({ method: "eth_chainId" })).resolves.toBe("0x1");
    await expect(p.request({ method: "wallet_no" })).rejects.toMatchObject({ code: 4001 });
    expect(sent).not.toHaveBeenCalled();
    await expect(p.request(send("0xa9059cbb"))).resolves.toBe("0xhash");
    expect(sent).toHaveBeenCalledTimes(1);
    p.on(); expect(on).toHaveBeenCalled(); expect(p.name).toBe("w");
  });
  it("leaves a locked wallet alone", () => {
    const locked = Object.freeze({ request: async () => null }) as unknown as EIP1193Provider;
    expect(watchSends(locked, () => {})).toBe(locked);
  });
});
