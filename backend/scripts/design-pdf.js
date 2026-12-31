// Builds one PDF of the design pack: docs/design/README.md, the HLD, every LLD file and every ER page, with each Mermaid
// diagram drawn as vector graphics. Each ER diagram gets its own page, sized to the diagram so it prints at full size (zoom
// to 100% to read it); everything else is A4 portrait.
//   npm run docs:design:pdf -w backend      ->  docs/design/HIS-design-pack.pdf
// Run `npm run docs:er -w backend` first when the schema changed. Uses the Chromium that Playwright installs for the e2e
// workspace, and loads marked and Mermaid from jsDelivr at pinned versions, so it needs the internet. Not part of `npm run check`.
//
// Order: the pack README, the HLD, the LLD files in the order the README lists them, the ER README, then the ER pages in the
// order the ER README lists them; any file in lld/ or er/ that no index links to is added at the end of its part.
// Links between the pack's files become links inside the PDF; links to code or to documents outside the pack become plain text.
/* global window, document -- the page.evaluate callbacks run in the browser */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MARKED_URL = "https://cdn.jsdelivr.net/npm/marked@15.0.6/marked.min.js";
const MERMAID_URL = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const designDir = path.join(repo, "docs", "design");
const outFile = path.join(designDir, "HIS-design-pack.pdf");

const read = (rel) => readFileSync(path.join(designDir, rel), "utf8");
const mdLinks = (text) => [...text.matchAll(/\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g)].map((m) => m[1]);

/** The pack's files in reading order, as paths relative to docs/design. */
function packFiles() {
  const unique = (list) => [...new Set(list)];
  const lldAll = readdirSync(path.join(designDir, "lld")).filter((f) => f.endsWith(".md")).sort().map((f) => `lld/${f}`);
  const lld = unique(mdLinks(read("README.md")).filter((l) => lldAll.includes(l)));
  const erAll = readdirSync(path.join(designDir, "er")).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
  const er = unique(mdLinks(read("er/README.md")).filter((l) => erAll.includes(l)));
  return [
    { rel: "README.md", part: "Overview" },
    { rel: "hld.md", part: "High-level design" },
    ...[...lld, ...lldAll.filter((f) => !lld.includes(f))].map((rel) => ({ rel, part: "Low-level design" })),
    { rel: "er/README.md", part: "Entity-relationship diagrams" },
    ...[...er, ...erAll.filter((f) => !er.includes(f))].map((f) => ({ rel: `er/${f}`, part: "Entity-relationship diagrams" })),
  ];
}

function gitInfo() {
  try {
    const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "docs/design"], { cwd: repo, encoding: "utf8" }).trim() !== "";
    return { commit, dirty };
  } catch {
    return { commit: null, dirty: false };
  }
}

const CSS = `
@page { size: A4; margin: 18mm 16mm 16mm 16mm; }
html { font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.45; color: #1a1a1a; }
body { margin: 0; }
h1 { font-size: 20pt; margin: 0 0 8pt; color: #0b3d2e; }
h2 { font-size: 14pt; margin: 16pt 0 6pt; color: #0b3d2e; break-after: avoid; }
h3 { font-size: 11.5pt; margin: 12pt 0 4pt; break-after: avoid; }
h4, h5, h6 { font-size: 10.5pt; margin: 10pt 0 4pt; break-after: avoid; }
p, li { orphans: 3; widows: 3; }
a { color: #0a6b4b; text-decoration: none; }
code { font-family: Consolas, "Courier New", monospace; font-size: 0.9em; background: #f2f4f3; padding: 0 2px; border-radius: 2px; }
pre { background: #f2f4f3; padding: 6pt 8pt; font-size: 8.5pt; white-space: pre-wrap; word-break: break-word; border-radius: 3px; }
pre code { background: none; padding: 0; }
blockquote { margin: 6pt 0; padding: 2pt 10pt; border-left: 3px solid #9cc9b6; color: #444; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 8.5pt; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 0.5pt solid #b8c4bf; padding: 3pt 4pt; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: #e6efeb; }
section.doc { break-before: page; }
.part-title { break-before: page; display: flex; flex-direction: column; justify-content: center; height: 230mm; }
.part-title h1 { font-size: 30pt; }
.part-title p { color: #555; font-size: 11pt; }
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; }
.cover h1 { font-size: 34pt; margin-bottom: 4pt; }
.cover .sub { font-size: 14pt; color: #333; margin-bottom: 30pt; }
.cover .meta { color: #555; font-size: 10pt; }
.toc { break-before: page; }
.toc .part { font-weight: 600; margin: 10pt 0 2pt; color: #0b3d2e; }
.toc ul { list-style: none; padding-left: 10pt; margin: 0; }
.toc li { margin: 1pt 0; }
.mmd { margin: 8pt 0 12pt; break-inside: avoid; text-align: center; }
.mmd svg { max-width: 100% !important; height: auto; max-height: 225mm; }
.mmd.er { break-before: page; break-after: page; margin: 0; text-align: left; }
.mmd.er .caption { font-size: 14pt; font-weight: 600; color: #0b3d2e; margin-bottom: 6pt; }
.mmd.er svg { max-width: none !important; max-height: none; }
.mmd.failed pre { text-align: left; border: 1pt solid #c0392b; }
.empty-diagram { color: #666; font-style: italic; }
`;

async function main() {
  const files = packFiles();
  const docs = files.map(({ rel, part }) => ({ rel, part, text: read(rel) }));
  const { commit, dirty } = gitInfo();
  const built = new Date().toISOString().slice(0, 10);

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>HIS design pack</title><style>${CSS}</style></head><body><main id="root"></main></body></html>`);
    await page.addScriptTag({ url: MARKED_URL });
    await page.addScriptTag({ url: MERMAID_URL });

    const result = await page.evaluate(
      async ({ docs, commit, dirty, built }) => {
        const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        const docId = (rel) => "doc-" + rel.replace(/\.md$/, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
        const slug = (text) =>
          text
            .toLowerCase()
            .replace(/<[^>]+>/g, "")
            .replace(/[^\p{L}\p{N}\s-]/gu, "")
            .trim()
            .replace(/\s/g, "-");
        const titleOf = (text, rel) => (text.match(/^#\s+(.+)$/m)?.[1] ?? rel).replace(/[`*_]/g, "");
        const normalize = (p) => {
          const out = [];
          for (const seg of p.split("/")) {
            if (seg === "..") out.pop();
            else if (seg !== "." && seg !== "") out.push(seg);
          }
          return out.join("/");
        };
        const dirOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/") + 1) : "");

        const root = document.getElementById("root");
        const known = new Set(docs.map((d) => d.rel));
        let currentId = "";
        let seen = new Map();
        let lastHeading = "";
        const renderer = {
          heading({ tokens, depth, text }) {
            const base = slug(text) || "section";
            const n = seen.get(base) ?? 0;
            seen.set(base, n + 1);
            lastHeading = text.replace(/[`*_]/g, "");
            return `<h${depth} id="${currentId}--${n ? `${base}-${n}` : base}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
          },
          code({ text, lang }) {
            if (lang !== "mermaid") return `<pre><code>${esc(text)}</code></pre>\n`;
            const er = /^\s*erDiagram\b/.test(text);
            return `<div class="mmd${er ? " er" : ""}" data-caption="${esc(lastHeading)}"><pre class="mmd-src">${esc(text)}</pre></div>\n`;
          },
        };
        window.marked.use({ gfm: true, renderer });

        // Cover and contents
        const parts = [...new Set(docs.map((d) => d.part))];
        let html = `<section class="cover"><h1>HIS hospital ERP</h1><div class="sub">Design pack: high-level design, low-level design and entity-relationship diagrams</div>
          <div class="meta">Built ${esc(built)}${commit ? ` from commit ${esc(commit)}${dirty ? " (with uncommitted changes to docs/design)" : ""}` : ""}.<br>
          Source: docs/design/ in the repository. Rebuild with <code>npm run docs:design:pdf -w backend</code>.</div></section>`;
        html += `<section class="toc"><h1>Contents</h1>`;
        for (const part of parts) {
          html += `<div class="part">${esc(part)}</div><ul>`;
          for (const d of docs.filter((x) => x.part === part)) html += `<li><a href="#${docId(d.rel)}">${esc(titleOf(d.text, d.rel))}</a></li>`;
          html += `</ul>`;
        }
        html += `</section>`;

        let previousPart = null;
        for (const d of docs) {
          if (d.part !== previousPart && d.part !== "Overview") {
            html += `<section class="part-title"><h1>${esc(d.part)}</h1><p>${docs.filter((x) => x.part === d.part).length} documents</p></section>`;
          }
          previousPart = d.part;
          currentId = docId(d.rel);
          seen = new Map();
          lastHeading = titleOf(d.text, d.rel);
          html += `<section class="doc" id="${currentId}" data-rel="${esc(d.rel)}">${window.marked.parse(d.text)}</section>`;
        }
        root.innerHTML = html;

        // Links: inside the pack -> inside the PDF; elsewhere -> plain text
        for (const a of root.querySelectorAll("section.doc a[href]")) {
          const href = a.getAttribute("href");
          if (/^(https?:|mailto:)/i.test(href)) continue;
          const rel = a.closest("section.doc").dataset.rel;
          const [file, anchor] = href.split("#");
          const target = file ? normalize(dirOf(rel) + file) : rel;
          if (known.has(target)) {
            const id = docId(target);
            const withAnchor = anchor ? `${id}--${anchor}` : null;
            a.setAttribute("href", `#${withAnchor && document.getElementById(withAnchor) ? withAnchor : id}`);
          } else {
            const span = document.createElement("span");
            span.innerHTML = a.innerHTML;
            a.replaceWith(span);
          }
        }

        // Diagrams
        window.mermaid.initialize({
          startOnLoad: false,
          theme: "default",
          securityLevel: "strict",
          maxTextSize: 200000,
          maxEdges: 2000,
          er: { useMaxWidth: false },
          flowchart: { useMaxWidth: true },
          sequence: { useMaxWidth: true },
          state: { useMaxWidth: true },
        });
        const failed = [];
        const pageRules = [];
        let n = 0;
        const blocks = [...root.querySelectorAll(".mmd")];
        for (const box of blocks) {
          const code = box.querySelector(".mmd-src").textContent;
          const where = box.closest("section.doc")?.dataset.rel ?? "?";
          if (/^\s*erDiagram\s*$/.test(code)) {
            box.className = "empty-diagram";
            box.textContent = "This schema file has no tables, so there is no diagram.";
            continue;
          }
          try {
            const { svg } = await window.mermaid.render(`m${n++}`, code);
            const er = box.classList.contains("er");
            box.innerHTML = (er ? `<div class="caption">${esc(where)}: ${esc(box.dataset.caption)}</div>` : "") + svg;
            if (er) {
              // A page of its own, as big as the diagram at 96 px to the inch (at least A4 landscape), so 100% zoom is full size.
              const r = box.querySelector("svg").getBoundingClientRect();
              const mm = (px) => Math.ceil((px * 25.4) / 96);
              const name = `er${n}`;
              pageRules.push(`@page ${name} { size: ${Math.max(297, mm(r.width) + 24)}mm ${Math.max(210, mm(r.height) + 40)}mm; margin: 10mm 12mm 14mm 12mm; }`);
              box.style.page = name;
            }
          } catch (e) {
            document.querySelectorAll(`[id^="dm${n - 1}"]`).forEach((x) => x.remove());
            box.classList.add("failed");
            failed.push(`${where}: ${String(e?.message ?? e).slice(0, 200)}`);
          }
        }
        const style = document.createElement("style");
        style.textContent = pageRules.join("\n");
        document.head.appendChild(style);
        await document.fonts.ready;
        return { diagrams: blocks.length, failed, documents: docs.length };
      },
      { docs, commit, dirty, built },
    );

    await page.pdf({
      path: outFile,
      preferCSSPageSize: true,
      printBackground: true,
      outline: true,
      tagged: true,
      displayHeaderFooter: true,
      headerTemplate: "<div></div>",
      footerTemplate: '<div style="font-size:7px;width:100%;text-align:center;color:#777;font-family:Arial,sans-serif">HIS design pack · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
    console.log(`${result.documents} documents, ${result.diagrams} diagrams (${result.failed.length} failed) -> ${path.relative(repo, outFile)}`);
    for (const f of result.failed) console.error(`failed ${f}`);
    if (result.failed.length) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

await main();
