// The medico-legal tables are read and written by one file only (spec slice 14, E3): a second reader would be a way round the
// MLC repository's row-level-security-backed reads. This lists every source file that names them.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("who names the medico-legal tables", () => {
  it("only the MLC repository, and the tests that try to break them", () => {
    const names = /mlc_record|mlcRecord|MlcRecord/;
    const hits = files(src)
      .filter((f) => f.endsWith(".js") && names.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(src, f).split(path.sep).join("/"))
      .filter((f) => !f.endsWith(".test.js"))
      .sort();
    // The service names only the audit table name for the access log ("mlc_record").
    expect(hits).toEqual(["modules/emergency/features/mlc/mlc.repo.js", "modules/emergency/features/mlc/mlc.service.js"]);
    const service = readFileSync(path.join(src, "modules/emergency/features/mlc/mlc.service.js"), "utf8");
    expect(service).not.toMatch(/(FROM|INTO|UPDATE|JOIN)\s+mlc_/); // every read and write of them goes through repo.*
  });

  it("no Prisma model of another module has a relation field to them", () => {
    const schemas = path.resolve(src, "../prisma/schema");
    const others = readdirSync(schemas).filter((f) => f.endsWith(".prisma") && f !== "mlc.prisma");
    for (const f of others) expect(readFileSync(path.join(schemas, f), "utf8"), f).not.toMatch(/MlcRecord/);
  });
});
