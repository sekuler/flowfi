<script setup lang="ts">
import { withBase } from "vitepress";

const openSearch = () => {
  const btn = document.querySelector<HTMLButtonElement>(
    "#local-search button, .VPNavBarSearch button, .DocSearch-Button",
  );
  btn?.click();
};

const categories = [
  {
    title: "Guides",
    text: "Bridge, swap, Gateway and Earn & Borrow, step by step.",
    cta: "Explore guides",
    link: "/guide/quick-start",
    icon: "book",
  },
  {
    title: "Developers",
    text: "Best price and ready-to-sign swaps for AI agents over x402.",
    cta: "Start building",
    link: "/developers/agent-api",
    icon: "code",
  },
  {
    title: "Infrastructure",
    text: "Routing, Circle integrations, contracts and security.",
    cta: "See how it works",
    link: "/technical/architecture",
    icon: "route",
  },
  {
    title: "API reference",
    text: "Endpoints, parameters, responses and error codes.",
    cta: "View reference",
    link: "/developers/api-reference",
    icon: "braces",
  },
];

const features = [
  { label: "Split routing", text: "One swap across up to 4 sources, output checked onchain" },
  { label: "Circle CCTP V2", text: "Native USDC from 18 chains, plus EURC, cirBTC and WETH" },
  { label: "Gateway", text: "One balance across six chains, sent in seconds" },
  { label: "Earn & Borrow", text: "Morpho vaults and Aave V4, deposits from any chain" },
];

const partners = [
  { src: "/hero/circle.png", name: "Circle" },
  { src: "/hero/morpho.jpg", name: "Morpho" },
  { src: "/hero/aave.svg", name: "Aave" },
  { src: "/hero/uniswap.svg", name: "Uniswap" },
  { src: "/hero/kyberswap.svg", name: "KyberSwap" },
  { src: "/hero/lifi.svg", name: "LI.FI" },
];
</script>

<template>
  <div class="ffh vp-raw">
    <!-- HERO -->
    <section class="ffh-hero">
      <div class="ffh-hero-copy">
        <span class="ffh-eyebrow"><span class="ffh-eyebrow-dot" />FlowFi documentation</span>
        <h1 class="ffh-title">
          Everything you need<br />
          to build with <span class="ffh-grad">FlowFi.</span>
        </h1>
        <p class="ffh-lead">
          Guides for every feature, an API for AI agents, and the infrastructure behind
          FlowFi on Arc, all in one place.
        </p>
        <button class="ffh-search" type="button" @click="openSearch">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <span>Search documentation…</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div class="ffh-meta">
          <span class="ffh-live"><span class="ffh-live-dot" />Live on Arc Mainnet</span>
          <span class="ffh-sep" />
          <span>Circle Alliance member</span>
          <span class="ffh-sep" />
          <span>Self-custodial</span>
        </div>
      </div>

      <div class="ffh-hero-art" aria-hidden="true">
        <div class="ffh-art-glow" />
        <svg class="ffh-orbits" viewBox="0 0 520 420">
          <ellipse cx="260" cy="210" rx="238" ry="96" transform="rotate(-18 260 210)" />
          <ellipse cx="260" cy="210" rx="190" ry="150" transform="rotate(24 260 210)" />
        </svg>
        <span class="ffh-orb ffh-orb-1" />
        <span class="ffh-orb ffh-orb-2" />
        <div class="ffh-tile">
          <div class="ffh-tile-depth" />
          <div class="ffh-tile-face">
            <svg viewBox="0 0 100 100">
              <defs>
                <linearGradient id="ffh-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" /><stop offset="1" stop-color="#E4EAFF" /></linearGradient>
                <linearGradient id="ffh-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EEF2FF" /><stop offset="1" stop-color="#C9D5FF" /></linearGradient>
              </defs>
              <g transform="translate(-4.5 -1)">
                <path fill="url(#ffh-a)" d="M24 30C24 22 30 16 38 16H80C84 16 85.5 20 83 23C77 32 68 38 56 38H41C33 38 27 41 24 47Z" />
                <path fill="url(#ffh-b)" d="M24 60C24 51 30 45 39 45H68C72 45 73.5 49 71 52C66 59 58 63 49 63H46C38 63 33 67 31 74L28.8 83C28 86 24 86 24 82Z" />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </section>

    <!-- CATEGORIES -->
    <section class="ffh-cats">
      <a v-for="c in categories" :key="c.title" class="ffh-cat" :href="withBase(c.link)">
        <span class="ffh-cat-icon">
          <svg v-if="c.icon === 'book'" viewBox="0 0 24 24"><path d="M2 4.5A2.5 2.5 0 0 1 4.5 2H11v18H4.5A2.5 2.5 0 0 0 2 22.5zM22 4.5A2.5 2.5 0 0 0 19.5 2H13v18h6.5a2.5 2.5 0 0 1 2.5 2.5z" /></svg>
          <svg v-else-if="c.icon === 'code'" viewBox="0 0 24 24"><path d="m16 18 6-6-6-6M8 6l-6 6 6 6M14.5 4l-5 16" /></svg>
          <svg v-else-if="c.icon === 'route'" viewBox="0 0 24 24"><circle cx="6" cy="19" r="3" /><circle cx="18" cy="5" r="3" /><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" /></svg>
          <svg v-else viewBox="0 0 24 24"><path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" /></svg>
        </span>
        <span class="ffh-cat-body">
          <strong>{{ c.title }}</strong>
          <span>{{ c.text }}</span>
        </span>
        <span class="ffh-cat-cta">{{ c.cta }}<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
      </a>
    </section>

    <!-- FEATURE + CODE -->
    <section class="ffh-split">
      <div class="ffh-feature">
        <div class="ffh-feature-copy">
          <span class="ffh-chip">Infrastructure</span>
          <h2>Built on Circle and Arc,<br />checked before you sign.</h2>
          <ul>
            <li v-for="f in features" :key="f.label">
              <svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" /></svg>
              <span><b>{{ f.label }}</b> {{ f.text }}</span>
            </li>
          </ul>
          <a class="ffh-btn" :href="withBase('/technical/architecture')">
            Explore the architecture
            <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </a>
        </div>
        <div class="ffh-stack" aria-hidden="true">
          <div class="ffh-layer ffh-l3"><span>Arc</span></div>
          <div class="ffh-layer ffh-l2"><span>Circle</span></div>
          <div class="ffh-layer ffh-l1">
            <svg viewBox="0 0 100 100"><g transform="translate(-4.5 -1)"><path fill="#fff" d="M24 30C24 22 30 16 38 16H80C84 16 85.5 20 83 23C77 32 68 38 56 38H41C33 38 27 41 24 47Z" /><path fill="#DCE4FF" d="M24 60C24 51 30 45 39 45H68C72 45 73.5 49 71 52C66 59 58 63 49 63H46C38 63 33 67 31 74L28.8 83C28 86 24 86 24 82Z" /></g></svg>
          </div>
        </div>
      </div>

      <div class="ffh-code">
        <div class="ffh-code-head">
          <span class="ffh-dots"><i /><i /><i /></span>
          <span class="ffh-code-title">Agent API · quick start</span>
          <a class="ffh-code-link" :href="withBase('/developers/api-reference')">API reference →</a>
        </div>
<pre class="ffh-pre"><code><span class="c">// Best swap price on Arc. No API key, 0.001 USDC per request.</span>
<span class="k">const</span> api = <span class="s">"https://agent.flowfi.finance"</span>;
<span class="k">const</span> url = api + <span class="s">"/v1/quote?from=USDC&amp;to=EURC&amp;amount=100"</span>;

<span class="k">const</span> first = <span class="k">await</span> <span class="f">fetch</span>(url);          <span class="c">// 402 Payment Required</span>
<span class="k">const</span> req = <span class="f">pickOption</span>(first.headers.<span class="f">get</span>(<span class="s">"payment-required"</span>));

<span class="k">const</span> res = <span class="k">await</span> <span class="f">fetch</span>(url, {
  headers: { <span class="s">"PAYMENT-SIGNATURE"</span>: <span class="k">await</span> <span class="f">signUsdc</span>(req) },
});

<span class="k">const</span> { best, quotes } = <span class="k">await</span> res.<span class="f">json</span>();
<span class="c">// best → { source: "FlowFi route", amountOut: "…" }</span></code></pre>
        <div class="ffh-code-foot">
          <span><span class="ffh-live-dot" />agent.flowfi.finance</span>
          <a :href="withBase('/developers/example')">Full example →</a>
        </div>
      </div>
    </section>

    <!-- PARTNERS -->
    <section class="ffh-partners">
      <span class="ffh-partners-label">Runs on</span>
      <span v-for="p in partners" :key="p.name" class="ffh-partner"><img :src="withBase(p.src)" :alt="p.name" />{{ p.name }}</span>
    </section>

    <!-- FOOTER -->
    <footer class="ffh-foot">
      <span class="ffh-foot-brand"><img :src="withBase('/favicon.svg')" alt="" />FlowFi</span>
      <span class="ffh-foot-arc"><img :src="withBase('/hero/arc.svg')" alt="" />Built on Arc Mainnet</span>
      <span class="ffh-foot-links">
        <a href="https://flowfi.finance">App</a>
        <a href="https://x.com/flowfifinance">X</a>
        <a href="https://github.com/sekuler/flowfi">GitHub</a>
        <a href="mailto:contact@flowfi.finance">Contact</a>
      </span>
    </footer>
  </div>
</template>
