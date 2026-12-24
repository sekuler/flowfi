import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

// A list over the map: all networks, the vaults, the tokens of a network. Choosing something only fills in the line under the map.

export interface PickItem { key: string; /** Drawn larger when the list is short. */ icon: (size: number) => ReactNode; name: string; sub?: string; right?: string; on?: boolean }
export interface PickSection { title?: string; items: PickItem[] }

export default function MapPicker({ title, sections, foot, onPick, onClose }: { title: string; sections: PickSection[]; foot?: ReactNode; onPick: (section: number, key: string) => void; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
    // On a phone the top of the map can be above the screen: bring the question into view.
    close.current?.parentElement?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);
  const few = sections.reduce((n, s) => n + s.items.length, 0) <= 4; // a short list gets large buttons in the middle
  const size = few && matchMedia("(min-width: 861px)").matches ? 52 : 30;
  return (
    <div className={`fm-pick${few ? " few" : ""}`} role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="fm-pick-head">
        <b>{title}</b>
        <button ref={close} type="button" aria-label="Close the list" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="fm-pick-body">
        {sections.map((s, i) => s.items.length > 0 && (
          <div key={s.title ?? i}>
            {s.title && <p>{s.title}</p>}
            <div className="fm-pick-grid">
              {s.items.map((x) => (
                <button key={x.key} type="button" data-pick={x.key} aria-pressed={!!x.on} onClick={() => onPick(i, x.key)}>
                  {x.icon(size)}
                  <span><b>{x.name}</b>{x.sub && <small>{x.sub}</small>}</span>
                  {x.right && <em>{x.right}</em>}
                </button>
              ))}
            </div>
          </div>
        ))}
        {foot}
      </div>
    </div>
  );
}
