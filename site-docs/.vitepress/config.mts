import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";
import { writeAiBundle } from "../scripts/ai-bundle.mjs";

export const sidebar = [
  {
    text: "Get started",
    items: [
      { text: "Home", link: "/" },
      { text: "What is FlowFi", link: "/guide/what-is-flowfi" },
      { text: "Quick start", link: "/guide/quick-start" },
      { text: "Wallets and network", link: "/guide/wallets-and-network" },
    ],
  },
  {
    text: "Products",
    items: [
      { text: "Swap", link: "/use/swap" },
      { text: "Bridge", link: "/use/bridge" },
      { text: "Gateway", link: "/use/gateway" },
      { text: "Earn", link: "/use/earn" },
      { text: "Earn from another chain", link: "/use/earn-from-another-chain" },
      { text: "Borrow", link: "/use/borrow" },
      { text: "Send and batch payments", link: "/use/send" },
      { text: "Portfolio and history", link: "/use/portfolio" },
      { text: "Copilot", link: "/use/copilot" },
    ],
  },
  {
    text: "Developers",
    items: [
      { text: "Agent API", link: "/developers/agent-api" },
      { text: "API reference", link: "/developers/api-reference" },
      { text: "Code example", link: "/developers/example" },
      { text: "Errors and limits", link: "/developers/errors-and-limits" },
      { text: "Changelog", link: "/developers/changelog" },
    ],
  },
  {
    text: "Infrastructure",
    items: [
      { text: "Architecture", link: "/technical/architecture" },
      { text: "Swap routing", link: "/technical/swap-routing" },
      { text: "Circle integrations", link: "/technical/circle" },
      { text: "Contract addresses", link: "/technical/contract-addresses" },
      { text: "Security", link: "/technical/security" },
    ],
  },
  {
    text: "Help",
    items: [
      { text: "FAQ", link: "/help/faq" },
      { text: "Troubleshooting", link: "/help/troubleshooting" },
      { text: "Glossary", link: "/help/glossary" },
      { text: "Terms, privacy and risk", link: "/help/legal" },
    ],
  },
];

export default withMermaid(
  defineConfig({
    lang: "en-US",
    title: "FlowFi Docs",
    titleTemplate: ":title · FlowFi Docs",
    description: "Documentation for FlowFi, the DeFi home for stablecoins and BTC on Arc.",
    cleanUrls: true,
    lastUpdated: true,
    head: [
      ["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
      ["meta", { name: "theme-color", content: "#3D5AF1" }],
      ["meta", { property: "og:title", content: "FlowFi Docs" }],
      ["meta", { property: "og:description", content: "Bridge, swap, Gateway and Earn & Borrow on Arc, built on Circle." }],
      ["meta", { property: "og:image", content: "https://flowfi.finance/usdc-hero.png" }],
      ["link", { rel: "alternate", type: "text/plain", href: "/llms.txt", title: "llms.txt" }],
    ],
    markdown: {
      theme: { light: "github-dark-default", dark: "github-dark-default" },
    },
    themeConfig: {
      logo: "/favicon.svg",
      siteTitle: "FlowFi",
      nav: [
        { text: "Guides", link: "/guide/quick-start", activeMatch: "^/(guide|use)/" },
        { text: "Developers", link: "/developers/agent-api", activeMatch: "^/developers/(agent-api|api-reference|example|errors)" },
        { text: "Reference", link: "/technical/architecture", activeMatch: "^/technical/" },
        { text: "Changelog", link: "/developers/changelog" },
      ],
      sidebar,
      outline: { level: [2, 3], label: "On this page" },
      search: { provider: "local" },
      socialLinks: [{ icon: "github", link: "https://github.com/sekuler/flowfi" }],
      footer: {
        message: "Built on Arc. Integrated with USDC.",
        copyright: "© 2026 FlowFi",
      },
      lastUpdated: { text: "Last updated", formatOptions: { dateStyle: "medium" } },
      docFooter: { prev: "Previous", next: "Next" },
    },
    mermaid: {
      theme: "base",
      themeVariables: {
        primaryColor: "#EEF2FF",
        primaryBorderColor: "#3D5AF1",
        primaryTextColor: "#0B1437",
        lineColor: "#3D5AF1",
        secondaryColor: "#F5F7FF",
        tertiaryColor: "#FFFFFF",
        fontFamily: "arial, helvetica, sans-serif",
        fontSize: "14px",
      },
      flowchart: { htmlLabels: false, wrappingWidth: 260 },
      sequence: { mirrorActors: false, wrap: true, width: 170 },
    },
    buildEnd: async (siteConfig) => {
      await writeAiBundle(siteConfig.srcDir, siteConfig.outDir, sidebar);
    },
  }),
);
