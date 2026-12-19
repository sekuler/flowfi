// Links from the app into FlowFi Docs (docs.flowfi.finance).
export const DOCS_URL = "https://docs.flowfi.finance";

export const docsLink = (path = "/") => `${DOCS_URL}${path}`;

// The docs guide that matches each app page, for "How it works" links and the help menu.
export const PAGE_DOCS: Record<string, { path: string; label: string }> = {
  mainnetbridge: { path: "/use/bridge", label: "How Bridge works" },
  mainnetswap: { path: "/use/swap", label: "How Swap works" },
  morphomainnet: { path: "/use/earn", label: "How Earn & Borrow works" },
  gatewaymainnet: { path: "/use/gateway", label: "How Gateway works" },
  dashboardmainnet: { path: "/use/portfolio", label: "About your portfolio" },
  mainnethistory: { path: "/use/portfolio#history", label: "About your history" },
  home: { path: "/guide/quick-start", label: "Getting started" },
};
