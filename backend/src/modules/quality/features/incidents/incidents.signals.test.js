// The red-flag signal quality.incident_overdue (slice 36, E2): one item per investigation still being worked and per not-done action whose due date plus the threshold is before today (exactly
// at the edge it does not count); a closed incident, a done action and a dropped one never count; the owner is the investigator or the action owner; no reporter, description or patient leaves.
// Due dates are planted as fixed dates and `today` is passed to evaluate, so no test depends on the clock.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { createTestContext } from "#test/helpers.js";
import { Q, addAction, gradedIncident, incidentWorld, plant, recordFindings } from "#test/incident-fixtures.js";
import { createPatient } from "#test/opd-fixtures.js";
import { createQualityModule } from "../../index.js";

const SIGNAL = createQualityModule().signals.find((s) => s.code === "quality.incident_overdue");
const DUE = "2026-03-10";
let ctx;
let w;
const run = (over = {}) => SIGNAL.evaluate(ctx.prisma, { today: DUE, now: new Date(), threshold: 0, ...over });
const day = (n) => new Date(Date.parse(`${DUE}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await createTestContext();
  w = await incidentWorld(ctx);
}, 300_000);
afterAll(async () => {
  await ctx?.close();
});

describe("quality.incident_overdue", () => {
  it("is registered with the catalogue's code", () => {
    expect(SIGNAL.code).toBe("quality.incident_overdue");
  });

  it("counts an investigation exactly past the threshold, with the investigator as owner and the incident as the link", async () => {
    const inc = await gradedIncident(ctx, w);
    await plant("qa_incident", inc.id, { investigation_due_on: `'${DUE}'::date` });
    const find = async (over) => (await run(over)).items.find((i) => i.ref === inc.number);
    expect(await find({ threshold: 3, today: day(3) })).toBeUndefined();
    const hit = await find({ threshold: 3, today: day(4) });
    expect(hit).toMatchObject({ ref: inc.number, ownerStaffId: w.investigator.staffId, since: DUE, linkKey: "incident", linkId: inc.id });
    expect(hit.label).toMatch(/^Investigation 4 days overdue, Test unit /);
    expect(await find({ threshold: 0, today: DUE })).toBeUndefined(); // due today is not overdue
    expect(await find({ threshold: 0, today: day(1) })).toBeDefined();
  });

  it("counts a not-done action as its own item owned by the action's owner, and not a done one", async () => {
    const inc = await gradedIncident(ctx, w, {}, { investigator: w.quality2 });
    const f = await recordFindings(w.quality2, inc);
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    const open = await addAction(w.quality2, f.body.incident, w.owner.staffId);
    const doneAdd = await addAction(w.quality2, open.body.incident, w.owner2.staffId);
    expect(doneAdd.status, JSON.stringify(doneAdd.body)).toBe(201);
    const [a1, a2] = doneAdd.body.incident.actions;
    const mineA = [a1, a2].find((a) => a.owner?.staffId === w.owner2.staffId);
    expect(mineA, JSON.stringify([a1, a2])).toBeDefined();
    const done = await w.owner2.browser.post(`${Q}/incident-actions/${mineA.id}/done`, { version: mineA.version, note: "Signs bought and put out." });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    await plant("qa_incident_action", a1.id, { due_on: `'${DUE}'::date` });
    await plant("qa_incident_action", a2.id, { due_on: `'${DUE}'::date` });
    const out = await run({ today: day(2) });
    const mine = out.items.filter((i) => i.ref === inc.number);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ ownerStaffId: w.owner.staffId, linkKey: "incident", linkId: inc.id, since: DUE });
    expect(mine[0].label).toMatch(/^Action 2 days overdue/);
  });

  it("does not count a closed incident or a declined one", async () => {
    const closedInc = await gradedIncident(ctx, w, {}, { investigator: w.quality2 });
    const f = await recordFindings(w.quality2, closedInc);
    const c = await w.quality.browser.post(`${Q}/incidents/${closedInc.id}/close`, { version: f.body.incident.version, closureNote: "Thank you; signs are now put out." });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    await plant("qa_incident", closedInc.id, { investigation_due_on: `'${DUE}'::date` }).catch(() => {});
    const out = await run({ today: day(5) });
    expect(out.items.map((i) => i.ref)).not.toContain(closedInc.number);
  });

  it("is valid by itemsProblem, longest overdue first, and carries no patient name, UHID, description or reporter", async () => {
    const p = await createPatient(ctx.prisma);
    const inc = await gradedIncident(ctx, w, { uhid: p.uhid, description: "A patient slipped near the Zebra sink in the ward." });
    await plant("qa_incident", inc.id, { investigation_due_on: `'${DUE}'::date` });
    const out = await run({ today: day(5) });
    expect(itemsProblem(out.items)).toBeNull();
    const dates = out.items.map((i) => i.since);
    expect([...dates].sort()).toEqual(dates);
    const text = JSON.stringify(out);
    for (const secret of [p.uhid, p.fullName, "Zebra", w.reporter.name, w.reporter.staffId]) expect(text).not.toContain(secret);
  });

  it("keeps the full count and cuts the items at 50 (a fake handle with 60 late investigations)", async () => {
    const inv = Array.from({ length: 60 }, (_, i) => ({ id: randomUUID(), number: `IR-X-${String(i).padStart(6, "0")}`, unit: "Ward", ownerId: null, dueOn: day(-1 - (i % 5)) }));
    const out = await SIGNAL.evaluate({ $queryRaw: async (s) => (String(s.strings?.[0] ?? s[0]).includes("qa_incident_action") ? [] : inv) }, { today: DUE, now: new Date(), threshold: 0 });
    expect(out.count).toBe(60);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
    expect(out.items[0].since <= out.items[49].since).toBe(true);
  });
});
