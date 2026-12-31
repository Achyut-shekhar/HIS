// Money on the billing, approvals and OPD screens is integer paise, converted only
// by shared/src/money.js (rupeesToPaise, formatPaise): no screen parses a
// float or divides by 100. This reads the sources so a shortcut fails here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIRS = ["features/billing", "features/platform/approvals", "features/opd", "features/pharmacy"];
const FILES = ["shared/Money.jsx", "shared/rupees.js", "shared/amount-words.js"];
const FORBIDDEN = [
  [/\bparseFloat\b/, "parseFloat"],
  [/\bparseInt\b/, "parseInt"],
  [/\.toFixed\(/, "toFixed"],
  [/\bNumber\(\s*(?:value|text|typed|amount|amountText)/, "Number() of typed text"],
  [/[/*]\s*100\b(?!_)/, "multiplying or dividing by 100"],
  [/\bMath\.round\(/, "Math.round"],
];

function sources() {
  const out = [...FILES];
  for (const dir of DIRS) {
    for (const entry of fs.readdirSync(path.join(src, dir), { recursive: true })) {
      const rel = path.join(dir, String(entry)).replace(/\\/g, "/");
      if (/\.(js|jsx)$/.test(rel) && !/\.test\.(js|jsx)$/.test(rel) && !rel.endsWith("test-fixtures.js")) out.push(rel);
    }
  }
  return out;
}

describe("money rules", () => {
  it("finds the sources it guards", () => {
    const files = sources();
    expect(files).toContain("features/billing/changes/change-lines.js");
    expect(files).toContain("features/billing/approvals/TariffChangeReview.jsx");
    expect(files).toContain("features/billing/cashier/CollectDialog.jsx");
    expect(files).toContain("features/billing/cashier/cashier-money.js");
    expect(files).toContain("features/opd/visits/VisitPage.jsx");
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(sources())("%s converts money only through shared/src/money.js", (file) => {
    const text = fs.readFileSync(path.join(src, file), "utf8");
    for (const [pattern, what] of FORBIDDEN) expect(pattern.test(text), `${file}: ${what}`).toBe(false);
  });

  it("the patterns catch the shortcuts they name", () => {
    const hit = (code) => FORBIDDEN.some(([p]) => p.test(code));
    expect(hit("const paise = Math.round(parseFloat(text) * 100);")).toBe(true);
    expect(hit("const rupees = paise / 100;")).toBe(true);
    expect(hit("amount.toFixed(2)")).toBe(true);
    expect(hit("const n = Number(amountText)")).toBe(true);
    expect(hit("const tenths = (magnitude * 2000n + old) / (2n * old);")).toBe(false);
    expect(hit("MAX_FORM_LINES = 100")).toBe(false);
  });
});
