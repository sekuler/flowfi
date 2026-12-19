// Builds the AI-readable copies of the docs at the end of every `vitepress build`:
//   /llms.txt          page index with links to the Markdown copy of each page
//   /<page>.md         Markdown copy of every page
//   /flowfi-docs.md    the whole documentation in one file, in sidebar order
//   /llms-full.txt     same content as flowfi-docs.md, as plain text
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

const SITE = "https://docs.flowfi.finance";

const stripFrontmatter = (md) => md.replace(/^---\n[\s\S]*?\n---\n/, "").trim();

const sourceFile = (link) => (link === "/" ? "index.md" : `${link.replace(/^\//, "")}.md`);

// Pages can pull in other files with <!--@include: ./file.md--> (the Changelog includes the generated
// release notes) and wrap them in ::: containers; the Markdown copies get the included text itself.
async function resolveIncludes(md, dir) {
  md = md.replace(/^:::\s*v-pre\s*\n(<!--@include:[^>]+-->)\s*\n:::\s*$/gm, "$1");
  const parts = await Promise.all(
    md.split(/(<!--@include:\s*[^>]+?\s*-->)/).map(async (part) => {
      const m = part.match(/^<!--@include:\s*([^>]+?)\s*-->$/);
      if (!m) return part;
      try {
        return stripFrontmatter(await readFile(join(dir, m[1]), "utf8"));
      } catch {
        return "";
      }
    }),
  );
  return parts.join("");
}

export async function writeAiBundle(srcDir, outDir, sidebar) {
  const index = [
    "# FlowFi Docs",
    "",
    "> FlowFi is a DeFi app live on Arc Mainnet: bridge USDC, EURC and cirBTC onto Arc with Circle, keep one balance across chains with Circle Gateway, swap at the best price on Arc, and use Earn & Borrow on Morpho and Aave V4. Every transaction is signed in the user's own wallet.",
    "",
    "## Complete documentation",
    `- Full documentation (Markdown): ${SITE}/flowfi-docs.md`,
    `- Full documentation (plain text): ${SITE}/llms-full.txt`,
    `- Agent API OpenAPI spec: https://agent.flowfi.finance/openapi.json`,
    "",
  ];
  const full = [
    "# FlowFi Docs",
    "",
    `Source: ${SITE}. Generated on every deploy from the same pages as the website.`,
    "",
  ];

  for (const group of sidebar) {
    index.push(`## ${group.text}`);
    for (const item of group.items) {
      if (item.link === "/") continue; // home page is a visual landing page
      const file = sourceFile(item.link);
      const body = await resolveIncludes(stripFrontmatter(await readFile(join(srcDir, file), "utf8")), dirname(join(srcDir, file)));
      const out = join(outDir, file);
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, body + "\n");
      index.push(`- ${item.text}: ${SITE}/${file}`);
      full.push("---", "", `<!-- ${SITE}${item.link} -->`, "", body, "");
    }
    index.push("");
  }

  await writeFile(join(outDir, "llms.txt"), index.join("\n"));
  await writeFile(join(outDir, "flowfi-docs.md"), full.join("\n"));
  await writeFile(join(outDir, "llms-full.txt"), full.join("\n"));
}
