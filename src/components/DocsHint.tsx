import { BookOpen, ArrowUpRight } from "lucide-react";
import { docsLink, PAGE_DOCS } from "../docsLinks";

// Small "How X works" link to the matching FlowFi Docs guide, shown at the top of a page.
export default function DocsHint({ tab }: { tab: string }) {
  const page = PAGE_DOCS[tab];
  if (!page || tab === "home") return null;
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
      <style>{`
        .ff-docs-hint { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px 6px 8px; border-radius: 999px; background: rgba(255,255,255,0.8); border: 1px solid #E3E8FD; color: #3C456E; font-size: 12.5px; font-weight: 600; text-decoration: none; transition: border-color 0.15s, color 0.15s, box-shadow 0.15s; }
        .ff-docs-hint:hover { border-color: rgba(61,90,241,0.45); color: #3D5AF1; box-shadow: 0 6px 16px -8px rgba(61,90,241,0.45); }
        .ff-docs-hint i { width: 22px; height: 22px; border-radius: 999px; background: rgba(61,90,241,0.1); color: #3D5AF1; display: inline-flex; align-items: center; justify-content: center; }
      `}</style>
      <a className="ff-docs-hint" href={docsLink(page.path)} target="_blank" rel="noopener noreferrer">
        <i><BookOpen size={12} strokeWidth={2} /></i>
        {page.label}
        <ArrowUpRight size={13} />
      </a>
    </div>
  );
}
