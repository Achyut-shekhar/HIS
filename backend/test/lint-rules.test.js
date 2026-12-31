// The import-boundary lint rules (eslint.config.js), run through ESLint's API
// against the real config: each refuses what it should and lets the rest
// through. A rule that matches nothing fails here instead of passing silently
// (gitignore-style `group` patterns starting with # are comments, so the
// subpath-import rules are regexes).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let eslint;
beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

/** The no-restricted-imports messages for `import { x } from "<source>"` in a file at `filePath`. */
async function refusals(filePath, source) {
  const [result] = await eslint.lintText(`import { x } from "${source}";\nexport { x };\n`, { filePath: path.join(root, filePath) });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

const FEATURE = "backend/src/modules/patients/features/search/probe.js";
const REPO = "Call the other feature's service, never its repository";
const MODULE = "Reach another module only through its index.js";

describe("modules/: another feature's repository", () => {
  it.each([
    "../registration/registration.repo.js",
    "../duplicate-check/duplicate-check.repo.js",
    "../../features/registration/registration.repo.js",
    "../Registration/Registration.Repo.js", // a case-insensitive file system would load it
  ])("refuses %s", async (source) => {
    const messages = await refusals(FEATURE, source);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(REPO);
  });

  it.each(["./search.repo.js", "../registration/registration.service.js", "../../internal/patient-view.js", "../../seed/synthetic.js"])(
    "allows %s",
    async (source) => {
      expect(await refusals(FEATURE, source)).toEqual([]);
    },
  );

  it("seed/ may write through a feature's repository", async () => {
    expect(await refusals("backend/src/modules/patients/seed/demo-patients.js", "../features/registration/registration.repo.js")).toEqual([]);
  });
});

describe("modules/: other modules only through their index.js", () => {
  it.each([
    "#modules/patients/internal/patient-view.js",
    "#modules/patients/features/registration/registration.service.js",
    "#modules/patients/features/registration/registration.repo.js",
    "#modules/patients/merge-rules.js",
  ])("refuses %s", async (source) => {
    const messages = await refusals(FEATURE, source);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(MODULE);
  });

  it.each(["#modules/patients/index.js", "#platform/db/tx.js", "@his/shared/dates"])("allows %s", async (source) => {
    expect(await refusals(FEATURE, source)).toEqual([]);
  });
});

describe("platform/ never imports a module", () => {
  const PLATFORM = "backend/src/platform/http/probe.js";
  it.each(["#modules/index.js", "#modules/patients/index.js", "../../modules/index.js"])("refuses %s", async (source) => {
    const messages = await refusals(PLATFORM, source);
    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages[0]).toContain("platform/ never imports a module");
  });

  it.each(["#platform/db/tx.js", "./problem.js", "@his/shared/problems"])("allows %s", async (source) => {
    expect(await refusals(PLATFORM, source)).toEqual([]);
  });
});

describe("shared/ imports neither backend nor frontend", () => {
  const SHARED = "shared/src/probe.js";
  it.each(["#platform/db/tx.js", "#modules/index.js", "../../backend/src/app.js", "express", "pg", "@prisma/client"])("refuses %s", async (source) => {
    expect((await refusals(SHARED, source))[0]).toContain("shared/ runs in both the browser and the server");
  });

  it.each(["./dates.js", "zod"])("allows %s", async (source) => {
    expect(await refusals(SHARED, source)).toEqual([]);
  });
});

describe("the patient feedback server is cut off from the staff API (slice 35, E3)", () => {
  const PATIENT = "backend/src/patient/probe.js";
  const MESSAGE = "The patient server imports nothing from platform/, modules/ or the staff API's config";
  it.each(["#platform/db/tx.js", "#modules/index.js", "#modules/quality/index.js", "#config", "#test/helpers.js", "../platform/db/tx.js", "../modules/index.js", "../../platform/auth/index.js", "../config.js", "../logger.js", "../app.js", "../worker.js"])(
    "refuses %s from backend/src/patient",
    async (source) => {
      const messages = await refusals(PATIENT, source);
      expect(messages.length, source).toBeGreaterThanOrEqual(1);
      expect(messages[0]).toContain(MESSAGE);
    },
  );

  it.each(["./config.js", "./db.js", "../patient/limits.js", "@his/shared/problems", "@his/shared/contracts/patient-feedback", "express", "pg", "pino"])("allows %s in backend/src/patient", async (source) => {
    expect(await refusals(PATIENT, source)).toEqual([]);
  });

  it.each(["#platform/db/tx.js", "#modules/index.js", "#config", "./config.js", "./logger.js", "./app.js", "./platform/http/problem.js", "./modules/index.js"])("refuses %s from the patient server's entry file", async (source) => {
    const messages = await refusals("backend/src/patient-server.js", source);
    expect(messages.length, source).toBeGreaterThanOrEqual(1);
    expect(messages[0]).toContain(MESSAGE);
  });

  it.each(["./patient/app.js", "./patient/config.js", "pino"])("allows %s in the patient server's entry file", async (source) => {
    expect(await refusals("backend/src/patient-server.js", source)).toEqual([]);
  });

  it.each([
    ["backend/src/platform/http/probe.js", "../../patient/app.js"],
    ["backend/src/platform/http/probe.js", "../../patient-server.js"],
    ["backend/src/modules/quality/features/feedback/probe.js", "../../../../patient/db.js"],
    ["backend/src/app.js", "./patient/app.js"],
    ["backend/src/server.js", "./patient-server.js"],
  ])("nothing else imports the patient server: %s importing %s is refused", async (file, source) => {
    const messages = await refusals(file, source);
    expect(messages.length, `${file} ${source}`).toBeGreaterThanOrEqual(1);
    expect(messages.join(" ")).toMatch(/patient (feedback )?server/);
  });

  it("the module named patients is not mistaken for it", async () => {
    expect(await refusals("backend/src/modules/quality/features/feedback/probe.js", "#modules/patients/index.js")).toEqual([]);
    expect(await refusals("backend/src/app.js", "./modules/patients/index.js")).toEqual([]);
  });
});
