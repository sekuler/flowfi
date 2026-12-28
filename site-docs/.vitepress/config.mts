import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";
import { writeAiBundle } from "../scripts/ai-bundle.mjs";
import { writeReleases } from "../scripts/releases.mjs";

const SITE = "https://docs.flowfi.finance";

// The changelog page lists the GitHub Releases: refresh them on every build (and when the dev server starts).
await writeReleases(fileURLToPath(new URL("..", import.meta.url)));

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
      { text: "Live map", link: "/use/live-map" },
      { text: "Flow Print", link: "/use/flow-print" },
      { text: "Copilot", link: "/use/copilot" },
      { text: "ChatGPT and Claude", link: "/use/ai-assistant" },
      { text: "AI agents", link: "/use/ai-agent" },
    ],
  },
  {
    text: "Developers",
    items: [
      { text: "Agent API", link: "/developers/agent-api" },
      { text: "MCP server", link: "/developers/mcp" },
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
      { text: "Agent API threat model", link: "/technical/agent-api-security" },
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
    description: "Guides, the Agent API and the infrastructure behind FlowFi on Arc: bridge with Circle, Gateway, best-price swaps and Earn & Borrow.",
    cleanUrls: true,
    lastUpdated: true,
    // Generated release notes, shown inside the Changelog page rather than as a page of their own.
    srcExclude: ["**/_releases.md"],
    head: [
      ["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
      ["meta", { name: "theme-color", content: "#3D5AF1" }],
      ["meta", { property: "og:type", content: "website" }],
      ["meta", { property: "og:site_name", content: "FlowFi Docs" }],
      ["meta", { property: "og:image", content: `${SITE}/og.jpg` }],
      ["meta", { property: "og:image:width", content: "1200" }],
      ["meta", { property: "og:image:height", content: "630" }],
      ["meta", { property: "og:image:alt", content: "FlowFi Docs: everything you need to build with FlowFi" }],
      ["meta", { name: "twitter:card", content: "summary_large_image" }],
      ["meta", { name: "twitter:site", content: "@flowfifinance" }],
      ["meta", { name: "twitter:image", content: `${SITE}/og.jpg` }],
      ["link", { rel: "alternate", type: "text/plain", href: "/llms.txt", title: "llms.txt" }],
    ],
    sitemap: { hostname: SITE },
    // Each page's first paragraph becomes its description for search results and link previews.
    transformPageData(pageData, { siteConfig }) {
      if (pageData.frontmatter.description || pageData.relativePath === "index.md") return;
      try {
        const md = readFileSync(join(siteConfig.srcDir, pageData.relativePath), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
        const para = md.split(/\n\s*\n/).map((b) => b.trim()).find((b) => b && !/^(#|\||-|\d+\.|```|<|>|!)/.test(b));
        if (!para) return;
        const text = para.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`_]/g, "").replace(/\s+/g, " ").trim();
        pageData.description = text.length > 158 ? text.slice(0, 155).replace(/\s+\S*$/, "") + "…" : text;
      } catch {
        /* keep the site description */
      }
    },
    transformHead: ({ pageData, title, description }) => {
      const path = pageData.relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
      const url = `${SITE}/${path}`;
      return [
        ["link", { rel: "canonical", href: url }],
        ["meta", { property: "og:url", content: url }],
        ["meta", { property: "og:title", content: title }],
        ["meta", { property: "og:description", content: description }],
        ["meta", { name: "twitter:title", content: title }],
        ["meta", { name: "twitter:description", content: description }],
      ];
    },
    markdown: {
      theme: { light: "github-dark-default", dark: "github-dark-default" },
    },
    themeConfig: {
      logo: "/favicon.svg",
      siteTitle: "FlowFi",
      nav: [
        { text: "Guides", link: "/guide/quick-start", activeMatch: "^/(guide|use)/" },
        { text: "Developers", link: "/developers/agent-api", activeMatch: "^/developers/(agent-api|mcp|api-reference|example|errors)" },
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
