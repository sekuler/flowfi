// Every screen has its own address, so it can be shared, bookmarked and reached with the browser's Back button.
// One list for the app (tab <-> path, page title), for the build (vite.config.ts writes one HTML file per address, with
// its own title and link preview) and for the sitemap.

export type Tab = "home" | "mainnetbridge" | "mainnetswap" | "morphomainnet" | "gatewaymainnet" | "dashboardmainnet" | "mainnethistory" | "live" | "print";

export interface RouteInfo {
  path: string;
  /** Browser tab and link preview title. */
  title: string;
  description: string;
  /** File name in public/og/, used as the link preview picture. */
  image: string;
  /** Listed in sitemap.xml. */
  indexed: boolean;
}

export const SITE = "https://www.flowfi.finance";

export const ROUTES: Record<Tab, RouteInfo> = {
  home: {
    path: "/", image: "home", indexed: true,
    title: "FlowFi — Your stablecoins and BTC on Arc, all in one flow",
    description: "Bring your assets to Arc from the chain you're on and put them to work there. Bridge, swap, earn and borrow with USDC, EURC and cirBTC. You sign every step in your own wallet.",
  },
  mainnetbridge: {
    path: "/bridge", image: "bridge", indexed: true,
    title: "Bridge to Arc — FlowFi",
    description: "Bring USDC to Arc from Ethereum, Base, Arbitrum, Solana, Sui and more. Routes over Circle CCTP, LI.FI, Relay and Eco, compared side by side.",
  },
  mainnetswap: {
    path: "/swap", image: "swap", indexed: true,
    title: "Swap USDC, EURC and cirBTC on Arc — FlowFi",
    description: "One amount, several sources. FlowFi compares KyberSwap, De¹, Uniswap and LI.FI prices for you and shows what you receive before you sign.",
  },
  morphomainnet: {
    path: "/earn", image: "earn", indexed: true,
    title: "Earn and borrow on Arc — FlowFi",
    description: "Supply USDC or EURC to Morpho vaults and Aave V4, or borrow against cirBTC and EURC on Arc. You can also deposit straight from another chain.",
  },
  gatewaymainnet: {
    path: "/gateway", image: "gateway", indexed: true,
    title: "One balance across chains with Circle Gateway — FlowFi",
    description: "Hold USDC, EURC and cirBTC as one balance and send it to another chain, powered by Circle Gateway.",
  },
  live: {
    path: "/live", image: "live", indexed: true,
    title: "Live map: USDC moving in and out of Arc — FlowFi",
    description: "Watch native USDC arrive on Arc and leave it over Circle CCTP, chain by chain, as it happens.",
  },
  print: {
    path: "/print", image: "print", indexed: true,
    title: "Your Flow Print: Arc's first 100 days — FlowFi",
    description: "Every wallet moved through Arc's first 100 days its own way. See yours as a drawing made from its real onchain transactions.",
  },
  dashboardmainnet: {
    path: "/dashboard", image: "home", indexed: false,
    title: "Dashboard — FlowFi",
    description: "Balances and activity on Arc and other chains.",
  },
  mainnethistory: {
    path: "/history", image: "home", indexed: false,
    title: "History — FlowFi",
    description: "Recent transactions on Arc and other chains.",
  },
};

/** Screens that work without a wallet. The others show a "connect" panel until there is one. */
export const GUEST_TABS: readonly Tab[] = ["mainnetbridge", "mainnetswap", "morphomainnet", "gatewaymainnet", "live", "print"];

export interface Place { tab: Tab; address: string | null }

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The screen an address opens. Unknown paths open the front page; /print/0x… also carries whose print it is. */
export function placeOf(pathname: string): Place {
  const clean = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  const print = /^\/print\/([^/]+)$/.exec(clean);
  if (print) return { tab: "print", address: ADDRESS.test(print[1]) ? print[1] : null };
  const hit = (Object.keys(ROUTES) as Tab[]).find((t) => ROUTES[t].path === clean);
  return { tab: hit ?? "home", address: null };
}

export function pathOf(place: Place): string {
  return place.tab === "print" && place.address ? `/print/${place.address.toLowerCase()}` : ROUTES[place.tab].path;
}
