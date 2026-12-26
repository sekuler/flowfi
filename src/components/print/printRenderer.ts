import { DAY, DAYS, seeded, type Kind, type Story } from "./printData";

// Draws a Flow Print. Once around the circle is 100 days, starting at the top. The ridges are one wallet's ring, like the
// lines of a fingerprint: they swell on the days it was busy. Every ray is one real transaction, coloured by what it was.
// The shape depends only on the wallet and its transactions, so the same print always comes out the same.

export const COLORS: Record<Kind, string> = {
  arrived: "122,170,255", received: "94,214,255", swap: "177,140,255", earn: "72,226,160", borrow: "255,128,110",
  gateway: "70,196,232", sent: "255,196,88", left: "255,150,54", other: "120,136,206",
};
const IDLE: [number, number, number] = [58, 80, 176];
/** A bright colour for a dark ground: `turn` 0..1 is where it stands on the colour wheel. */
function ink(turn: number): [number, number, number] {
  const h = (((turn % 1) + 1) % 1) * 6, light = 0.63, c = 1 - Math.abs(2 * light - 1);
  const at = (n: number) => 255 * (light + c * Math.min(0.5, Math.max(-0.5, Math.abs(((h + n) % 6) - 3) - 1.5)));
  return [at(0), at(4), at(2)];
}
const FONT = "'Geist', system-ui, sans-serif";
const DISPLAY = "'Bricolage Grotesque', 'Geist', system-ui, sans-serif";
const TAU = Math.PI * 2;
const TOP = -Math.PI / 2;
const RIDGES = 26;
const STEPS = 900; // points around the circle

interface Ray { at: number; angle: number; kind: Kind; size: number; inward: boolean }

export class PrintRenderer {
  private art = document.createElement("canvas"); // what has been drawn so far; only new parts are added each frame
  private rays: Ray[] = [];
  private lift: Float32Array = new Float32Array(STEPS + 1); // 0..1, how much the ridges swell at each point
  private fan: Float32Array = new Float32Array(STEPS + 1); // the blades of a print with few transactions
  private wave: Float32Array = new Float32Array(STEPS + 1); // the wallet's own shape, -1..1
  private tint: string[] = [];
  private calm = 0; // 1: hardly any transactions yet, 0: plenty. The fewer there are, the more the wallet's own fan shows
  private months: { angle: number; text: string }[] = [];
  private drawnTo = 0; // 0..1 around the circle
  private nextRay = 0;
  private size = 0;
  private story: Story;
  private seed: string;

  constructor(story: Story, seed: string) {
    this.story = story;
    this.seed = seed;
    this.prepare();
  }

  private prepare() {
    const { from, to, moves } = this.story;
    this.lift = new Float32Array(STEPS + 1);
    const span = to - from;
    const weights = new Float32Array(STEPS + 1);
    const mix = Array.from({ length: STEPS + 1 }, () => [0, 0, 0, 0] as [number, number, number, number]);
    const reach = Math.ceil((2.4 / DAYS) * STEPS), sigma = (0.95 / DAYS) * STEPS;
    for (const m of moves) {
      const centre = Math.round(((m.t - from) / span) * STEPS);
      const w = m.kind === "other" ? 0.12 : 0.3 + m.size;
      const [r, g, b] = COLORS[m.kind].split(",").map(Number);
      for (let i = centre - reach; i <= centre + reach; i++) {
        if (i < 0 || i > STEPS) continue; // day 100 doesn't run over into day 1
        const j = i;
        const k = w * Math.exp(-((i - centre) ** 2) / (2 * sigma * sigma));
        weights[j] += k;
        const c = mix[j];
        c[0] += r * k; c[1] += g * k; c[2] += b * k; c[3] += k;
      }
    }
    this.calm = Math.exp(-moves.filter((m) => m.kind !== "other").length / 30);
    const own = 0.2 + 0.8 * this.calm, hue = seeded(`${this.seed} ink`), start = hue(), way = hue() < 0.5 ? -1 : 1;
    for (let i = 0; i <= STEPS; i++) {
      this.lift[i] = 1 - Math.exp(-weights[i] / 1.5);
      const c = mix[i], a = Math.min(1, weights[i] * 1.6), p = ink(start + (way * i) / STEPS); // the quiet days wear the whole colour wheel, turned by the address
      const at = (n: 0 | 1 | 2) => Math.round((IDLE[n] * (1 - own) + p[n] * own) * (1 - a) + (c[3] ? c[n] / c[3] : 0) * a);
      this.tint[i] = `${at(0)},${at(1)},${at(2)}`;
    }

    const random = seeded(this.seed);
    const parts = [2, 3, 5, 7].map((n) => ({ n, amp: (0.35 + random() * 0.65) / Math.sqrt(n), phase: random() * TAU }));
    const total = parts.reduce((s, p) => s + p.amp, 0);
    for (let i = 0; i <= STEPS; i++) this.wave[i] = parts.reduce((s, p) => s + p.amp * Math.sin((i / STEPS) * TAU * p.n + p.phase), 0) / total;
    // The blades of the fan: as many as the address says. They step back as real days take their place.
    const blades = 9 + Math.floor(random() * 7), turn = random() * Math.PI;
    for (let i = 0; i <= STEPS; i++) this.fan[i] = this.calm * (Math.abs(Math.sin((i / STEPS) * Math.PI * blades + turn)) ** 0.7 - 0.5);

    this.rays = moves.filter((m) => m.kind !== "other").map((m) => {
      const at = (m.t - from) / span;
      return { at, angle: TOP + at * TAU, kind: m.kind, size: m.size, inward: m.kind === "arrived" || m.kind === "received" };
    });

    for (let t = from; t < to; t += DAY) {
      const d = new Date(t * 1000);
      if (t !== from && d.getUTCDate() !== 1) continue;
      // The starting month is only written when the next one isn't right next to it.
      if (t === from && d.getUTCDate() > 26) continue;
      this.months.push({ angle: TOP + ((t - from) / span) * TAU, text: d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase() });
    }
  }

  /** Another wallet or another 100 days on the same canvas. */
  show(story: Story, seed: string) {
    this.story = story;
    this.seed = seed;
    this.months = [];
    this.prepare();
    this.restart();
  }

  private resize(size: number) {
    const s = Math.max(1, Math.round(size));
    if (s === this.size) return;
    this.size = s;
    this.art.width = s;
    this.art.height = s;
    this.restart();
  }

  private restart() {
    this.drawnTo = 0;
    this.nextRay = 0;
    this.art.getContext("2d")?.clearRect(0, 0, this.size, this.size);
  }

  private radius(ridge: number, i: number) {
    const k = ridge / (RIDGES - 1); // 0 inside, 1 outside
    const base = 0.235 + k * 0.305;
    return (base + this.wave[i] * 0.02 * (0.35 + k) + this.fan[i] * 0.13 * k ** 1.5 + this.lift[i] * 0.115 * k ** 1.35) * this.size * 0.5 * 1.12;
  }

  /** Adds everything between what is already drawn and `to` (0..1 around the circle). */
  private advance(to: number) {
    const g = this.art.getContext("2d");
    if (!g) return;
    if (to < this.drawnTo) this.restart();
    const c = this.size / 2, u = this.size / 1000;
    const first = Math.floor(this.drawnTo * STEPS), last = Math.floor(to * STEPS);
    g.globalCompositeOperation = "lighter";
    g.lineCap = "butt"; // round ends would double up where two pieces meet and show as dots
    // A few steps share one colour, so each ridge is one short line instead of many.
    for (let i = first; i < last; i += 3) {
      const end = Math.min(last, i + 3);
      const lift = this.lift[i];
      for (let r = 0; r < RIDGES; r++) {
        const k = r / (RIDGES - 1);
        g.strokeStyle = `rgba(${this.tint[i]},${0.26 + 0.3 * k * (0.4 + lift) + 0.3 * lift * k + this.calm * (0.12 + 0.34 * k)})`;
        g.lineWidth = Math.max(1.05, (1 + 1.6 * lift * k + 0.7 * this.calm * k) * u); // never thinner than a pixel, or phones lose the quiet days
        g.beginPath();
        for (let j = i; j <= end; j++) {
          const a = TOP + (j / STEPS) * TAU, d = this.radius(r, j);
          if (j === i) g.moveTo(c + Math.cos(a) * d, c + Math.sin(a) * d); else g.lineTo(c + Math.cos(a) * d, c + Math.sin(a) * d);
        }
        g.stroke();
      }
    }
    while (this.nextRay < this.rays.length && this.rays[this.nextRay].at <= to) this.ray(g, this.rays[this.nextRay++]);
    this.drawnTo = Math.max(this.drawnTo, to);
  }

  private rim(at: number) { return this.radius(RIDGES - 1, Math.min(STEPS, Math.round(at * STEPS))); }

  private ray(g: CanvasRenderingContext2D, ray: Ray) {
    const c = this.size / 2, u = this.size / 1000;
    const cos = Math.cos(ray.angle), sin = Math.sin(ray.angle);
    const rim = this.rim(ray.at) + 7 * u;
    const tip = Math.min(rim + (26 + 112 * ray.size ** 1.15) * u, 466 * u);
    const color = COLORS[ray.kind];
    const line = g.createLinearGradient(c + cos * rim, c + sin * rim, c + cos * tip, c + sin * tip);
    // Arrivals are brightest where they land, everything that goes out is brightest at its end.
    line.addColorStop(0, `rgba(${color},${ray.inward ? 0.95 : 0.1})`);
    line.addColorStop(1, `rgba(${color},${ray.inward ? 0.12 : 0.9})`);
    g.strokeStyle = line;
    g.lineWidth = (1.3 + 1.6 * ray.size) * u;
    g.beginPath();
    g.moveTo(c + cos * rim, c + sin * rim);
    g.lineTo(c + cos * tip, c + sin * tip);
    g.stroke();
    const d = ray.inward ? rim : tip;
    spot(g, c + cos * d, c + sin * d, (2.6 + 5.4 * ray.size) * u, color);
  }

  /** Text in the middle of the ring: the day while it is being drawn, what it adds up to afterwards. */
  label(g: CanvasRenderingContext2D, x: number, y: number, size: number, big: string, small: string) {
    const u = size / 1000, cx = x + size / 2, cy = y + size / 2;
    g.save();
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillStyle = "#FFFFFF";
    g.font = `700 ${(big.length > 3 ? 58 : 68) * u}px ${DISPLAY}`;
    g.fillText(big, cx, cy + 14 * u);
    g.fillStyle = "rgba(190,204,250,0.85)";
    g.font = `500 ${17.5 * u}px ${FONT}`;
    g.fillText(small, cx, cy + 44 * u);
    g.restore();
  }

  /**
   * One frame. `progress` 0..1 is how far around the circle the drawing has come; `beat` (seconds) moves the light that
   * keeps travelling along a finished print. Everything else on the canvas is left alone.
   */
  paint(g: CanvasRenderingContext2D, x: number, y: number, size: number, progress: number, beat = 0) {
    this.resize(size);
    this.advance(Math.min(1, Math.max(0, progress)));
    g.save();
    g.translate(x, y);
    const c = this.size / 2, u = this.size / 1000;

    const glow = g.createRadialGradient(c, c, 0, c, c, c);
    glow.addColorStop(0, "rgba(61,90,241,0.05)");
    glow.addColorStop(0.55, "rgba(61,90,241,0.17)");
    glow.addColorStop(1, "rgba(61,90,241,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, this.size, this.size);

    this.scale(g, c, u, progress);
    g.globalCompositeOperation = "lighter";
    g.drawImage(this.art, 0, 0);
    if (progress > 0 && progress < 1) this.needle(g, c, u, progress);
    else if (progress >= 1 && beat > 0) this.pulse(g, c, u, beat);
    g.restore();
  }

  private scale(g: CanvasRenderingContext2D, c: number, u: number, progress: number) {
    for (let d = 0; d < DAYS; d++) {
      const a = TOP + (d / DAYS) * TAU, reached = d / DAYS <= progress;
      g.strokeStyle = `rgba(157,180,255,${reached ? 0.42 : 0.16})`;
      g.lineWidth = u;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * 108 * u, c + Math.sin(a) * 108 * u);
      g.lineTo(c + Math.cos(a) * (d % 10 === 0 ? 122 : 115) * u, c + Math.sin(a) * (d % 10 === 0 ? 122 : 115) * u);
      g.stroke();
    }
    g.fillStyle = "rgba(174,190,245,0.75)";
    g.font = `600 ${15 * u}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const m of this.months) {
      g.save();
      g.translate(c + Math.cos(m.angle) * 490 * u, c + Math.sin(m.angle) * 490 * u);
      const flip = Math.sin(m.angle) > 0.02;
      g.rotate(m.angle + (flip ? -Math.PI / 2 : Math.PI / 2));
      g.fillText(m.text, 0, 0);
      g.restore();
    }
  }

  // The bright edge that draws the ring.
  private needle(g: CanvasRenderingContext2D, c: number, u: number, progress: number) {
    const a = TOP + progress * TAU, rim = this.rim(progress) + 26 * u;
    const line = g.createLinearGradient(c, c, c + Math.cos(a) * rim, c + Math.sin(a) * rim);
    line.addColorStop(0.25, "rgba(200,214,255,0)");
    line.addColorStop(0.9, "rgba(226,234,255,0.9)");
    line.addColorStop(1, "rgba(226,234,255,0)");
    g.strokeStyle = line;
    g.lineWidth = 2.4 * u;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * 126 * u, c + Math.sin(a) * 126 * u);
    g.lineTo(c + Math.cos(a) * rim, c + Math.sin(a) * rim);
    g.stroke();
    spot(g, c + Math.cos(a) * (rim - 26 * u), c + Math.sin(a) * (rim - 26 * u), 6 * u, "226,234,255");
  }

  // Two lights that run along the ridges for as long as the print is on screen.
  private pulse(g: CanvasRenderingContext2D, c: number, u: number, beat: number) {
    for (let n = 0; n < 2; n++) {
      const head = (beat / 9 + n * 0.5) % 1, ridge = n ? RIDGES - 1 : Math.round((RIDGES - 1) * 0.62);
      const from = Math.floor(head * STEPS), tail = 80;
      g.lineWidth = 2.2 * u;
      for (let i = 0; i < tail; i += 4) {
        g.strokeStyle = `rgba(226,234,255,${0.75 * (i / tail) ** 2})`;
        g.beginPath();
        for (let j = 0; j <= 4; j++) {
          const s = (((from - tail + i + j) % STEPS) + STEPS) % STEPS, a = TOP + (s / STEPS) * TAU, d = this.radius(ridge, s);
          if (j) g.lineTo(c + Math.cos(a) * d, c + Math.sin(a) * d); else g.moveTo(c + Math.cos(a) * d, c + Math.sin(a) * d);
        }
        g.stroke();
      }
    }
  }
}

// Halos add up where marks meet, the dots themselves don't: a crowded day keeps its colours instead of turning white.
function spot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const disc = (radius: number, fill: string | CanvasGradient) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.fill();
  };
  const halo = g.createRadialGradient(x, y, 0, x, y, r * 3.4);
  halo.addColorStop(0, `rgba(${color},0.42)`);
  halo.addColorStop(1, `rgba(${color},0)`);
  disc(r * 3.4, halo);
  const before = g.globalCompositeOperation;
  g.globalCompositeOperation = "source-over";
  disc(r, `rgb(${color})`);
  disc(r * 0.42, "rgba(255,255,255,0.7)");
  g.globalCompositeOperation = before;
}
