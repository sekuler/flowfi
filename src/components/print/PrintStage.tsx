import { useEffect, useRef } from "react";
import { DAY, DAYS, dateText, paceOf, type Story } from "./printData";
import { PrintRenderer } from "./printRenderer";

// The canvas that draws a Flow Print day by day, then keeps it alive. Knows nothing about where the data comes from.

interface Props {
  story: Story;
  seed: string;
  /** 0..1: how much of the 100 days has happened. */
  until: number;
  /** Goes up to draw it again from the start. */
  run?: number;
  /** Tells the page which day is being drawn; `null` once the print is complete. */
  onDay?: (day: number | null) => void;
  /** Loops forever (front page) instead of resting on the finished print. */
  loop?: boolean;
}

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function PrintStage({ story, seed, until, run = 0, onDay, loop = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tell = useRef(onDay);
  useEffect(() => { tell.current = onDay; }, [onDay]);

  useEffect(() => {
    const el = canvas.current, holder = box.current;
    const g = el?.getContext("2d");
    if (!el || !holder || !g) return;
    const print = new PrintRenderer(story, seed);
    const pace = paceOf(story, until);
    const quiet = still();
    let time = quiet ? pace.ms : 0, rest = 0, last = performance.now(), frame = 0, day: number | null | undefined, visible = true, size = 0;

    const fit = () => {
      size = Math.round(Math.min(holder.clientWidth, holder.clientHeight) * Math.min(2, window.devicePixelRatio || 1));
      if (el.width !== size) { el.width = size; el.height = size; }
    };
    const paint = () => {
      if (!size) return;
      const done = time >= pace.ms, at = pace.at(time);
      g.clearRect(0, 0, size, size);
      print.paint(g, 0, 0, size, at, done && !quiet ? rest / 1000 : 0);
      const now = Math.min(DAYS, Math.floor(at * DAYS) + 1);
      if (done) print.label(g, 0, 0, size, String(story.moves.length), story.moves.length === 1 ? "transaction" : "transactions");
      else print.label(g, 0, 0, size, `Day ${now}`, dateText(story.from + (now - 1) * DAY));
      const said = done ? null : now;
      if (said !== day) { day = said; tell.current?.(said); }
    };
    const step = (t: number) => {
      const ms = Math.min(80, Math.max(0, t - last)); // a background tab must not jump ahead
      last = t;
      if (visible) {
        if (time < pace.ms) time += ms;
        else { rest += ms; if (loop && rest > 6000) { time = 0; rest = 0; } }
        paint();
      }
      frame = requestAnimationFrame(step);
    };

    fit();
    paint();
    const sizes = new ResizeObserver(() => { fit(); paint(); });
    sizes.observe(holder);
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    seen.observe(holder);
    // The numbers in the middle use the page's own fonts, which can arrive a moment later.
    void document.fonts?.ready.then(paint);
    if (!quiet) frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); sizes.disconnect(); seen.disconnect(); };
  }, [story, seed, until, run, loop]);

  return (
    <div ref={box} style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>
      <canvas ref={canvas} role="img" aria-label={`A circular drawing of ${story.moves.length} transactions over ${story.activeDays} active days on Arc.`}
        style={{ display: "block", height: "100%", maxWidth: "100%", aspectRatio: "1 / 1", objectFit: "contain" }} />
    </div>
  );
}
