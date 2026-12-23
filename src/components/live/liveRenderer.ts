import { layout, shortUsd, sizeOf, type Flow, type FlowChain, type Spot } from "./flowData";

// Draws the FlowFi Live map on a canvas: chains in a ring, Arc in the middle, one light per real transfer.
// Kept outside React so 60 frames a second never touch component state.

export interface MapNode { chain: FlowChain; domains: number[]; weight: number } // weight: 0..1 share of the biggest chain

const IN = "157,180,255", OUT = "255,158,48";
const FONT = "'Geist', system-ui, sans-serif";
const MAX_COMETS = 260;
const TAGGED_FROM = 250_000; // transfers this large carry their amount during the replay

interface Placed extends MapNode { at: Spot; r: number; bend: number; pulse: number }
interface Comet { node: Placed; out: boolean; usd: number; size: number; wait: number; age: number; life: number; tag: string | null }
interface Ripple { age: number; life: number; reach: number; out: boolean; at: Spot; r: number }

const images = new Map<string, HTMLImageElement>();

export class LiveRenderer {
  private ctx: CanvasRenderingContext2D | null;
  private base = document.createElement("canvas");
  private glow: Record<"in" | "out", HTMLCanvasElement>;
  private nodes: Placed[] = [];
  private source: MapNode[] = [];
  private comets: Comet[] = [];
  private ripples: Ripple[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;
  private center: Spot = { x: 0, y: 0 };
  private arcR = 40;
  private heat = 0;
  private clock = 0;
  private raf = 0;
  private last = 0;
  private dirty = true;
  private picked: number | null = null;
  private canvas: HTMLCanvasElement;
  private onFrame: (ms: number) => void;

  constructor(canvas: HTMLCanvasElement, onFrame: (ms: number) => void) {
    this.canvas = canvas;
    this.onFrame = onFrame;
    this.ctx = canvas.getContext("2d");
    this.glow = { in: sprite(IN, 0.18), out: sprite(OUT, 0.07) };
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.base]) {
      c.width = Math.max(1, Math.round(w * this.dpr));
      c.height = Math.max(1, Math.round(h * this.dpr));
    }
    this.place();
  }

  setNodes(nodes: MapNode[]) {
    this.source = nodes;
    this.place();
  }

  /** Highlights one chain (its first domain number) or none. */
  pick(domain: number | null) {
    if (this.picked === domain) return;
    this.picked = domain;
    this.dirty = true;
    this.paintIfIdle();
  }

  private place() {
    const small = this.w < 620;
    this.arcR = small ? 32 : 46;
    const { center, spots } = layout(this.source.length, this.w, this.h, small ? 38 : 64);
    this.center = center;
    this.nodes = this.source.map((n, i) => ({
      ...n, at: spots[i], r: (small ? 9 : 13) + (small ? 7 : 13) * Math.sqrt(n.weight), bend: i % 2 === 0 ? 0.16 : -0.16, pulse: 0,
    }));
    this.comets = this.comets.flatMap((c) => {
      const node = this.nodeFor(c.node.domains[0]);
      return node ? [{ ...c, node }] : [];
    });
    this.ripples = [];
    for (const src of ["/logos/arc.jpg", ...this.nodes.map((n) => n.chain.logo)]) if (src) this.image(src);
    this.dirty = true;
    this.paintIfIdle();
  }

  private image(src: string): HTMLImageElement {
    let img = images.get(src);
    if (!img) {
      img = new Image();
      img.src = src;
      images.set(src, img);
    }
    if (!img.complete) img.addEventListener("load", () => { this.dirty = true; this.paintIfIdle(); }, { once: true });
    return img;
  }

  private nodeFor(domain: number) { return this.nodes.find((n) => n.domains.includes(domain)); }

  /** One light for one transfer. `wait` delays it; `tagAll` writes the amount next to it whatever its size. */
  spawn(f: Flow, wait = 0, tagAll = false) {
    const node = this.nodeFor(f.domain);
    if (!node || this.comets.length >= MAX_COMETS) return;
    // In the busy replay at most four amounts at once, and never two on top of each other on the same path.
    const tagged = this.comets.filter((c) => c.tag);
    const clash = tagged.some((c) => c.node === node && Math.abs((c.wait || -c.age) - wait) < 900);
    const tag = (tagAll || f.usd >= TAGGED_FROM) && (tagAll || tagged.length < 4) && !clash ? shortUsd(f.usd) : null;
    this.comets.push({ node, out: f.out, usd: f.usd, size: sizeOf(f.usd), wait, age: 0, life: (tagAll ? 3200 : 1700) + Math.random() * 500, tag });
  }

  clear() { this.comets = []; this.ripples = []; this.heat = 0; }

  /** The chain under a point, for mouse and touch. */
  hit(x: number, y: number): MapNode | null {
    let best: Placed | null = null, dist = Infinity;
    for (const n of this.nodes) {
      const d = Math.hypot(n.at.x - x, n.at.y - y);
      if (d < Math.max(24, n.r + 10) && d < dist) { best = n; dist = d; }
    }
    return best;
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    const loop = (t: number) => {
      const ms = Math.min(100, Math.max(0, t - this.last)); // a background tab must not come back with a burst
      this.last = t;
      this.onFrame(ms);
      this.step(ms);
      this.paint();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private paintIfIdle() { if (!this.raf) this.paint(); }

  private step(ms: number) {
    this.clock += ms;
    this.heat *= Math.exp(-ms / 700);
    for (const n of this.nodes) n.pulse *= Math.exp(-ms / 350);
    const kept: Comet[] = [];
    for (const c of this.comets) {
      if (c.wait > 0) { c.wait -= ms; kept.push(c); continue; }
      if (c.age === 0 && !c.out) c.node.pulse = Math.min(1, c.node.pulse + 0.5);
      c.age += ms;
      if (c.age < c.life) { kept.push(c); continue; }
      const strength = c.size / 6.5;
      if (c.out) {
        c.node.pulse = Math.min(1, c.node.pulse + 0.5);
      } else {
        this.heat = Math.min(1, this.heat + 0.06 + strength * 0.4);
        if (c.size > 3.4 && this.ripples.length < 5) this.ripples.push({ age: 0, life: 900 + 700 * strength, reach: 20 + 90 * strength, out: false, at: this.center, r: this.arcR });
      }
    }
    this.comets = kept;
    this.ripples = this.ripples.filter((r) => (r.age += ms) < r.life);
  }

  // The curve between a chain and Arc, cut at the edge of both circles. Leaving traffic bends the other way,
  // so the two directions never cover each other.
  private curve(n: Placed, out: boolean) {
    const { x: ax, y: ay } = n.at, { x: bx, y: by } = this.center;
    const dx = bx - ax, dy = by - ay, bend = out ? -n.bend : n.bend;
    return { ax, ay, bx, by, cx: ax + dx / 2 - dy * bend, cy: ay + dy / 2 + dx * bend, from: n.r / Math.hypot(dx, dy), to: 1 - this.arcR / Math.hypot(dx, dy) };
  }

  private paint() {
    const g = this.ctx;
    if (!g || !this.w || !this.h) return;
    if (this.dirty) { this.paintBase(); this.dirty = false; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.drawImage(this.base, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.paintHalo(g);

    g.globalCompositeOperation = "lighter";
    for (const n of this.nodes) {
      if (n.pulse < 0.02) continue;
      g.strokeStyle = `rgba(${IN},${n.pulse * 0.8})`;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(n.at.x, n.at.y, n.r + 3 + (1 - n.pulse) * 8, 0, Math.PI * 2);
      g.stroke();
    }
    for (const r of this.ripples) {
      const p = r.age / r.life;
      g.strokeStyle = `rgba(${IN},${(1 - p) ** 2 * 0.8})`;
      g.lineWidth = 1.5 + (1 - p) * 1.5;
      g.beginPath();
      g.arc(r.at.x, r.at.y, r.r + r.reach * (1 - (1 - p) ** 3), 0, Math.PI * 2);
      g.stroke();
    }
    for (const c of this.comets) if (c.wait <= 0) this.paintComet(g, c);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    this.paintArc(g);
    for (const c of this.comets) if (c.tag && c.wait <= 0) this.paintTag(g, c, c.tag);
  }

  private paintComet(g: CanvasRenderingContext2D, c: Comet) {
    const k = this.curve(c.node, c.out);
    const point = (p: number) => {
      const t = k.from + (k.to - k.from) * (c.out ? 1 - p : p), u = 1 - t;
      return { x: u * u * k.ax + 2 * u * t * k.cx + t * t * k.bx, y: u * u * k.ay + 2 * u * t * k.cy + t * t * k.by };
    };
    const p = ease(c.age / c.life);
    const fade = Math.min(1, c.age / 160) * Math.min(1, (c.life - c.age) / 120);
    const rgb = c.out ? OUT : IN;
    const steps = 10, tail = 0.1 + c.size * 0.018;
    let prev = point(Math.max(0, p - tail));
    g.lineCap = "round";
    for (let i = 1; i <= steps; i++) {
      const at = point(Math.max(0, p - tail + (tail * i) / steps));
      const s = i / steps;
      g.strokeStyle = `rgba(${rgb},${s * s * 0.75 * fade})`;
      g.lineWidth = Math.max(0.6, c.size * s);
      g.beginPath();
      g.moveTo(prev.x, prev.y);
      g.lineTo(at.x, at.y);
      g.stroke();
      prev = at;
    }
    const d = c.size * 7;
    g.globalAlpha = fade;
    g.drawImage(c.out ? this.glow.out : this.glow.in, prev.x - d / 2, prev.y - d / 2, d, d);
    g.globalAlpha = 1;
  }

  private paintTag(g: CanvasRenderingContext2D, c: Comet, text: string) {
    const k = this.curve(c.node, c.out);
    const e = ease(c.age / c.life), t = k.from + (k.to - k.from) * (c.out ? 1 - e : e), u = 1 - t;
    const x = u * u * k.ax + 2 * u * t * k.cx + t * t * k.bx, y = u * u * k.ay + 2 * u * t * k.cy + t * t * k.by - 16;
    g.globalAlpha = Math.min(1, c.age / 200) * Math.min(1, (c.life - c.age) / 250);
    g.font = `600 13px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const w = g.measureText(text).width + 14;
    g.fillStyle = "rgba(8,13,40,0.86)";
    round(g, x - w / 2, y - 11, w, 22, 11);
    g.fill();
    g.fillStyle = c.out ? `rgb(${OUT})` : "#FFFFFF";
    g.fillText(text, x, y + 0.5);
    g.globalAlpha = 1;
  }

  private paintHalo(g: CanvasRenderingContext2D) {
    const breathe = 0.5 + 0.5 * Math.sin(this.clock / 1400);
    const r = this.arcR * (3.1 + this.heat * 1.5);
    const halo = g.createRadialGradient(this.center.x, this.center.y, this.arcR * 0.7, this.center.x, this.center.y, r);
    halo.addColorStop(0, `rgba(91,120,255,${0.42 + breathe * 0.08 + this.heat * 0.4})`);
    halo.addColorStop(1, "rgba(91,120,255,0)");
    g.fillStyle = halo;
    g.beginPath();
    g.arc(this.center.x, this.center.y, r, 0, Math.PI * 2);
    g.fill();
  }

  private paintArc(g: CanvasRenderingContext2D) {
    const { x, y } = this.center;
    disc(g, x, y, this.arcR, this.image("/logos/arc.jpg"), "A");
    g.lineWidth = 2;
    g.strokeStyle = `rgba(255,255,255,${0.55 + this.heat * 0.45})`;
    g.beginPath();
    g.arc(x, y, this.arcR + 1, 0, Math.PI * 2);
    g.stroke();
  }

  // Everything that doesn't move: background, paths, chain logos and names.
  private paintBase() {
    const g = this.base.getContext("2d");
    if (!g) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const sky = g.createRadialGradient(this.center.x, this.center.y, 0, this.center.x, this.center.y, Math.max(this.w, this.h) * 0.62);
    sky.addColorStop(0, "#18267A");
    sky.addColorStop(0.42, "#0D164A");
    sky.addColorStop(1, "#070B26");
    g.fillStyle = sky;
    g.fillRect(0, 0, this.w, this.h);

    g.lineCap = "round";
    for (const n of this.nodes) {
      const on = this.picked === n.domains[0], dim = this.picked !== null && !on;
      const k = this.curve(n, false);
      const line = g.createLinearGradient(k.ax, k.ay, k.bx, k.by);
      const strength = (0.1 + 0.3 * Math.sqrt(n.weight)) * (dim ? 0.35 : on ? 2 : 1);
      line.addColorStop(0, `rgba(${IN},${strength * 0.35})`);
      line.addColorStop(1, `rgba(${IN},${strength})`);
      g.strokeStyle = line;
      g.lineWidth = 0.8 + 2.4 * n.weight + (on ? 0.8 : 0);
      g.beginPath();
      g.moveTo(k.ax, k.ay);
      g.quadraticCurveTo(k.cx, k.cy, k.bx, k.by);
      g.stroke();
    }
    const small = this.w < 620;
    for (const n of this.nodes) {
      const on = this.picked === n.domains[0], dim = this.picked !== null && !on;
      g.globalAlpha = dim ? 0.4 : 1;
      disc(g, n.at.x, n.at.y, n.r, n.chain.logo ? this.image(n.chain.logo) : null, n.domains.length > 1 ? `+${n.domains.length}` : n.chain.name.charAt(0));
      g.lineWidth = on ? 2.5 : 1.25;
      g.strokeStyle = on ? "#FFFFFF" : "rgba(201,211,255,0.4)";
      g.beginPath();
      g.arc(n.at.x, n.at.y, n.r + 1.5, 0, Math.PI * 2);
      g.stroke();
      g.font = `${on ? 700 : 500} ${small ? 10.5 : 12.5}px ${FONT}`;
      g.textAlign = "center";
      g.textBaseline = "top";
      g.fillStyle = on ? "#FFFFFF" : "#C3CDF7";
      g.fillText(n.chain.name, n.at.x, n.at.y + n.r + 6);
      g.globalAlpha = 1;
    }
  }
}

const ease = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2; };

function sprite(rgb: string, core: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,255,255,1)");
    r.addColorStop(core, "rgba(255,255,255,0.9)");
    r.addColorStop(core + 0.14, `rgba(${rgb},0.6)`);
    r.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
  }
  return c;
}

function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number, img: HTMLImageElement | null, letter: string) {
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.clip();
  if (img && img.complete && img.naturalWidth > 0) {
    g.drawImage(img, x - r, y - r, r * 2, r * 2);
  } else {
    g.fillStyle = "#2A3A8F";
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.fillStyle = "#DCE3FF";
    g.font = `700 ${Math.round(r * 0.85)}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(letter, x, y + 0.5);
  }
  g.restore();
}
