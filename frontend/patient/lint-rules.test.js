// The patient page's isolation rules in eslint.config.js, run through ESLint's API against the real config (slice 35, E7): each refuses what it should and lets
// the page's own needs through, so a rule that silently matches nothing fails here.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let eslint;
beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

async function messages(filePath, code, ruleId) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, filePath) });
  const fatal = result.messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(`parse error: ${fatal[0].message}`);
  return result.messages.filter((m) => m.ruleId === ruleId).map((m) => m.message);
}

const PAGE = "frontend/patient/App.jsx";

describe("the patient page imports nothing from frontend/src", () => {
  it.each(["../src/shared/api.js", "../src/features/quality/index.js", "../../frontend/src/app/App.jsx", "@his/frontend/src/x.js"])("refuses %s", async (source) => {
    const found = await messages(PAGE, `import x from "${source}";\nexport default x;\n`, "no-restricted-imports");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found[0]).toContain("frontend/src");
  });

  it("allows its own files, React and @his/shared", async () => {
    const code = `import { useState } from "react";\nimport { TEXT } from "./words.js";\nimport { isFeedbackToken } from "@his/shared/feedback-rules";\nexport default [useState, TEXT, isFeedbackToken];\n`;
    expect(await messages(PAGE, code, "no-restricted-imports")).toEqual([]);
  });
});

describe("frontend/src never imports the patient page", () => {
  it.each(["../../../patient/App.jsx", "../../patient/main.jsx", "@his/patient/App.jsx"])("refuses %s", async (source) => {
    const found = await messages("frontend/src/app/AppLayout.jsx", `import x from "${source}";\nexport default x;\n`, "no-restricted-imports");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("patient page");
  });

  it("still allows ./patient/ inside patients", async () => {
    const code = `export { PatientLoadState } from "./patient/PatientLoadState.jsx";\n`;
    expect(await messages("frontend/src/features/patients/index.js", code, "no-restricted-imports")).toEqual([]);
  });
});

describe("no storage, no cookie, no history entry", () => {
  it.each(["window.localStorage.setItem('a', 'b')", "window.sessionStorage.getItem('a')", "globalThis.localStorage.clear()", "history.pushState(null, '', '/x')"])("refuses %s", async (stmt) => {
    expect(await messages(PAGE, `export const f = () => ${stmt};\n`, "no-restricted-properties")).toHaveLength(1);
  });

  it.each(["localStorage.setItem('a', 'b')", "sessionStorage.getItem('a')", "indexedDB.open('x')"])("refuses the global %s", async (stmt) => {
    expect(await messages(PAGE, `export const f = () => ${stmt};\n`, "no-restricted-globals")).toHaveLength(1);
  });

  it("refuses document.cookie", async () => {
    expect(await messages(PAGE, `export const f = () => document.cookie;\n`, "no-restricted-syntax")).toHaveLength(1);
  });

  it("allows history.replaceState, which removes the token from the address bar", async () => {
    const code = `export const f = () => window.history.replaceState(null, "", "/");\n`;
    expect(await messages(PAGE, code, "no-restricted-properties")).toEqual([]);
  });
});
