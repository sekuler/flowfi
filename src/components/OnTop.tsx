import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Puts a picker over the whole app. Inside a page it would stay under the bar at the top, which on a phone hid its title
 *  and its close button. */
export default function OnTop({ children }: { children: ReactNode }) {
  return createPortal(<div style={{ position: "relative", zIndex: 1100 }}>{children}</div>, document.body);
}
