import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROUTES, SITE, type RouteInfo } from "./src/routes.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

// Local development only: serves FlowFi's volume counter endpoints (api/stats.js)
// from `npm run dev`, so tracking can be tested without Vercel. Without Redis env vars the
// counter keeps its data in memory until the dev server stops. Production uses the real
// serverless functions; `vite build` ignores this plugin.
const requireCjs = createRequire(import.meta.url);
const LOCAL_API: Record<string, string> = { "/api/stats": "./api/stats.js", "/api/market-analysis": "./api/market-analysis.js", "/api/zerion": "./api/lifi-proxy.js", "/api/flows": "./api/lifi-proxy.js", "/api/print": "./api/print.js", "/api/claude": "./api/claude.js" };
// Solana is served by the real function, with the same list of calls as in production. Arc goes through the proxy below.
const localApi = (url: URL) => (url.pathname === "/api/rpc-proxy" && url.searchParams.get("network") === "solana" ? "./api/rpc-proxy.js" : LOCAL_API[url.pathname]);
function localStatsApi(): Plugin {
  return {
    name: "flowfi-local-stats-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const file = localApi(url);
        if (!file) return next();
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const raw = Buffer.concat(chunks).toString();
        let body: unknown;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
        const vreq = Object.assign(req, { query: Object.fromEntries(url.searchParams), body });
        const vres = {
          status(code: number) { res.statusCode = code; return vres; },
          setHeader(k: string, v: string) { res.setHeader(k, v); return vres; },
          json(o: unknown) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); },
          send(t: string) { res.end(t); },
        };
        try {
          const handler = requireCjs(file) as (rq: unknown, rs: unknown) => Promise<void>;
          await handler(vreq, vres);
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: String((e as Error)?.message ?? e) }));
        }
      });
    },
  };
}

// One HTML file per screen (dist/pages/swap.html, …) with that screen's own title, description and link preview, plus
// sitemap.xml. A link to flowfi.finance/swap then opens the Swap screen and shows a Swap preview when it is shared;
// vercel.json maps the addresses to these files. The app itself is the same in all of them.
const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function headFor(html: string, r: RouteInfo): string {
  const title = escapeHtml(r.title), text = escapeHtml(r.description), url = SITE + r.path, image = `${SITE}/og/${r.image}.jpg`;
  const head = `<title>${title}</title>
    <meta name="description" content="${text}" />
    <link rel="canonical" href="${url}" />
    ${r.indexed ? "" : `<meta name="robots" content="noindex" />\n    `}<meta property="og:type" content="website" />
    <meta property="og:site_name" content="FlowFi" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${text}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@flowfifinance" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${text}" />
    <meta name="twitter:image" content="${image}" />`;
  if (!html.includes("<!--route-->")) throw new Error("index.html has no <!--route--> mark for the page title and preview.");
  return html.replace("<!--route-->", () => head);
}
function pagePerRoute(): Plugin[] {
  let out = "dist";
  return [{
    // `npm run dev`: every address gets its title too.
    name: "flowfi-page-title",
    apply: "serve",
    transformIndexHtml: (html, ctx) => headFor(html, Object.values(ROUTES).find((r) => r.path === ctx.originalUrl?.split("?")[0]) ?? ROUTES.home),
  }, {
    name: "flowfi-page-per-route",
    apply: "build",
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    async closeBundle() {
      const file = path.join(out, "index.html");
      let html: string;
      try { html = await readFile(file, "utf8"); } catch { return; } // the build itself failed: its own error says why
      for (const r of Object.values(ROUTES)) {
        const to = r.path === "/" ? file : path.join(out, "pages", `${r.path.slice(1)}.html`);
        await mkdir(path.dirname(to), { recursive: true });
        await writeFile(to, headFor(html, r));
      }
      const urls = Object.values(ROUTES).filter((r) => r.indexed).map((r) => `  <url><loc>${SITE}${r.path}</loc></url>`).join("\n");
      await writeFile(path.join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
    },
  }];
}

export default defineConfig(({ mode }) => {
  // Non-VITE_ vars from .env/.env.local, read only by this dev config (never bundled into the app).
  const env = loadEnv(mode, process.cwd(), "");
  // Local only: the /api/zerion handler reads its key from process.env, like on Vercel.
  if (env.ZERION_API_KEY) process.env.ZERION_API_KEY = env.ZERION_API_KEY;
  // Same for /api/print. Without a key it says so, and the Flow Print page still shows its example.
  if (env.ALCHEMY_API_KEY) process.env.ALCHEMY_API_KEY = env.ALCHEMY_API_KEY;
  // Same for the AI answers of the Copilot. Its swaps work without a key.
  if (env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
  return {
  plugins: [react(), localStatsApi(), pagePerRoute()],
  // Local development: proxy RPC calls to Arc mainnet so the app runs with `npm run dev` alone.
  // Production uses the api/rpc-proxy.js serverless function; `vite build` ignores this block.
  server: {
    proxy: {
      "/api/rpc-proxy": { target: "https://rpc.mainnet.arc.io", changeOrigin: true, rewrite: () => "/" },
      // Local only: LI.FI with the API key added here, like api/lifi-proxy.js does in production.
      "/api/lifi-proxy": {
        target: "https://li.quest",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/lifi-proxy/, "/v1"),
        headers: env.LIFI_API_KEY ? { "x-lifi-api-key": env.LIFI_API_KEY } : {},
      },
      // Local only: Uniswap Trading API with the API key added here, like api/lifi-proxy.js (?provider=uniswap) does in production.
      "/api/uniswap": {
        target: "https://trade-api.gateway.uniswap.org",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/uniswap/, "/v1"),
        headers: { ...(env.UNISWAP_API_KEY ? { "x-api-key": env.UNISWAP_API_KEY } : {}), "x-universal-router-version": "2.1.2" },
      },
      // Local only: Relay API with the API key added here, like api/lifi-proxy.js (?provider=relay) does in production.
      "/api/relay": {
        target: "https://api.relay.link",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/relay/, ""),
        headers: env.RELAY_API_KEY ? { "x-api-key": env.RELAY_API_KEY } : {},
      },
      // Local only: Eco Routes API with the API key added here, like api/lifi-proxy.js (?provider=eco) does in production.
      "/api/eco": {
        target: "https://api.eco.com",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/eco/, ""),
        headers: env.ECO_API_KEY ? { "x-api-key": env.ECO_API_KEY } : {},
      },
      // Local only: KyberSwap's second way, like api/lifi-proxy.js (?provider=kyber) in production. No key.
      "/api/kyber": {
        target: "https://aggregator-api.kyberswap.com",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/kyber/, "/arc/api/v1"),
      },
      // Local only: CoinGecko prices (ticker, Home values). Production uses api/coingecko-proxy.js.
      "/api/coingecko-proxy": {
        target: "https://api.coingecko.com",
        changeOrigin: true,
        rewrite: (p) => "/api/v3" + (new URL(p, "http://localhost").searchParams.get("path") ?? ""),
      },
    },
  },
};
});
