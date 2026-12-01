import { BadgeCheck, ArrowUpRight, Check } from "lucide-react";

// Circle Alliance membership strip. The certificate banner and the Alliance badges are Circle's own
// official artwork from the Alliance portal, shown as-is without recoloring.
const CERT = "/logos/circle-alliance-certified.jpg";
const BADGE_LIGHT = "/logos/circle-alliance-light.svg";
// Dark badge (/logos/circle-alliance-dark.svg) is kept for the upcoming dark mode.
const INK = "#0F1B3D";
const MUTED = "#5B6478";
const BLUE = "#3D5AF1";
const FONT = "'Geist', 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";

const shell = {
  position: "relative" as const, overflow: "hidden" as const, fontFamily: FONT,
  background: "rgba(255,255,255,0.72)",
  backdropFilter: "blur(18px) saturate(160%)", WebkitBackdropFilter: "blur(18px) saturate(160%)",
  border: "1px solid rgba(255,255,255,0.95)",
  boxShadow: "0 18px 40px -26px rgba(36,58,150,0.35), inset 0 1px 0 rgba(255,255,255,0.9)",
};

function CertLink({ big }: { big?: boolean }) {
  return (
    <a href={CERT} target="_blank" rel="noopener noreferrer"
      style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, textDecoration: "none", color: BLUE, fontWeight: 700,
        fontSize: big ? 16 : 14, padding: big ? 0 : "9px 16px", borderRadius: 999,
        border: big ? "none" : "1px solid rgba(61,90,241,0.25)", background: big ? "transparent" : "rgba(255,255,255,0.85)" }}>
      View certificate <ArrowUpRight size={big ? 18 : 16} />
    </a>
  );
}

export default function CircleAllianceCard({ variant = "home", isMobile }: { variant?: "home" | "landing"; isMobile?: boolean }) {
  const stack = !!isMobile;

  if (variant === "landing") {
    return (
      <section
        aria-label="Circle Alliance Program certified member"
        style={{
          ...shell,
          display: "flex", flexDirection: stack ? "column" : "row", alignItems: stack ? "stretch" : "center",
          gap: stack ? 18 : 40,
          padding: stack ? "1.25rem" : "28px 28px 28px 44px",
          borderRadius: 28,
        }}
      >
        <div style={{ minWidth: 0, flex: 1, position: "relative" }}>
          <div style={{ fontSize: 15, color: MUTED, fontWeight: 500 }}>Circle Alliance Program</div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: stack ? 26 : 32, fontWeight: 800, color: INK, letterSpacing: "-0.02em", margin: "4px 0 8px" }}>
            Certified Member <BadgeCheck size={stack ? 22 : 26} color="#fff" fill={BLUE} />
          </div>
          <div style={{ fontSize: 16, color: MUTED, lineHeight: 1.5, maxWidth: 440 }}>FlowFi is a certified member of the Circle Alliance Program.</div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 18, marginTop: 20 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 13px", borderRadius: 999, background: "rgba(34,197,94,0.1)", border: "1px solid rgba(34,197,94,0.28)", color: "#15803D", fontSize: 13.5, fontWeight: 700 }}>
              <Check size={15} strokeWidth={2.6} /> Verified
            </span>
            <CertLink big />
          </div>
        </div>

        <a href={CERT} target="_blank" rel="noopener noreferrer" style={{ position: "relative", flexShrink: 0, display: "block", width: stack ? "100%" : 520, maxWidth: "100%" }}>
          <img src={CERT} alt="Certified Member of the Circle Alliance Program"
            style={{ width: "100%", height: "auto", display: "block", borderRadius: 20, boxShadow: "0 14px 34px -18px rgba(36,58,150,0.45)" }} />
        </a>
      </section>
    );
  }

  return (
    <section
      aria-label="Circle Alliance Program certified member"
      style={{
        ...shell,
        display: "flex", flexDirection: stack ? "column" : "row", alignItems: stack ? "flex-start" : "center",
        gap: stack ? 12 : 24,
        padding: stack ? "1rem 1.1rem" : "14px 24px",
        borderRadius: 22,
      }}
    >
      <img src={BADGE_LIGHT} alt="Circle Alliance Program" style={{ height: stack ? 44 : 52, width: "auto", flexShrink: 0, position: "relative" }} />
      <div style={{ minWidth: 0, flex: 1, position: "relative", fontSize: 14, color: MUTED }}>
        <span style={{ color: INK, fontWeight: 700 }}>Certified Member</span> · FlowFi is part of Circle's Alliance Program.
      </div>
      <CertLink />
    </section>
  );
}
