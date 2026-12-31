// The screen font's "(c)" ligature (a copyright sign) must stay off, or the cause-of-death label "(c) Due to ..." is misread.
import fs from "node:fs";
import { describe, expect, it } from "vitest";

describe("typography", () => {
  it("turns font ligatures off for the whole app and loads the stylesheet in main.jsx", () => {
    const css = fs.readFileSync(new URL("./typography.css", import.meta.url), "utf8");
    expect(css).toMatch(/html,[\s\S]*font-variant-ligatures:\s*none/);
    expect(css).toMatch(/"liga" 0/);
    expect(fs.readFileSync(new URL("../main.jsx", import.meta.url), "utf8")).toContain('import "./app/typography.css"');
  });
});
