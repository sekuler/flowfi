<script setup lang="ts">
import { withBase } from "vitepress";

const openSearch = () => {
  document.querySelector<HTMLButtonElement>("#local-search button, .VPNavBarSearch button, .DocSearch-Button")?.click();
};

const links = [
  { title: "Docs home", text: "Start from the top", link: "/" },
  { title: "Quick start", text: "Get USDC onto Arc", link: "/guide/quick-start" },
  { title: "Agent API", text: "For developers and agents", link: "/developers/agent-api" },
  { title: "FAQ", text: "Common questions", link: "/help/faq" },
];
</script>

<template>
  <div class="nf">
    <div class="nf-glow" />
    <div class="nf-inner">
      <span class="nf-eyebrow"><span class="nf-dot" />Page not found</span>
      <div class="nf-code">404</div>
      <h1>This page isn't here.</h1>
      <p>It may have moved, or the link has a typo. Search the docs or pick a place to start.</p>
      <button class="nf-search" type="button" @click="openSearch">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span>Search documentation…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div class="nf-links">
        <a v-for="l in links" :key="l.title" :href="withBase(l.link)" class="nf-link">
          <strong>{{ l.title }}</strong>
          <span>{{ l.text }}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </a>
      </div>
    </div>
  </div>
</template>

<style scoped>
.nf {
  position: relative;
  min-height: calc(100vh - var(--vp-nav-height));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  overflow: hidden;
}
.nf-glow {
  position: absolute;
  top: 10%;
  left: 50%;
  width: 640px;
  height: 640px;
  margin-left: -320px;
  border-radius: 50%;
  background: radial-gradient(closest-side, rgba(91, 120, 255, 0.22), transparent 70%);
  filter: blur(20px);
  pointer-events: none;
}
.nf-inner {
  position: relative;
  width: 100%;
  max-width: 640px;
  text-align: center;
}
.nf-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(61, 90, 241, 0.08);
  border: 1px solid rgba(61, 90, 241, 0.16);
  color: var(--vp-c-brand-1);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.nf-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.nf-code {
  margin-top: 18px;
  font-size: clamp(96px, 18vw, 160px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.06em;
  background: linear-gradient(160deg, #8ea2ff 0%, #3d5af1 55%, #2238c9 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
h1 {
  margin-top: 14px;
  font-size: 30px;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--vp-c-text-1);
}
p {
  margin: 12px auto 0;
  max-width: 460px;
  font-size: 16px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.nf-search {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  max-width: 460px;
  margin: 28px auto 0;
  padding: 13px 14px 13px 18px;
  border-radius: 14px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  box-shadow: 0 10px 30px -12px rgba(30, 50, 150, 0.25);
  color: var(--vp-c-text-2);
  font-size: 15px;
  cursor: text;
  transition: border-color 0.2s;
}
.nf-search:hover {
  border-color: rgba(61, 90, 241, 0.45);
}
.nf-search span {
  flex: 1;
  text-align: left;
}
.nf-search kbd {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  font-family: var(--vp-font-family-mono);
  font-size: 11px;
}
.nf-links {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 32px;
  text-align: left;
}
.nf-link {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 16px 44px 16px 18px;
  border-radius: 14px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  text-decoration: none;
  transition:
    border-color 0.2s,
    transform 0.2s,
    box-shadow 0.2s;
}
.nf-link:hover {
  border-color: rgba(61, 90, 241, 0.4);
  transform: translateY(-2px);
  box-shadow: 0 16px 30px -20px rgba(30, 50, 150, 0.4);
}
.nf-link strong {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}
.nf-link span {
  font-size: 13px;
  color: var(--vp-c-text-2);
}
.nf-link svg {
  position: absolute;
  right: 16px;
  top: 50%;
  width: 16px;
  height: 16px;
  margin-top: -8px;
  color: var(--vp-c-brand-1);
  transition: transform 0.2s;
}
.nf-link:hover svg {
  transform: translateX(3px);
}
@media (max-width: 520px) {
  .nf-links {
    grid-template-columns: 1fr;
  }
}
</style>
