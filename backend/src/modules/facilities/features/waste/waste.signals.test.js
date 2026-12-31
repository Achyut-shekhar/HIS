// The red-flag signal facilities.waste_stored_long (slice 36, E2): one item per unit holding waiting bags recorded MORE than the threshold hours before `now`, exactly at the edge, never a
// handed-over or voided entry. Entries are planted with a recorded time relative to a fixed `now` passed to evaluate, so no test depends on the clock.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { itemsProblem } from "@his/shared/red-flag-rules";
import { createTestContext, createUnit, ownerExec } from "#test/helpers.js";
import { flushWaiting, plantEntry, wasteWorld } from "#test/facilities-waste-fixtures.js";
import { createFacilitiesModule } from "../../index.js";

let ctx;
let w;
const SIGNAL = createFacilitiesModule().signals.find((s) => s.code === "facilities.waste_stored_long");
const NOW = new Date();
const HOUR = 3_600_000;
const ago = (hours, ms = 0) => new Date(NOW.getTime() - hours * HOUR - ms);
const nameOf = (u) => `Test unit ${u.code}`;
const run = (over = {}) => SIGNAL.evaluate(ctx.prisma, { today: "2026-12-24", now: NOW, threshold: 48, ...over });
const itemOf = async (unit, over) => (await run(over)).items.find((i) => i.ref === nameOf(unit));

beforeAll(async () => {
  ctx = await createTestContext();
  w = await wasteWorld(ctx);
  // a unit's name is "Test unit <code>": make the names unique per unit (createUnit does)
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const plant = (unit, over = {}) => plantEntry({ unitId: unit.id, staffId: w.nurse.staffId, ...over });

describe("facilities.waste_stored_long", () => {
  it("counts a unit once its oldest bags were recorded MORE than the threshold hours ago: exactly at the threshold it does not", async () => {
    const unit = await createUnit(ctx.prisma, { kind: "WARD" });
    await plant(unit, { bags: 2, recordedAt: ago(48) });
    expect(await itemOf(unit)).toBeUndefined();
    await plant(unit, { bags: 3, recordedAt: ago(48, 1) });
    const hit = await itemOf(unit);
    expect(hit).toMatchObject({ ref: nameOf(unit), ownerStaffId: null, linkKey: "waste_handover", linkId: null, since: ago(48, 1).toISOString() });
    expect(hit.label).toContain("3 bags"); // only the bags past the limit, not the two inside it
    expect(await itemOf(unit, { threshold: 72 })).toBeUndefined();
    expect(await itemOf(unit, { threshold: 24 })).toMatchObject({ label: expect.stringContaining("5 bags") });
  });

  it("does not count a voided entry, a handed-over entry or a recent one", async () => {
    const recent = await createUnit(ctx.prisma, { kind: "WARD" });
    await plant(recent, { recordedAt: ago(5) });
    const voided = await createUnit(ctx.prisma, { kind: "WARD" });
    await plant(voided, { recordedAt: ago(60), columns: { voided_at: "now()", voided_by_id: `'${w.nurse.staffId}'`, void_reason: "'Entered by mistake'" } });
    const handed = await createUnit(ctx.prisma, { kind: "WARD" });
    await plant(handed, { recordedAt: ago(60) });
    expect(await itemOf(handed)).toBeDefined();
    await flushWaiting(w, "2099-12-31");
    expect(await itemOf(recent)).toBeUndefined();
    expect(await itemOf(voided)).toBeUndefined();
    expect(await itemOf(handed)).toBeUndefined();
  });

  it("is valid by itemsProblem, oldest first, and keeps the full count of units beyond 50 items", async () => {
    await flushWaiting(w, "2099-12-31");
    const units = [];
    for (let i = 0; i < 53; i += 1) units.push(await createUnit(ctx.prisma, { kind: "WARD" }));
    await Promise.all(units.map((u, i) => plant(u, { recordedAt: ago(50 + i / 10) })));
    const out = await run();
    expect(out.count).toBe(53);
    expect(out.items).toHaveLength(50);
    expect(itemsProblem(out.items)).toBeNull();
    const times = out.items.map((i) => i.since);
    expect([...times].sort()).toEqual(times);
    expect(out.items[0].ref).toBe(nameOf(units[52])); // the oldest unit first
  }, 180_000);

  it("carries no patient name or UHID", async () => {
    const found = (await ownerExec("SELECT uhid, full_name FROM patient LIMIT 1")).rows[0] ?? { uhid: "UHID-NONE", full_name: "Nobody Atall" };
    const text = JSON.stringify(await run());
    expect(text).not.toContain(found.uhid);
    expect(text).not.toContain(found.full_name);
  });
});
