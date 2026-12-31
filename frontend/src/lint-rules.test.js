// The frontend data rules in eslint.config.js, run through ESLint's API
// against the real config: each refuses what it should and lets the rest
// through, so a rule that silently matches nothing fails here.
//
// - Server calls only through TanStack Query hooks: api() may be imported
//   only by a feature's *.queries.js and the auth hooks.
// - No query persister, no browser storage, no history.state writes.
// - The event value is read before a state setter, never inside its updater
//   (that crashed typing: "Cannot read properties of null (reading 'value')").
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let eslint;
beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

/** The messages of `ruleId` for `code` linted as the file at `filePath` (repo-relative). */
async function messages(filePath, code, ruleId) {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, filePath) });
  const fatal = result.messages.filter((m) => m.fatal);
  if (fatal.length > 0) throw new Error(`parse error: ${fatal[0].message}`);
  return result.messages.filter((m) => m.ruleId === ruleId).map((m) => m.message);
}

const SCREEN = "frontend/src/features/patients/search/PatientSearchPage.jsx";
const COMPONENT = "frontend/src/features/patients/registration/PatientForm.jsx";

describe("api() only inside query hooks", () => {
  const importApi = (source) => `import { api } from "${source}";\nexport const f = () => api("/x");\n`;
  const HOOKS_ONLY = "Call the server through a useQuery/useMutation hook";

  it.each([
    [SCREEN, "../../../shared/api.js"],
    [SCREEN, "../../../shared/api"],
    ["frontend/src/app/AppLayout.jsx", "../shared/api.js"],
    ["frontend/src/features/platform/auth/LoginPage.jsx", "../../../shared/api.js"],
    ["frontend/src/features/patients/patient-form.js", "../../shared/api.js"],
  ])("refuses it in %s (from %s)", async (file, source) => {
    const found = await messages(file, importApi(source), "no-restricted-imports");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(HOOKS_ONLY);
  });

  it.each([
    ["frontend/src/features/patients/patients.queries.js", "../../shared/api.js"],
    ["frontend/src/features/platform/auth/AuthProvider.jsx", "../../../shared/api.js"],
  ])("allows it in %s", async (file, source) => {
    expect(await messages(file, importApi(source), "no-restricted-imports")).toEqual([]);
  });

  it("lets a screen import the error class and helpers from the same module", async () => {
    const code = `import { ApiError } from "../../../shared/api.js";\nexport const isApi = (e) => e instanceof ApiError;\n`;
    expect(await messages(SCREEN, code, "no-restricted-imports")).toEqual([]);
  });
});

describe("no persister and no backend code in the browser", () => {
  it.each([
    "@tanstack/react-query-persist-client",
    "@tanstack/query-sync-storage-persister",
    "@tanstack/query-async-storage-persister",
    "@tanstack/query-persist-client-core",
  ])("refuses %s, also in the files that may call api()", async (source) => {
    const code = `import { x } from "${source}";\nexport { x };\n`;
    for (const file of [SCREEN, "frontend/src/features/patients/patients.queries.js"]) {
      const found = await messages(file, code, "no-restricted-imports");
      expect(found).toHaveLength(1);
      expect(found[0]).toContain("no persister");
    }
  });

  it.each(["pg", "@prisma/client", "../../../../backend/src/app.js"])("refuses %s", async (source) => {
    const found = await messages(SCREEN, `import { x } from "${source}";\nexport { x };\n`, "no-restricted-imports");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("only over HTTP");
  });

  it("allows TanStack Query itself", async () => {
    const code = `import { useQuery } from "@tanstack/react-query";\nexport { useQuery };\n`;
    expect(await messages(SCREEN, code, "no-restricted-imports")).toEqual([]);
  });
});

describe("nothing in browser storage or history.state", () => {
  const refusedBy = async (code) => {
    const globalsFound = await messages(SCREEN, code, "no-restricted-globals");
    const propsFound = await messages(SCREEN, code, "no-restricted-properties");
    return [...globalsFound, ...propsFound];
  };

  it.each([
    'localStorage.setItem("k", "v");',
    'sessionStorage.setItem("k", "v");',
    'indexedDB.open("k");',
    'window.localStorage.setItem("k", "v");',
    'window.sessionStorage.getItem("k");',
    'window.indexedDB.open("k");',
    'globalThis.localStorage.setItem("k", "v");',
    'globalThis.sessionStorage.setItem("k", "v");',
    'history.pushState({ name: "x" }, "", "/x");',
    'history.replaceState({ name: "x" }, "", "/x");',
    'window.history.pushState({}, "", "/x");',
  ])("refuses %s", async (statement) => {
    expect((await refusedBy(`export function f() { ${statement} }\n`)).length).toBeGreaterThan(0);
  });

  it("lets tests look into storage to prove nothing is there", async () => {
    const code = 'export const f = () => [localStorage.length, window.sessionStorage.length, window.history.state];\n';
    const file = "frontend/src/features/patients/search/PatientSearchPage.test.jsx";
    expect(await messages(file, code, "no-restricted-globals")).toEqual([]);
    expect(await messages(file, code, "no-restricted-properties")).toEqual([]);
  });
});

describe("the event value is read before the state setter", () => {
  const IN_UPDATER = "Read event.currentTarget before calling the state setter";

  it.each([
    "onChange={(e) => setValues((v) => ({ ...v, name: e.currentTarget.value }))}",
    "onChange={(e) => setChecked(() => e.currentTarget.checked)}",
    "onChange={(e) => setValues(function (v) { return { ...v, name: e.currentTarget.value }; })}",
  ])("refuses %s", async (handler) => {
    const code = `export const F = ({ setValues, setChecked }) => <input ${handler} />;\n`;
    const found = await messages(COMPONENT, code, "no-restricted-syntax");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(IN_UPDATER);
  });

  it.each([
    "onChange={(e) => { const { value } = e.currentTarget; setValues((v) => ({ ...v, name: value })); }}",
    "onChange={(e) => setName(e.currentTarget.value)}", // read when the handler runs, not in an updater
  ])("allows %s", async (handler) => {
    const code = `export const F = ({ setValues, setName }) => <input ${handler} />;\n`;
    expect(await messages(COMPONENT, code, "no-restricted-syntax")).toEqual([]);
  });

  it("refuses injected HTML", async () => {
    const code = 'export const F = ({ h }) => <div dangerouslySetInnerHTML={{ __html: h }} />;\n';
    const found = await messages(COMPONENT, code, "no-restricted-syntax");
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("XSS");
  });
});
