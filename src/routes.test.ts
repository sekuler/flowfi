// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUEST_TABS, ROUTES, pathOf, placeOf, type Tab } from "./routes";

const tabs = Object.keys(ROUTES) as Tab[];
const WALLET = "0x7fb73fd28af2f41f337c8870b34c6381c6afbe0a";

describe("routes", () => {
  it("opens every screen from its own address and back", () => {
    for (const tab of tabs) {
      expect(placeOf(ROUTES[tab].path)).toEqual({ tab, address: null });
      expect(pathOf({ tab, address: null })).toBe(ROUTES[tab].path);
    }
  });

  it("accepts trailing slashes and capitals, and sends unknown paths to the front page", () => {
    expect(placeOf("/swap/").tab).toBe("mainnetswap");
    expect(placeOf("/Bridge").tab).toBe("mainnetbridge");
    expect(placeOf("/nope").tab).toBe("home");
    expect(placeOf("//").tab).toBe("home");
    expect(placeOf("").tab).toBe("home");
  });

  it("reads whose print a link opens, and nothing but an address", () => {
    expect(placeOf(`/print/${WALLET}`)).toEqual({ tab: "print", address: WALLET });
    expect(placeOf(`/print/${WALLET.toUpperCase().replace("0X", "0x")}`).address).toBe(WALLET);
    for (const bad of ["/print/0x123", "/print/vitalik.eth", "/print/<script>", `/print/${WALLET}00`]) {
      expect(placeOf(bad)).toEqual({ tab: "print", address: null });
    }
    expect(pathOf({ tab: "print", address: WALLET })).toBe(`/print/${WALLET}`);
  });

  it("gives every path one screen, and the wallet pages no search listing", () => {
    expect(new Set(tabs.map((t) => ROUTES[t].path)).size).toBe(tabs.length);
    for (const t of tabs) if (!GUEST_TABS.includes(t) && t !== "home") expect(ROUTES[t].indexed).toBe(false);
  });

  // A path missing here would work inside the app and answer 404 when opened as a link.
  it("has a Vercel rewrite for every path", () => {
    const { rewrites } = JSON.parse(readFileSync("vercel.json", "utf8")) as { rewrites: { source: string; destination: string }[] };
    for (const t of tabs) {
      if (t === "home") continue;
      const { path } = ROUTES[t];
      expect(rewrites).toContainEqual({ source: path, destination: `/pages${path}.html` });
    }
    expect(rewrites).toContainEqual({ source: "/print/:address", destination: "/pages/print.html" });
  });
});
