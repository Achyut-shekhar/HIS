// Renders every Mermaid ER diagram of docs/design/er/*.md to a PNG in docs/design/er/png/.
// Run after `npm run docs:er -w backend`, so the images match the Markdown:
//   npm run docs:er:png -w backend
// Uses the Chromium that Playwright installs for the e2e workspace, and loads Mermaid from
// jsDelivr at a pinned version, so it needs the internet. Not part of `npm run check`.
//
// File names: <schema file>.png, <schema file>-<n>.png when a page has several blocks, and
// overview.png for the README's core-entities map. A page with an empty diagram (base) is skipped.
// Images are drawn at 2x; a diagram over about 60 megapixels is scaled down to stay openable.
/* global window, document -- the page.evaluate callbacks run in the browser */
import { readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MERMAID_URL = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js";
const MAX_PIXELS = 60e6;

const here = path.dirname(fileURLToPath(import.meta.url));
const erDir = path.resolve(here, "..", "..", "docs", "design", "er");
const outDir = path.join(erDir, "png");

function diagramsOf(file) {
  const lines = readFileSync(path.join(erDir, file), "utf8").split(/\r?\n/);
  const blocks = [];
  for (let k = 0; k < lines.length; k++) {
    if (lines[k].trim() !== "```mermaid") continue;
    const body = [];
    for (k++; k < lines.length && lines[k].trim() !== "```"; k++) body.push(lines[k]);
    blocks.push(body.join("\n"));
  }
  const base = file === "README.md" ? "overview" : file.replace(/\.md$/, "");
  return blocks
    .map((code, i) => ({ name: blocks.length > 1 ? `${base}-${i + 1}` : base, code }))
    .filter((b) => b.code.split("\n").some((l) => l.trim() && l.trim() !== "erDiagram"));
}

async function main() {
  const items = readdirSync(erDir).filter((f) => f.endsWith(".md")).sort().flatMap(diagramsOf);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const failed = [];
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1600, height: 1000 } });
    await page.setContent(
      '<!DOCTYPE html><html><head><style>body{margin:0;background:#fff}#c{display:inline-block;padding:24px;background:#fff}</style></head><body><div id="c"></div></body></html>',
    );
    await page.addScriptTag({ url: MERMAID_URL });
    await page.evaluate(() =>
      window.mermaid.initialize({ startOnLoad: false, theme: "default", maxTextSize: 200000, maxEdges: 2000, er: { useMaxWidth: false }, securityLevel: "strict" }),
    );
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    for (const [n, it] of items.entries()) {
      const r = await page.evaluate(
        async ({ code, id }) => {
          const c = document.getElementById("c");
          c.innerHTML = "";
          c.style.zoom = "1";
          try {
            const { svg } = await window.mermaid.render(id, code);
            c.innerHTML = svg;
            const box = c.querySelector("svg").getBoundingClientRect();
            return { w: Math.ceil(box.width), h: Math.ceil(box.height) };
          } catch (e) {
            return { error: String(e?.message ?? e).slice(0, 300) };
          }
        },
        { code: it.code, id: `m${n}` },
      );
      if (r.error) {
        failed.push(`${it.name}: ${r.error}`);
        continue;
      }
      const scale = Math.min(2, Math.sqrt(MAX_PIXELS / Math.max(1, r.w * r.h)));
      if (scale < 2) await page.evaluate((z) => (document.getElementById("c").style.zoom = String(z)), scale / 2);
      await page.locator("#c").screenshot({ path: path.join(outDir, `${it.name}.png`) });
    }
  } finally {
    await browser.close();
  }
  console.log(`${items.length} diagrams, ${items.length - failed.length} written to docs/design/er/png/, ${failed.length} failed`);
  for (const f of failed) console.error(`failed ${f}`);
  if (failed.length) process.exitCode = 1;
}

await main();
