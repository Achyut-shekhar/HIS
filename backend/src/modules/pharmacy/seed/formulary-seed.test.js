// The slice 20 formulary additions (M3.3) and the interaction master seed (M3.2): idempotent on a fresh and on an already seeded database,
// the high-alert flags, no dose rules for the new drugs, an existing flag never overwritten by a re-seed.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { seedPharmacy } from "./formulary-seed.js";

let ctx;
beforeAll(async () => {
  ctx = await createTestContext();
}, 120_000);
afterAll(() => ctx.close());

const one = async (sql, p = []) => (await ownerExec(sql, p)).rows[0];

describe("seedPharmacy (slice 20)", () => {
  it("adds the inpatient generics and items, flags the high-alert ones, and the pairs of the provisional set, once", async () => {
    await seedPharmacy(ctx.prisma);
    const first = await one("SELECT (SELECT count(*) FROM drug_generic)::int AS g, (SELECT count(*) FROM drug_item)::int AS i, (SELECT count(*) FROM drug_interaction)::int AS p");
    await seedPharmacy(ctx.prisma); // again: nothing new
    expect(await one("SELECT (SELECT count(*) FROM drug_generic)::int AS g, (SELECT count(*) FROM drug_item)::int AS i, (SELECT count(*) FROM drug_interaction)::int AS p")).toEqual(first);
    expect(first.p).toBe(5);
    const flagged = (await ownerExec("SELECT name FROM drug_generic WHERE high_alert ORDER BY name")).rows.map((r) => r.name);
    expect(flagged).toEqual(["Heparin", "Insulin regular (human)", "Morphine", "Potassium chloride"]);
    const codes = (await ownerExec("SELECT code FROM drug_item WHERE code = ANY($1)", [["PARA-IV-1G", "CEFTRI-1G", "ONDAN-4INJ", "INSULIN-R", "HEPARIN-5K", "KCL-15", "MORPH-10"]])).rows;
    expect(codes).toHaveLength(7);
  });

  it("gives the new drugs no dose rules, and does not undo a flag changed since (an existing row is never rewritten)", async () => {
    const rules = await one(
      `SELECT count(*)::int AS n FROM dose_rule l JOIN drug_generic g ON g.id = l.generic_id WHERE g.name = ANY($1)`,
      [["Ceftriaxone", "Ondansetron", "Insulin regular (human)", "Heparin", "Potassium chloride", "Morphine"]],
    );
    expect(rules.n).toBe(0);
    await ownerExec("ALTER TABLE drug_generic DISABLE TRIGGER USER");
    try {
      await ownerExec("UPDATE drug_generic SET high_alert = false WHERE name = 'Heparin'");
      await seedPharmacy(ctx.prisma);
      expect((await one("SELECT high_alert FROM drug_generic WHERE name = 'Heparin'")).high_alert).toBe(false);
    } finally {
      await ownerExec("UPDATE drug_generic SET high_alert = true WHERE name = 'Heparin'");
      await ownerExec("ALTER TABLE drug_generic ENABLE TRIGGER USER");
    }
  });
});
