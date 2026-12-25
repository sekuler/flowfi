// Morpho's integrator requirements (docs.morpho.org/developers/earn/vault-ux/ux-requirement):
// a "Powered by Morpho" badge on the screens where users interact with Morpho, and an explicit
// acknowledgment of the Terms of Use + Morpho Disclaimer before the first interaction.
export const TERMS_URL = "https://github.com/sekuler/flowfi/blob/main/TERMS.md";
export const MORPHO_DISCLAIMER_URL = "https://morpho.org/disclaimers/";
const MORPHO_BADGE_SRC = "https://morpho.org/snippet.v1.js";
const MORPHO_BADGE_SRI = "sha384-o5vctdoI4K119T6AU2kFx3S1utrEqZdzkZwcW39c6p97FLU1fqqG0heM5xLbiYip";
const ackKey = (a: string) => `flowfi-morpho-ack-v1-${a.toLowerCase()}`;
export function readAck(a: string) { try { return localStorage.getItem(ackKey(a)) === "1"; } catch { return false; } }
export function saveAck(a: string) { try { localStorage.setItem(ackKey(a), "1"); } catch { /* ask again next time */ } }
export function loadMorphoBadge() {
  if (document.querySelector(`script[src="${MORPHO_BADGE_SRC}"]`)) return;
  const el = document.createElement("script");
  el.src = MORPHO_BADGE_SRC;
  el.integrity = MORPHO_BADGE_SRI;
  el.crossOrigin = "anonymous";
  el.async = true;
  document.head.appendChild(el);
}
