import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, Copy, Download, RotateCcw, Share2 } from "lucide-react";
import { showToast } from "../../toast";
import { SITE } from "../../routes";
import {
  ARC_OPENED, chainsText, dateText, DAY, DAYS, daysBegun, parsePrint, shortAddress, storyOf, windowOf,
  type Kind, type PrintData, type Span,
} from "./printData";
import { kindsIn, KIND_NAMES, periodText, printCard, toBlob } from "./printCard";
import { COLORS } from "./printRenderer";
import PrintStage from "./PrintStage";

// Flow Print: 100 days of one wallet on Arc as a single drawing, made from its real transactions (/api/print).
// Works for any address without connecting a wallet. It reads public chain data, and shows no amounts.

interface Props {
  /** Address from the link (/print/0x…), if any. */
  of: string | null;
  wallet: string | null;
  onOpen: (address: string | null) => void;
  onConnect: () => void;
  onBring: () => void;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const COLOR = (k: Kind) => `rgb(${COLORS[k]})`;

type Load = { of: string; data: PrintData } | { of: string; error: string } | null;

async function loadPrint(address: string, signal: AbortSignal): Promise<PrintData> {
  const r = await fetch(`/api/print?address=${address}`, { signal });
  const body = await r.json().catch(() => null) as { error?: unknown } | null;
  if (!r.ok) throw new Error(typeof body?.error === "string" ? body.error : "Arc's history didn't answer. Please try again.");
  const data = parsePrint(body);
  if (!data) throw new Error("Arc's history didn't answer. Please try again.");
  return data;
}

export default function FlowPrint({ of, wallet, onOpen, onConnect, onBring }: Props) {
  const target = (of ?? wallet)?.toLowerCase() ?? null; // null: the built-in example
  const mine = !!wallet && target === wallet.toLowerCase();
  const [load, setLoad] = useState<Load>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<{ of: string; span: Span } | null>(null);
  const [run, setRun] = useState(0);
  const [day, setDay] = useState<number | null>(1);
  const [typed, setTyped] = useState("");
  const [typedBad, setTypedBad] = useState(false);
  const [named, setNamed] = useState(false); // the address on the picture: off unless the person turns it on
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now() / 1000);

  const key = target ?? "example";
  useEffect(() => {
    const stop = new AbortController();
    const get = target
      ? loadPrint(target, stop.signal)
      : import("./example.json").then((m) => { const d = parsePrint(m.default); if (!d) throw new Error("The example couldn't be loaded."); return d; });
    get.then((data) => { if (!stop.signal.aborted) setLoad({ of: key, data }); })
      .catch((e: unknown) => { if (!stop.signal.aborted) setLoad({ of: key, error: e instanceof Error ? e.message : "Please try again." }); });
    return () => stop.abort();
  }, [target, key, attempt]);

  const here = load?.of === key ? load : null; // never the previous wallet's print under a new address
  const data = here && "data" in here ? here.data : null;
  const error = here && "error" in here ? here.error : null;

  // Arc's first 100 days when the wallet was there, else its latest 100.
  const natural: Span = useMemo(() => {
    const w = windowOf("first", now);
    return !data || data.moves.some((m) => m.t >= w.from && m.t < w.to) ? "first" : "last";
  }, [data, now]);
  const span = picked?.of === key ? picked.span : natural;
  const period = useMemo(() => windowOf(span, now), [span, now]);
  const story = useMemo(() => (data ? storyOf(data, period) : null), [data, period]);
  const begun = daysBegun(period, now);
  const seed = data?.address ?? "flowfi example";
  // The second tab only makes sense once the two periods differ.
  const twoSpans = now >= ARC_OPENED + DAYS * DAY;

  const onDay = useCallback((d: number | null) => setDay(d), []);
  const done = day === null;
  const moments = story?.moments ?? [];
  const reached = moments.filter((m) => day === null || m.day <= day);

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = typed.trim();
    if (!ADDRESS.test(a)) { setTypedBad(true); return; }
    setTypedBad(false);
    setTyped("");
    onOpen(a.toLowerCase());
  }

  // ---- the picture ----
  const picture = useCallback(async () => {
    if (!story) throw new Error("Nothing to save yet.");
    const title: [string, string] = span === "first" ? ["Arc's first", "100 days"] : [mine ? "My last" : "The last", "100 days on Arc"];
    const text = { title, period: periodText(story), owner: named && data?.address ? shortAddress(data.address) : null };
    return toBlob(await printCard(story, seed, begun / DAYS, text));
  }, [story, span, mine, named, data, seed, begun]);

  function save(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "flow-print.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function onSave() {
    setBusy(true);
    try { save(await picture()); } catch (e) { showToast(e instanceof Error ? e.message : "The picture couldn't be made.", "error"); } finally { setBusy(false); }
  }

  async function onShare() {
    const link = `${SITE}/print`;
    const text = `${mine ? "My wallet's" : "One wallet's"} ${span === "first" ? "path through the first 100 days of @arc" : "last 100 days on @arc"}, drawn from its real transactions.\n\nSee yours on FlowFi:`;
    setBusy(true);
    try {
      const touch = window.matchMedia("(pointer: coarse)").matches;
      if (touch && navigator.canShare) {
        const file = new File([await picture()], "flow-print.png", { type: "image/png" });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text: `${text} ${link}` }); return; }
      }
      // X can't be handed a picture by link, so it goes to the clipboard first (or to Downloads where that isn't allowed).
      let copied = false;
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": picture() })]);
        copied = true;
      } catch { save(await picture()); }
      window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`, "_blank", "noopener,noreferrer");
      showToast(copied ? "Picture copied. Paste it into your post." : "Picture saved. Add it to your post.", "success");
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") showToast("Sharing didn't work here. Use Save picture instead.", "error");
    } finally { setBusy(false); }
  }

  function copyLink() {
    if (!data?.address) return;
    navigator.clipboard.writeText(`${SITE}/print/${data.address}`)
      .then(() => showToast("Link copied. It opens this wallet's print.", "success"))
      .catch(() => showToast("The link couldn't be copied.", "error"));
  }

  const again = () => { setDay(1); setRun((n) => n + 1); };
  const change = (s: Span) => { setPicked({ of: key, span: s }); setDay(1); };

  return (
    <section className="ffp">
      <style>{CSS}</style>
      <header className="ffp-top">
        <div>
          <h1>{mine ? "Your Flow Print" : "Flow Print"}</h1>
          <p>Every wallet moved through Arc's first 100 days its own way. This is what that looks like, drawn from real onchain transactions.</p>
        </div>
        <form onSubmit={submit} noValidate>
          <div className={typedBad ? "ffp-ask bad" : "ffp-ask"}>
            <input value={typed} onChange={(e) => { setTyped(e.target.value); setTypedBad(false); }} placeholder="Paste a wallet address" aria-label="Wallet address"
              aria-invalid={typedBad} spellCheck={false} autoComplete="off" autoCapitalize="off" maxLength={64} />
            <button type="submit">See print</button>
          </div>
          {typedBad
            ? <small role="alert">That isn't a wallet address. It starts with 0x and has 42 characters.</small>
            : wallet && !mine
              ? <button type="button" className="ffp-link" onClick={() => onOpen(null)}>Show mine</button>
              : !wallet && <button type="button" className="ffp-link" onClick={onConnect}>Or connect your wallet to see yours</button>}
        </form>
      </header>

      <div className="ffp-card">
        <div className="ffp-art">
          {story && story.moves.length > 0 && <PrintStage key={key} story={story} seed={seed} until={begun / DAYS} run={run} onDay={onDay} />}
          {!here && <div className="ffp-wait" role="status"><i /><span>Reading 100 days of Arc…</span></div>}
        </div>

        <div className="ffp-side">
          {twoSpans && data && (
            <div className="ffp-tabs" role="group" aria-label="Period">
              <button type="button" aria-pressed={span === "first"} onClick={() => change("first")}>First 100 days</button>
              <button type="button" aria-pressed={span === "last"} onClick={() => change("last")}>Last 100 days</button>
            </div>
          )}

          {error ? (
            <div className="ffp-say">
              <h2>This print couldn't be drawn</h2>
              <p>{error}</p>
              <div className="ffp-acts"><button type="button" className="ffp-main" onClick={() => { setLoad(null); setAttempt((n) => n + 1); }}><RotateCcw size={16} /> Try again</button></div>
            </div>
          ) : !story ? (
            <div className="ffp-say"><h2>{target ? shortAddress(target) : "Flow Print"}</h2><p>One moment.</p></div>
          ) : story.moves.length === 0 ? (
            <div className="ffp-say">
              <h2>{data && data.moves.length > 0 ? "Quiet in this period" : "Nothing on Arc yet"}</h2>
              <p>{data && data.moves.length > 0
                ? `This wallet was active on Arc at another time. Try the ${span === "first" ? "last" : "first"} 100 days.`
                : mine ? "Your print starts with your first transaction on Arc. Bringing some USDC over is enough." : "This wallet hasn't moved anything on Arc so far."}</p>
              {data?.moves.length === 0 && <div className="ffp-acts"><button type="button" className="ffp-main" onClick={onBring}>Bring USDC to Arc <ArrowRight size={16} /></button></div>}
            </div>
          ) : (
            <>
              <div>
                <h2>{data?.address ? shortAddress(data.address) : "An example wallet"}</h2>
                <p className="ffp-sub">{periodText(story)}{begun < DAYS ? ` · day ${begun} of ${DAYS}` : ""}</p>
              </div>
              {moments.length > 0 && (
                <ol className="ffp-moments" aria-label="Moments">
                  {moments.map((m) => (
                    <li key={m.t} className={reached.includes(m) ? (!done && reached[reached.length - 1] === m ? "on now" : "on") : ""}>
                      <span>Day {m.day}<small>{dateText(m.t)}</small></span>{m.text}
                    </li>
                  ))}
                </ol>
              )}
              <dl className="ffp-facts">
                <div><dt>Transactions</dt><dd>{story.moves.length}</dd></div>
                <div><dt>Active days</dt><dd>{story.activeDays}</dd></div>
                {story.sources.length > 0 && <div className="wide"><dt>Arrived from</dt><dd>{chainsText(story.sources)}</dd></div>}
              </dl>
              <div className="ffp-legend">
                {kindsIn(story).map((k) => <span key={k}><i style={{ background: COLOR(k) }} />{KIND_NAMES[k]}</span>)}
              </div>
              {data?.address ? (
                <>
                  <div className="ffp-acts">
                    <button type="button" className="ffp-main" onClick={onShare} disabled={busy}><Share2 size={16} /> Share</button>
                    <button type="button" onClick={onSave} disabled={busy}><Download size={16} /> Save picture</button>
                    <button type="button" onClick={copyLink} aria-label="Copy link to this print" title="Copy link"><Copy size={16} /></button>
                    <button type="button" onClick={again} aria-label="Draw it again" title="Draw it again"><RotateCcw size={16} /></button>
                  </div>
                  <label className="ffp-check"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} /> Put the address on the picture</label>
                </>
              ) : (
                <div className="ffp-acts">
                  <button type="button" className="ffp-main" onClick={onConnect}>See yours <ArrowRight size={16} /></button>
                  <button type="button" onClick={again} aria-label="Draw it again" title="Draw it again"><RotateCcw size={16} /></button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <p className="ffp-foot">
        Once around is 100 days, starting at the top. The ring swells on active days, and every ray is one transaction: the bigger it is, the longer the ray.
        The shape and colours of the quiet days come from the wallet's address.
        Everything comes from public data on Arc. No amounts are shown.{data?.partial ? " This wallet is very busy, so the print uses its first few thousand movements." : ""}
      </p>
    </section>
  );
}

const CSS = `
.ffp { color: #0F1B3D; }
.ffp button, .ffp input { font-family: inherit; }
.ffp button { cursor: pointer; }
.ffp button:disabled { cursor: default; opacity: .55; }
.ffp :focus-visible { outline: 2px solid #8FA6FF; outline-offset: 2px; }
.ffp-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px 40px; flex-wrap: wrap; margin-bottom: 20px; }
.ffp-top > div { flex: 1 1 420px; }
.ffp h1 { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; font-size: clamp(30px, 3.6vw, 44px); font-weight: 700; letter-spacing: -.035em; line-height: 1.08; }
.ffp-top p { margin-top: 8px; max-width: 58ch; font-size: 15px; line-height: 1.55; color: #5B668F; }
.ffp-top form { flex: 0 1 400px; min-width: 0; min-height: 76px; }
.ffp-ask { display: flex; gap: 6px; padding: 5px; border-radius: 16px; background: #fff; border: 1px solid #DCE3FB; box-shadow: 0 10px 24px -18px rgba(36,58,150,.6); }
.ffp-ask:focus-within { border-color: #8FA6FF; }
.ffp-ask.bad { border-color: #E5686C; }
.ffp-ask input { flex: 1; min-width: 0; height: 42px; padding: 0 12px; border: none; outline: none; box-shadow: none !important; background: transparent; font-size: 14.5px; color: #0F1B3D; }
.ffp-ask button { height: 42px; padding: 0 18px; border: none; border-radius: 12px; background: #3D5AF1; color: #fff; font-size: 14px; font-weight: 700; white-space: nowrap; }
.ffp-ask button:hover { background: #2C46D8; }
.ffp-top small { display: block; margin: 7px 8px 0; font-size: 12.5px; color: #B4232A; }
.ffp-link { margin: 7px 8px 0; padding: 0; border: none; background: none; color: #3D5AF1; font-size: 13px; font-weight: 600; }
.ffp-card { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(300px, 1fr); border-radius: 28px; overflow: hidden; color: #fff; background: radial-gradient(90% 120% at 32% 50%, #0E1748 0%, #080D2C 55%, #050817 100%); box-shadow: 0 30px 60px -34px rgba(13,22,74,.75); }
.ffp-art { position: relative; align-self: center; height: clamp(440px, 74vh, 720px); padding: 14px 0 14px 14px; }
.ffp-wait { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; font-size: 14px; color: #B9C5F7; }
.ffp-wait i { width: 150px; height: 150px; border-radius: 50%; border: 1.5px solid rgba(143,166,255,.18); border-top-color: #8FA6FF; animation: ffp-turn 1.1s linear infinite; }
@keyframes ffp-turn { to { transform: rotate(360deg); } }
.ffp-side { display: flex; flex-direction: column; justify-content: center; gap: 20px; padding: 32px 34px 32px 14px; min-width: 0; }
.ffp-side h2 { font-family: 'Bricolage Grotesque', 'Geist', system-ui, sans-serif; font-size: 30px; font-weight: 700; letter-spacing: -.02em; line-height: 1.15; }
.ffp-sub, .ffp-say p { margin-top: 6px; font-size: 14px; line-height: 1.55; color: #B9C5F7; }
.ffp-say .ffp-acts { margin-top: 20px; }
.ffp-tabs { align-self: flex-start; display: flex; gap: 3px; padding: 4px; border-radius: 999px; background: rgba(255,255,255,.09); }
.ffp-tabs button { padding: 8px 15px; border: none; border-radius: 999px; background: transparent; color: #C3CDF7; font-size: 13px; font-weight: 600; white-space: nowrap; }
.ffp-tabs button[aria-pressed=true] { background: #fff; color: #14205E; }
.ffp-moments { list-style: none; display: grid; gap: 11px; }
.ffp-moments li { display: grid; grid-template-columns: 62px 1fr; gap: 14px; align-items: start; font-size: 14.5px; line-height: 1.4; color: #EAEFFF; opacity: .2; transition: opacity .5s ease; }
.ffp-moments li.on { opacity: 1; }
.ffp-moments li.now { color: #fff; font-weight: 600; }
.ffp-moments span { font-weight: 600; color: #9DB4FF; font-variant-numeric: tabular-nums; }
.ffp-moments small { display: block; font-size: 11.5px; font-weight: 500; color: #8492CE; }
.ffp-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 20px; padding: 18px 0; border-block: 1px solid rgba(157,180,255,.16); }
.ffp-facts .wide { grid-column: 1 / -1; }
.ffp-facts dt { font-size: 12.5px; color: #94A3E0; }
.ffp-facts dd { margin-top: 2px; font-size: 24px; font-weight: 700; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
.ffp-facts .wide dd { font-size: 16px; font-weight: 600; letter-spacing: 0; }
.ffp-legend { display: flex; flex-wrap: wrap; gap: 7px 16px; font-size: 12.5px; color: #C3CDF7; }
.ffp-legend span { display: inline-flex; align-items: center; gap: 7px; }
.ffp-legend i { width: 9px; height: 9px; border-radius: 50%; }
.ffp-acts { display: flex; flex-wrap: wrap; gap: 8px; }
.ffp-acts button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 46px; padding: 0 16px; border-radius: 14px; border: 1px solid rgba(201,211,255,.3); background: transparent; color: #fff; font-size: 14.5px; font-weight: 600; white-space: nowrap; }
.ffp-acts button:hover:not(:disabled) { background: rgba(255,255,255,.08); }
.ffp-acts .ffp-main { border: none; padding: 0 22px; background: #fff; color: #14205E; font-weight: 700; }
.ffp-acts .ffp-main:hover:not(:disabled) { background: #E6EBFF; }
.ffp-check { display: inline-flex; align-items: center; gap: 9px; margin-top: -8px; font-size: 13px; color: #B9C5F7; cursor: pointer; }
.ffp-check input { width: 16px; height: 16px; accent-color: #5B78FF; }
.ffp-foot { margin-top: 16px; max-width: 86ch; font-size: 13px; line-height: 1.6; color: #5B668F; }
@media (max-width: 980px) {
  .ffp-card { grid-template-columns: 1fr; border-radius: 22px; }
  .ffp-art { height: auto; aspect-ratio: 1 / 1; padding: 6px; }
  .ffp-side { padding: 8px 22px 26px; }
  .ffp-top form { flex: 1 1 100%; }
  .ffp-acts .ffp-main { flex: 1 1 100%; }
  .ffp-acts button:not(.ffp-main):not([aria-label]) { flex: 1; }
}
@media (prefers-reduced-motion: reduce) { .ffp-wait i { animation-duration: 4s; } .ffp-moments li { transition: none; } }
`;
