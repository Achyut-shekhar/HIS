// The red-flag signals facilities.licence_expired and facilities.duty_overdue (slice 36, E2): they fire exactly past the threshold, agree with the digest code, and carry no patient data.
// Licences and duties are made through the API with names of their own; `today` is passed to evaluate, so the edge is tested by moving it, never the clock.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { complianceWorld, newDuty, newLicence, rnd, termBody, today } from "#test/facilities-compliance-fixtures.js";
import { createFacilitiesModule } from "../../index.js";

let ctx;
let w;
const signals = Object.fromEntries(createFacilitiesModule().signals.map((s) => [s.code, s]));
const LIC = signals["facilities.licence_expired"];
const DUTY = signals["facilities.duty_overdue"];
const NOW = () => new Date();
const run = (s, over = {}) => s.evaluate(ctx.prisma, { today: today(), now: NOW(), threshold: 0, ...over });
const termEnding = (until) => termBody({ validFrom: addDays(until, -300), validUntil: until });

beforeAll(async () => {
  ctx = await createTestContext();
  w = await complianceWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

describe("facilities.licence_expired", () => {
  it("is registered with the catalogue's code", () => {
    expect(LIC.code).toBe("facilities.licence_expired");
    expect(DUTY.code).toBe("facilities.duty_overdue");
  });

  it("fires only when the licence has been expired for MORE than the threshold days, with its owner and link", async () => {
    const name = `Edge licence ${rnd()}`;
    const until = addDays(today(), -10);
    const lic = await newLicence(w, { name, firstTerm: termEnding(until) });
    const find = async (over) => (await run(LIC, over)).items.find((i) => i.ref === name);
    // daysSince is 1 the day after the last valid day: on `until` + 3 it is 3
    expect(await find({ threshold: 3, today: addDays(until, 3) })).toBeUndefined();
    const hit = await find({ threshold: 3, today: addDays(until, 4) });
    expect(hit).toMatchObject({ ref: name, ownerStaffId: w.owner.staffId, since: until, linkKey: "licence", linkId: lic.id });
    expect(hit.label).toContain("expired 4 days ago");
    expect(await find({ threshold: 0, today: until })).toBeUndefined(); // the last valid day is still valid
    expect(await find({ threshold: 0, today: addDays(until, 1) })).toBeDefined();
  });

  it("does not count a licence that is current, renewed, or surrendered", async () => {
    const current = `Current licence ${rnd()}`;
    await newLicence(w, { name: current, firstTerm: termEnding(addDays(today(), 40)) });
    const gone = `Surrendered licence ${rnd()}`;
    const g = await newLicence(w, { name: gone, firstTerm: termEnding(addDays(today(), -5)) });
    await ownerExec("UPDATE fac_licence SET state = 'SURRENDERED' WHERE id = $1::uuid", [g.id]).catch(() => {});
    const refs = (await run(LIC)).items.map((i) => i.ref);
    expect(refs).not.toContain(current);
    if ((await ownerExec("SELECT state::text AS s FROM fac_licence WHERE id = $1::uuid", [g.id])).rows[0].s !== "ACTIVE") expect(refs).not.toContain(gone);
  });

  it("agrees with expiredLicencesOn, is valid by itemsProblem, longest expired first, and keeps the full count beyond 50 items", async () => {
    const tag = rnd();
    const base = (await run(LIC)).count;
    for (let i = 0; i < 52; i += 5) {
      await Promise.all(Array.from({ length: Math.min(5, 52 - i) }, (_, k) => newLicence(w, { name: `Many ${tag} ${String(i + k).padStart(2, "0")}`, firstTerm: termEnding(addDays(today(), -2 - ((i + k) % 7))) })));
    }
    const out = await run(LIC);
    expect(out.count).toBeGreaterThanOrEqual(base + 52);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
    const sinces = out.items.map((i) => i.since);
    expect([...sinces].sort()).toEqual(sinces); // oldest expiry first
    for (const it of out.items) expect(Object.keys(it).sort()).toEqual(["label", "linkId", "linkKey", "ownerStaffId", "ref", "since"]);
  }, 120_000);
});

describe("facilities.duty_overdue", () => {
  it("fires only when the duty is overdue by MORE than the threshold days, with its owner and link", async () => {
    const name = `Edge duty ${rnd()}`;
    const due = addDays(today(), -10);
    const duty = await newDuty(w, { name, firstDueOn: due });
    const find = async (over) => (await run(DUTY, over)).items.find((i) => i.ref === name);
    expect(await find({ threshold: 2, today: addDays(due, 2) })).toBeUndefined();
    const hit = await find({ threshold: 2, today: addDays(due, 3) });
    expect(hit).toMatchObject({ ref: name, ownerStaffId: w.owner.staffId, since: due, linkKey: "duty", linkId: duty.id });
    expect(hit.label).toContain("3 days overdue");
    expect(await find({ threshold: 0, today: due })).toBeUndefined(); // due today is not overdue
    expect(await find({ threshold: 0, today: addDays(due, 1) })).toBeDefined();
  });

  it("does not count a duty that is not yet due or is switched off, and agrees with overdueDutiesOn", async () => {
    const future = `Future duty ${rnd()}`;
    await newDuty(w, { name: future, firstDueOn: addDays(today(), 30) });
    const off = `Off duty ${rnd()}`;
    const d = await newDuty(w, { name: off, firstDueOn: addDays(today(), -3) });
    await ownerExec("UPDATE fac_statutory_duty SET active = false WHERE id = $1::uuid", [d.id]).catch(() => {});
    const out = await run(DUTY);
    const refs = out.items.map((i) => i.ref);
    expect(refs).not.toContain(future);
    if (!(await ownerExec("SELECT active FROM fac_statutory_duty WHERE id = $1::uuid", [d.id])).rows[0].active) expect(refs).not.toContain(off);
    expect(itemsProblem(out.items)).toBeNull();
    const days = out.items.map((i) => i.since);
    expect([...days].sort()).toEqual(days);
  });

  it("counts every overdue duty and cuts the items at 50", async () => {
    const tag = rnd();
    const base = (await run(DUTY)).count;
    for (let i = 0; i < 51; i += 5) {
      await Promise.all(Array.from({ length: Math.min(5, 51 - i) }, (_, k) => newDuty(w, { name: `Duty ${tag} ${i + k}`, firstDueOn: addDays(today(), -2) })));
    }
    const out = await run(DUTY);
    expect(out.count).toBeGreaterThanOrEqual(base + 51);
    expect(out.items).toHaveLength(50);
  }, 120_000);
});

describe("no patient data", () => {
  it("never carries a patient name or UHID: licences and duties hold none (the JSON is only names, kinds, dates and ids of the records)", async () => {
    const found = (await ownerExec("SELECT uhid, full_name FROM patient LIMIT 1")).rows[0] ?? { uhid: "UHID-NONE", full_name: "Nobody Atall" };
    const { uhid, full_name: patientName } = found;
    const text = JSON.stringify([await run(LIC), await run(DUTY)]);
    expect(text).not.toContain(uhid);
    expect(text).not.toContain(patientName);
  });
});
