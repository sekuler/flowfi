import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { DAYS, daysBegun, parsePrint, storyOf, windowOf, type Story } from "./printData";
import PrintStage from "./PrintStage";

// Flow Print on the front page: the example print drawing itself, and the way to your own. Loaded only when a visitor
// gets near it. It makes no request for anyone's data.
export default function PrintTeaser({ onOpen }: { onOpen: () => void }) {
  const [view, setView] = useState<{ story: Story; until: number } | null>(null);
  useEffect(() => {
    let gone = false;
    import("./example.json").then((m) => {
      const data = parsePrint(m.default), now = Date.now() / 1000, w = windowOf("first", now);
      if (data && !gone) setView({ story: storyOf(data, w), until: daysBegun(w, now) / DAYS });
    }).catch(() => {});
    return () => { gone = true; };
  }, []);

  return (
    <div className="ffpt">
      <style>{CSS}</style>
      <div className="ffpt-say">
        <h2>See what your 100 days on Arc look like</h2>
        <p>Flow Print turns one wallet's real transactions on Arc into a drawing: every arrival, swap, deposit and payment since the network opened. No two come out the same.</p>
        <button type="button" onClick={onOpen}>See your Flow Print <ArrowRight size={17} /></button>
        <small>Works with any address. No wallet connection needed, and no amounts are shown.</small>
      </div>
      <div className="ffpt-art">{view && <PrintStage story={view.story} seed="flowfi example" until={view.until} loop />}</div>
    </div>
  );
}

const CSS = `
.ffpt { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); align-items: center; gap: 12px; border-radius: 32px; overflow: hidden; color: #fff; background: radial-gradient(80% 120% at 76% 50%, #0E1748 0%, #080D2C 55%, #050817 100%); box-shadow: 0 34px 70px -38px rgba(13,22,74,.8); }
.ffpt-say { padding: clamp(28px, 4.5vw, 64px); padding-right: 0; }
.ffpt h2 { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; font-size: clamp(30px, 3.7vw, 50px); font-weight: 700; letter-spacing: -.035em; line-height: 1.08; text-wrap: balance; }
.ffpt p { margin: 18px 0 28px; max-width: 44ch; font-size: 17px; line-height: 1.6; color: #C3CDF7; }
.ffpt button { display: inline-flex; align-items: center; gap: 10px; height: 54px; padding: 0 26px; border: none; border-radius: 16px; background: #fff; color: #14205E; font-family: inherit; font-size: 16px; font-weight: 700; cursor: pointer; }
.ffpt button:hover { background: #E6EBFF; }
.ffpt button:focus-visible { outline: 2px solid #8FA6FF; outline-offset: 3px; }
.ffpt small { display: block; margin-top: 16px; font-size: 13px; line-height: 1.5; color: #94A3E0; }
.ffpt-art { height: clamp(380px, 46vw, 600px); padding: 10px; }
@media (max-width: 860px) {
  .ffpt { grid-template-columns: 1fr; border-radius: 24px; }
  .ffpt-say { padding: 30px 22px 0; }
  .ffpt-art { height: auto; aspect-ratio: 1 / 1; }
  .ffpt button { width: 100%; justify-content: center; }
}
`;
