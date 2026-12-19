<script setup lang="ts">
const cards = [
  { icon: "/hero/arc.svg", title: "Built on Arc", sub: "Live on Arc Mainnet", pos: "tl" },
  { icon: "/hero/usdc.png", title: "Integrated with USDC", sub: "Bridge, Gateway, Earn", pos: "tr" },
  { icon: "/hero/circle.png", title: "Circle Alliance", sub: "Certified member", pos: "bl" },
  { icon: "", title: "Best price on Arc", sub: "4 sources compared", pos: "br" },
];
const partners = [
  { src: "/hero/circle.png", name: "Circle" },
  { src: "/hero/morpho.jpg", name: "Morpho" },
  { src: "/hero/aave.svg", name: "Aave" },
  { src: "/hero/uniswap.svg", name: "Uniswap" },
];
</script>

<template>
  <div class="ff-hero">
    <div class="ff-glow" />
    <img class="ff-logo" src="/favicon.svg" alt="FlowFi" />
    <div v-for="(c, i) in cards" :key="c.title" class="ff-card" :class="'ff-' + c.pos" :style="{ animationDelay: i * 0.9 + 's' }">
      <img v-if="c.icon" class="ff-icon" :src="c.icon" alt="" />
      <span v-else class="ff-icon ff-swap" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M7 4v14M7 18l-3-3M7 18l3-3M17 20V6M17 6l-3 3M17 6l3 3" />
        </svg>
      </span>
      <span class="ff-text">
        <strong>{{ c.title }}</strong>
        <small>{{ c.sub }}</small>
      </span>
    </div>
    <div class="ff-partners">
      <div class="ff-label">Integrated with</div>
      <div class="ff-row">
        <span v-for="p in partners" :key="p.name" class="ff-p"><img :src="p.src" :alt="p.name" />{{ p.name }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ff-hero {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 320px;
  min-height: 320px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-bottom: 64px;
}

.ff-glow {
  position: absolute;
  top: 4%;
  width: 70%;
  height: 70%;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(91, 120, 255, 0.35) 0%, rgba(34, 56, 201, 0) 70%);
  filter: blur(30px);
}

.ff-logo {
  position: relative;
  width: 46%;
  max-width: 200px;
  border-radius: 22%;
  box-shadow: 0 24px 60px rgba(61, 90, 241, 0.35);
}

.ff-card {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px 10px 10px;
  border-radius: 14px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  box-shadow: 0 10px 30px rgba(11, 20, 55, 0.12);
  white-space: nowrap;
  animation: ff-float 6s ease-in-out infinite;
}

.ff-tl { top: 2%; left: 6%; }
.ff-tr { top: 14%; right: -2%; }
.ff-bl { bottom: 34%; left: 2%; }
.ff-br { bottom: 24%; right: 0; }

.ff-partners {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.ff-label {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--vp-c-text-3);
}

.ff-row {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  justify-content: center;
}

.ff-p {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
}

.ff-p img {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: contain;
}

.ff-icon {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  flex-shrink: 0;
  object-fit: cover;
}

.ff-swap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #3d5af1;
  color: #fff;
}

.ff-text {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}

.ff-text strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.ff-text small {
  font-size: 11px;
  color: var(--vp-c-text-2);
}

@keyframes ff-float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-8px); }
}

@media (prefers-reduced-motion: reduce) {
  .ff-card { animation: none; }
}

@media (max-width: 639px) {
  .ff-card { padding: 7px 10px 7px 7px; gap: 7px; }
  .ff-icon { width: 22px; height: 22px; }
  .ff-text strong { font-size: 11px; }
  .ff-text small { display: none; }
  .ff-tr, .ff-bl { display: none; }
  .ff-tl { top: 8%; left: 2%; }
  .ff-br { bottom: 30%; right: 2%; }
  .ff-row { gap: 12px; }
  .ff-p { font-size: 12px; }
  .ff-p img { width: 18px; height: 18px; }
}
</style>
