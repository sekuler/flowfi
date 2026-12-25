import { useEffect, useRef } from "react";

/** Keeps a chat at its end. A card grows when its price arrives: the button has to stay in view, unless the user scrolled up to read. */
export function useAtEnd(changes: unknown) {
  const list = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), atEnd = useRef(true);
  const toEnd = () => { const l = list.current; if (l) l.scrollTop = l.scrollHeight; };
  useEffect(() => { atEnd.current = true; toEnd(); }, [changes]);
  const there = changes !== false;
  useEffect(() => {
    if (!inner.current) return;
    const o = new ResizeObserver(() => { if (atEnd.current) toEnd(); });
    o.observe(inner.current);
    return () => o.disconnect();
  }, [there]);
  const onScroll = () => { const l = list.current; if (l) atEnd.current = l.scrollHeight - l.scrollTop - l.clientHeight < 40; };
  return { list, inner, onScroll };
}
