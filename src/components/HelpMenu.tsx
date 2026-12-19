import { useEffect, useRef, useState } from "react";
import { HelpCircle, BookOpen, Rocket, Code2, MessageCircleQuestion, Mail, ArrowUpRight, Compass } from "lucide-react";
import { docsLink, PAGE_DOCS, DOCS_URL } from "../docsLinks";

// "?" button in the app header: opens the FlowFi help center (docs.flowfi.finance),
// with the guide for the page the user is on at the top.
export default function HelpMenu({ tab }: { tab: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const page = PAGE_DOCS[tab];
  const items = [
    ...(page && tab !== "home" ? [{ icon: Compass, title: page.label, sub: "Guide for this page", href: docsLink(page.path), featured: true }] : []),
    { icon: BookOpen, title: "Documentation", sub: "Every feature, step by step", href: docsLink("/") },
    { icon: Rocket, title: "Quick start", sub: "Get USDC onto Arc in two minutes", href: docsLink("/guide/quick-start") },
    { icon: Code2, title: "Agent API", sub: "For developers and AI agents", href: docsLink("/developers/agent-api") },
    { icon: MessageCircleQuestion, title: "FAQ", sub: "Fees, custody, chains and more", href: docsLink("/help/faq") },
  ];

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button onClick={() => setOpen((o) => !o)} title="Help center" aria-label="Help center" aria-expanded={open}
        style={{ background: open ? "rgba(61,90,241,0.16)" : "rgba(61,90,241,0.08)", border: "none", borderRadius: 10, width: 36, height: 36, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "#3D5AF1", transition: "background 0.15s" }}>
        <HelpCircle size={17} />
      </button>

      {open && (
        <div role="menu" className="ff-help-pop"
          style={{ position: "absolute", top: "calc(100% + 10px)", right: 0, width: 320, background: "#ffffff", border: "1px solid #E3E8FD", borderRadius: 18, boxShadow: "0 24px 50px -12px rgba(30,50,150,0.28)", zIndex: 60, overflow: "hidden" }}>
          <style>{`
            .ff-help-pop { animation: ff-help-in 0.16s ease-out; }
            @keyframes ff-help-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
            .ff-help-item { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; text-decoration: none; transition: background 0.15s; }
            .ff-help-item:hover { background: #F4F6FF; }
            .ff-help-item:hover .ff-help-arrow { opacity: 1; transform: translate(1px, -1px); }
            .ff-help-arrow { opacity: 0; transition: opacity 0.15s, transform 0.15s; color: #3D5AF1; flex-shrink: 0; }
          `}</style>
          <div style={{ padding: "14px 16px 10px", background: "radial-gradient(120% 140% at 100% 0%, rgba(91,120,255,0.14), transparent 60%)" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#0B1437", letterSpacing: "-0.01em" }}>Help center</div>
            <div style={{ fontSize: 12.5, color: "#6B7280", marginTop: 2 }}>Guides and answers in FlowFi Docs</div>
          </div>
          <div style={{ padding: "4px 6px 6px" }}>
            {items.map(({ icon: Icon, title, sub, href, featured }) => (
              <a key={title} href={href} target="_blank" rel="noopener noreferrer" role="menuitem" className="ff-help-item"
                style={featured ? { background: "linear-gradient(90deg, rgba(61,90,241,0.1), rgba(61,90,241,0.03))", marginBottom: 4 } : undefined}>
                <span style={{ width: 34, height: 34, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, background: featured ? "#3D5AF1" : "#F1F4FE", color: featured ? "#ffffff" : "#3D5AF1" }}>
                  <Icon size={16} strokeWidth={1.9} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13.5, fontWeight: 600, color: "#0B1437" }}>{title}</span>
                  <span style={{ display: "block", fontSize: 12, color: "#6B7280", marginTop: 1 }}>{sub}</span>
                </span>
                <ArrowUpRight size={15} className="ff-help-arrow" />
              </a>
            ))}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px", borderTop: "1px solid #EEF1FD", fontSize: 12 }}>
            <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" style={{ color: "#3D5AF1", fontWeight: 600, textDecoration: "none" }}>docs.flowfi.finance</a>
            <a href="mailto:contact@flowfi.finance" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#6B7280", textDecoration: "none", fontWeight: 500 }}>
              <Mail size={13} /> Contact
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
