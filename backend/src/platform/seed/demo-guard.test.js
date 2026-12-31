// The demo seed's guard: his_dev, as his_app, outside production, or nothing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "../db/client.js";
import { testDb } from "#test/helpers.js";
import { assertDemoDatabase, DEMO_DATABASE, DEMO_ROLE } from "./demo-guard.js";

/** A client whose only query answers with this row (or rows), counting the queries. */
function fakeClient(rows) {
  const client = {
    queries: 0,
    $queryRaw: async () => {
      client.queries += 1;
      return rows;
    },
  };
  return client;
}
const devAsApp = () => fakeClient([{ db: "his_dev", role: "his_app" }]);

let prisma;

beforeAll(() => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 1 });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("assertDemoDatabase", () => {
  it("names his_dev and his_app", () => {
    expect(DEMO_DATABASE).toBe("his_dev");
    expect(DEMO_ROLE).toBe("his_app");
  });

  it("refuses the real test database", async () => {
    await expect(assertDemoDatabase(prisma, { NODE_ENV: "test" })).rejects.toThrow(/Refusing to seed demo data into "his_test/);
  });

  it("accepts his_dev as his_app when NODE_ENV is unset, development or test", async () => {
    for (const env of [{}, { NODE_ENV: "" }, { NODE_ENV: "development" }, { NODE_ENV: "test" }]) {
      const client = devAsApp();
      await expect(assertDemoDatabase(client, env)).resolves.toBe("his_dev");
      expect(client.queries).toBe(1);
    }
  });

  it.each(["production", "Production", "PRODUCTION", " production", "prod", "staging", "dev"])(
    "refuses NODE_ENV=%j before asking the database",
    async (NODE_ENV) => {
      const client = devAsApp();
      await expect(assertDemoDatabase(client, { NODE_ENV })).rejects.toThrow(/NODE_ENV must be unset, development or test/);
      expect(client.queries).toBe(0);
    },
  );

  it.each([
    ["upper case", "HIS_DEV"],
    ["a trailing space", "his_dev "],
    ["a longer name", "his_dev2"],
    ["a name with his_dev as prefix", "his_development"],
    ["a shorter name", "his_de"],
    ["the test database", "his_test"],
    ["the drift shadow", "his_shadow_drift"],
    ["the server's maintenance database", "postgres"],
    ["an empty name", ""],
  ])("refuses a database name with %s", async (_label, db) => {
    await expect(assertDemoDatabase(fakeClient([{ db, role: "his_app" }]), {})).rejects.toThrow(/Refusing to seed demo data into/);
  });

  it.each([
    ["no row", []],
    ["two rows", [{ db: "his_dev", role: "his_app" }, { db: "his_dev", role: "his_app" }]],
    ["a null name", [{ db: null, role: "his_app" }]],
    ["not a list", { db: "his_dev", role: "his_app" }],
  ])("refuses an answer with %s", async (_label, rows) => {
    await expect(assertDemoDatabase(fakeClient(rows), {})).rejects.toThrow(/Refusing to seed demo data into an unknown database/);
  });

  it.each(["his_owner", "postgres", "his_report", "HIS_APP"])("refuses his_dev reached as %s", async (role) => {
    await expect(assertDemoDatabase(fakeClient([{ db: "his_dev", role }]), {})).rejects.toThrow(/role other than his_app/);
  });

  it("needs the environment", async () => {
    await expect(assertDemoDatabase(devAsApp())).rejects.toThrow(TypeError);
    await expect(assertDemoDatabase(devAsApp(), null)).rejects.toThrow(TypeError);
  });
});
