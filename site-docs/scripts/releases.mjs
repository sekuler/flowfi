// Writes developers/_releases.md from FlowFi's GitHub Releases. It runs every time the docs build
// (called from .vitepress/config.mts), and developers/changelog.md includes the file, so publishing a
// release on GitHub is all it takes to update the changelog page. A GitHub Action
// (.github/workflows/docs-on-release.yml) rebuilds the docs on Vercel when a release is published.
//
// The file is generated, never edited by hand, and is not committed (see .gitignore).
// If GitHub can't be reached, the page links to the releases on GitHub instead and the build carries on.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const REPO = "sekuler/flowfi";
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

// Release notes use ## and ### headings; on the changelog page each release is already a ### heading,
// so their headings move down two levels.
// Lines inside ``` code blocks are left alone.
function shiftHeadings(md) {
  let inCode = false;
  return md
    .split("\n")
    .map((l) => {
      if (/^\s*```/.test(l)) inCode = !inCode;
      if (inCode) return l;
      return l.replace(/^(#{1,6})(\s)/, (_, h, sp) => `${"#".repeat(Math.min(h.length + 2, 6))}${sp}`);
    })
    .join("\n");
}

// "Full changelog: ..." points back at the changelog, which is the page the notes are shown on.
const dropSelfLinks = (md) => md.split("\n").filter((l) => !/^\s*Full changelog:/i.test(l)).join("\n");

const date = (iso) =>
  new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "Europe/Istanbul" });

async function fetchReleases() {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "flowfi-docs" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.json();
}

function render(releases) {
  // Mainnet releases only: drafts, pre-releases and the testnet tag stay on GitHub.
  const shown = releases.filter((r) => !r.draft && !r.prerelease && !/testnet/i.test(r.tag_name));
  if (!shown.length) return `Release notes are on [GitHub](${RELEASES_PAGE}).\n`;
  const blocks = shown.map((r) => {
    const title = (r.name || r.tag_name).trim();
    const body = shiftHeadings(dropSelfLinks((r.body || "").replace(/\r\n/g, "\n"))).trim();
    return [`### ${title}`, "", `*${date(r.published_at)}* · [View on GitHub](${r.html_url})`, "", body].join("\n");
  });
  return blocks.join("\n\n") + "\n";
}

export async function writeReleases(srcDir) {
  let md;
  try {
    md = render(await fetchReleases());
  } catch (e) {
    console.warn(`[releases] could not load GitHub releases (${e.message}); linking to GitHub instead`);
    md = `Release notes are on [GitHub](${RELEASES_PAGE}).\n`;
  }
  await writeFile(join(srcDir, "developers", "_releases.md"), md);
}
