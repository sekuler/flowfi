import { chainsText, DAYS, dateText, KINDS, type Kind, type Story } from "./printData";
import { COLORS, PrintRenderer } from "./printRenderer";

// The picture people save and post: 1600 x 900, the print on the left and what it says on the right.

export const KIND_NAMES: Record<Kind, string> = {
  arrived: "Arrived on Arc", received: "Received", swap: "Swapped", earn: "Vaults", borrow: "Lending market",
  gateway: "Circle Gateway", sent: "Sent", left: "Left Arc", other: "Approvals and other calls",
};
/** The kinds this print contains, the most frequent first. */
export const kindsIn = (story: Story): Kind[] => KINDS.filter((k) => k !== "other" && story.counts[k] > 0).sort((a, b) => story.counts[b] - story.counts[a]);

export interface CardText { title: [string, string]; period: string; owner: string | null }

const W = 1600, H = 900;
const DISPLAY = "'Bricolage Grotesque', 'Geist', system-ui, sans-serif", TEXT = "'Geist', system-ui, sans-serif";

export async function printCard(story: Story, seed: string, until: number, text: CardText): Promise<HTMLCanvasElement> {
  // Without this the first picture can come out in a fallback font.
  await Promise.all([`700 60px ${DISPLAY}`, `500 24px ${TEXT}`, `600 24px ${TEXT}`].map((f) => document.fonts?.load(f).catch(() => []))).catch(() => []);
  const el = document.createElement("canvas");
  el.width = W;
  el.height = H;
  const g = el.getContext("2d");
  if (!g) throw new Error("This browser can't draw the picture.");
  drawBackdrop(g, W, H, 440, H / 2);

  const print = new PrintRenderer(story, seed);
  const size = 868, x = 20, y = (H - size) / 2;
  print.paint(g, x, y, size, until >= 1 ? 1 : until);
  print.label(g, x, y, size, String(story.moves.length), story.moves.length === 1 ? "transaction" : "transactions");

  const left = 960;
  mark(g, left, 96, 56);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#FFFFFF";
  g.font = `700 34px ${DISPLAY}`;
  g.fillText("FlowFi", left + 72, 136);

  g.font = `700 80px ${DISPLAY}`;
  let line = 268;
  for (const row of text.title) { g.fillText(row, left, line); line += 82; }
  g.fillStyle = "#B9C5F7";
  g.font = `500 25px ${TEXT}`;
  line -= 30;
  g.fillText([text.period, text.owner].filter(Boolean).join("  ·  "), left, line);

  line += 84;
  const facts: [string, string][] = [[String(story.moves.length), "Transactions"], [`${story.activeDays} of ${DAYS}`, "Active days"]];
  facts.forEach(([big, small], i) => {
    const at = left + i * 270;
    g.fillStyle = "#FFFFFF";
    g.font = `700 50px ${DISPLAY}`;
    g.fillText(big, at, line);
    g.fillStyle = "#94A3E0";
    g.font = `500 22px ${TEXT}`;
    g.fillText(small, at, line + 34);
  });
  line += 98;
  if (story.sources.length) {
    g.fillStyle = "#94A3E0";
    g.font = `500 22px ${TEXT}`;
    g.fillText("Arrived from", left, line);
    g.fillStyle = "#FFFFFF";
    g.font = `600 27px ${TEXT}`;
    g.fillText(wrap(g, chainsText(story.sources), W - left - 60)[0], left, line + 36);
    line += 90;
  }

  g.font = `500 21px ${TEXT}`;
  let at = left;
  for (const k of kindsIn(story).slice(0, 6)) {
    const wide = g.measureText(KIND_NAMES[k]).width + 46;
    if (at + wide > W - 50) { at = left; line += 36; }
    g.fillStyle = `rgb(${COLORS[k]})`;
    g.beginPath();
    g.arc(at + 7, line - 7, 7, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#DCE3FF";
    g.fillText(KIND_NAMES[k], at + 24, line);
    at += wide;
  }

  g.fillStyle = "#8FA6FF";
  g.font = `600 27px ${TEXT}`;
  g.fillText("flowfi.finance/print", left, H - 72);
  return el;
}

export function drawBackdrop(g: CanvasRenderingContext2D, w: number, h: number, cx: number, cy: number) {
  const bg = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.8);
  bg.addColorStop(0, "#0E1748");
  bg.addColorStop(0.55, "#080D2C");
  bg.addColorStop(1, "#050817");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
}

function wrap(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const rows: string[] = [""];
  for (const word of text.split(" ")) {
    const next = rows[rows.length - 1] ? `${rows[rows.length - 1]} ${word}` : word;
    if (g.measureText(next).width <= width || !rows[rows.length - 1]) rows[rows.length - 1] = next; else rows.push(word);
  }
  return rows;
}

// The FlowFi app icon, same paths as public/favicon.svg.
function mark(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  g.save();
  g.translate(x, y);
  g.scale(size / 100, size / 100);
  const tile = g.createLinearGradient(0, 0, 100, 100);
  tile.addColorStop(0, "#5B78FF");
  tile.addColorStop(1, "#2238C9");
  g.fillStyle = tile;
  g.beginPath();
  g.roundRect(0, 0, 100, 100, 26);
  g.fill();
  g.translate(-4.5, -1);
  g.fillStyle = "#FFFFFF";
  g.fill(new Path2D("M24 30C24 22 30 16 38 16H80C84 16 85.5 20 83 23C77 32 68 38 56 38H41C33 38 27 41 24 47Z"));
  g.fillStyle = "#DCE4FF";
  g.fill(new Path2D("M24 60C24 51 30 45 39 45H68C72 45 73.5 49 71 52C66 59 58 63 49 63H46C38 63 33 67 31 74L28.8 83C28 86 24 86 24 82Z"));
  g.restore();
}

export const periodText = (story: Story) => `${dateText(story.from)} to ${dateText(story.to - 1)}, ${new Date((story.to - 1) * 1000).getUTCFullYear()}`;

export const toBlob = (el: HTMLCanvasElement) => new Promise<Blob>((done, fail) => el.toBlob((b) => (b ? done(b) : fail(new Error("The picture couldn't be made."))), "image/png"));
