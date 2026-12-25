import { useState } from "react";
import { MORPHO_DISCLAIMER_URL, TERMS_URL } from "./morphoNotice";

const BLUE = "#3D5AF1", INK = "#16151C", LINE = "#DCE2F7";

/** Shown once per wallet, before its first action on Morpho (see morphoNotice.ts). */
export default function MorphoAck({ onCancel, onAccept }: { onCancel: () => void; onAccept: () => void }) {
  const [read, setRead] = useState(false);
  const link = { color: BLUE, fontWeight: 600 };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="morpho-ack-title" onClick={onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(22,21,28,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", flexDirection: "column", gap: 14, padding: "1.25rem", borderRadius: 20, background: "#FFFFFF", color: INK, maxWidth: 440, width: "100%", boxShadow: "0 24px 50px -30px rgba(36,58,150,0.45)" }}>
        <span id="morpho-ack-title" style={{ fontSize: 17, fontWeight: 700 }}>Before you use Morpho</span>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
          Accessing the Morpho Protocol through this app is governed by FlowFi's{" "}
          <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" style={link}>Terms of Use</a> and{" "}
          <a href={MORPHO_DISCLAIMER_URL} target="_blank" rel="noopener noreferrer" style={link}>Morpho's Disclaimer</a>.
          By using it, you acknowledge that you have read and understood these terms and the risks involved.
        </p>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} style={{ marginTop: 2, width: 16, height: 16, accentColor: BLUE }} />
          I have read and understood these terms and the risks involved.
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={onCancel} style={{ flex: 1, height: 44, borderRadius: 12, border: `1px solid ${LINE}`, background: "#FFFFFF", color: INK, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
          <button type="button" onClick={onAccept} disabled={!read}
            style={{ flex: 1, height: 44, borderRadius: 12, border: "none", background: read ? BLUE : "#EEEDF5", color: read ? "#FFFFFF" : "#8A8798", fontSize: 15, fontWeight: 600, cursor: read ? "pointer" : "not-allowed" }}>Accept and continue</button>
        </div>
      </div>
    </div>
  );
}
