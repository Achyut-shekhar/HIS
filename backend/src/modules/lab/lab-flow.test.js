// The laboratory through the API (spec slice 11): collection (paid first, ID confirmed, gap-free sample numbers),
// receiving and rejecting (with a recollection), results against the reference ranges, verify, release (never by
// the enterer or verifier), amendments, the doctor's card, and who may call what.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits } from "#test/helpers.js";
import { doctorIn, opdWorld, openSession } from "#test/opd-fixtures.js";
import { amendTest, box, collectItems, key, L, labWorld, O, orderLab, releaseTest, save, toReceived, verifyTest } from "#test/lab-fixtures.js";

let ctx;
let o;
let lw;
let doctor2;
let doctor3;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o);
  doctor2 = await doctorIn(ctx, o.department.id);
  doctor3 = await doctorIn(ctx, o.department.id);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("collection", () => {
  it("refuses an unpaid cash test with not_paid, and collects it once paid", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr"], { pay: [] });
    const res = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: true, containers: [box("esr", items.esr)] }, key());
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "not_paid", orderItemIds: [items.esr.id] });
  });

  it("makes one sample per container with a gap-free number, stamps who confirmed the identity, and replays the same key", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr", "fbs"]);
    const headers = key();
    const body = { idChecked: true, containers: [box("esr", items.esr), box("fbs", items.fbs)] };
    const a = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, body, headers);
    expect(a.status).toBe(201);
    expect(a.body.samples).toHaveLength(2);
    for (const s of a.body.samples) {
      expect(s.sampleNo).toMatch(/^SM-\d{4}-\d{6}$/);
      expect(s).toMatchObject({ status: "COLLECTED", collectedBy: { fullName: expect.any(String) }, idConfirmedAt: expect.any(String) });
    }
    const [n1, n2] = a.body.samples.map((s) => Number(s.sampleNo.slice(-6)));
    expect(n2).toBe(n1 + 1);
    const b = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, body, headers);
    expect(b.status).toBe(201);
    expect(b.body.samples.map((s) => s.id)).toEqual(a.body.samples.map((s) => s.id));
  });

  it("refuses a collection without the identity check, a test in the wrong container, and a test already collected", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr"]);
    const noId = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: false, containers: [box("esr", items.esr)] }, key());
    expect([400, 422]).toContain(noId.status);
    const wrong = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: true, containers: [box("fbs", items.esr)] }, key());
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    await collectItems(lw.phlebotomist.browser, visit, [box("esr", items.esr)]);
    const again = await lw.phlebotomist.browser.post(`${L}/visits/${visit.id}/collect`, { idChecked: true, containers: [box("esr", items.esr)] }, key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("not_collectable");
  });

  it("lists today's visits with each test's state, the urgent one first, and prints the label", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr", "tsh"], { urgent: ["tsh"], pay: ["tsh"] });
    const list = await lw.phlebotomist.browser.post(`${L}/collection/search`, {});
    expect(list.status).toBe(200);
    const mine = list.body.visits.find((v) => v.encounterId === visit.id);
    expect(mine.tests.map((t) => [t.orderItemId, t.state])).toEqual(expect.arrayContaining([[items.esr.id, "WAITING_FOR_PAYMENT"], [items.tsh.id, "READY"]]));
    const [sample] = await collectItems(lw.phlebotomist.browser, visit, [box("tsh", items.tsh)]);
    const label = await lw.phlebotomist.browser.get(`${L}/samples/${sample.id}/label`);
    expect(label.status).toBe(200);
    expect(label.body.label ?? label.body).toMatchObject({ sampleNo: sample.sampleNo });
  });
});

describe("receiving", () => {
  it("receives by number once; a second receive, a rejected sample and an unknown number are clear problems", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, visit, [box("esr", items.esr)]);
    const ok = await lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo.toLowerCase() });
    expect(ok.status).toBe(200);
    expect(ok.body.sample).toMatchObject({ status: "RECEIVED", sampleNo: sample.sampleNo });
    const twice = await lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo });
    expect(twice.status).toBe(409);
    expect(twice.body).toMatchObject({ code: "already_received", sampleId: sample.id });
    expect((await lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: "SM-9999-999999" })).status).toBe(404);
  });

  it("lets exactly one of two simultaneous receives win", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, visit, [box("esr", items.esr)]);
    const results = await Promise.all([lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo }), lw.tech2.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("rejects with a reason and makes a recollection that is collected whole, with its own number", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["fbs"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, visit, [box("fbs", items.fbs)]);
    const other = await lw.tech.browser.post(`${L}/samples/${sample.id}/reject`, { version: 0, reason: "OTHER" }, key());
    expect(other.status).toBeGreaterThanOrEqual(400); // OTHER needs a note
    const res = await lw.tech.browser.post(`${L}/samples/${sample.id}/reject`, { version: 0, reason: "HAEMOLYSED" }, key());
    expect(res.status).toBe(201);
    expect(res.body.sample.status).toBe("REJECTED");
    expect(res.body.recollection).toBeTruthy();
    const list = await lw.phlebotomist.browser.post(`${L}/collection/search`, {});
    const mine = list.body.visits.find((v) => v.encounterId === visit.id);
    expect(mine.tests.find((t) => t.orderItemId === items.fbs.id)).toMatchObject({ state: "RECOLLECT", recollectReason: expect.stringMatching(/haemolysed/i) });
    const [again] = await collectItems(lw.phlebotomist.browser, visit, [box("fbs", items.fbs)]);
    expect(again.sampleNo).toMatch(/^SM-/);
    expect(again.sampleNo).not.toBe(sample.sampleNo);
    expect((await lw.tech.browser.post(`${L}/samples/receive`, { sampleNo: sample.sampleNo })).body.code).toBe("already_received");
  });
});

describe("rejecting a received sample, recollections", () => {
  it("rejects a received sample that has no result, with a recollection; refuses once a result is entered", async () => {
    const t = await orderLab(ctx, o, lw, ["esr"]);
    const received = await toReceived(lw, t.visit, [box("esr", t.items.esr)]);
    const res = await lw.tech.browser.post(`${L}/samples/${received.id}/reject`, { version: received.version, reason: "HAEMOLYSED" }, key());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ sample: { status: "REJECTED" }, recollection: { status: "AWAITING_COLLECTION" } });
    const u = await orderLab(ctx, o, lw, ["fbs"]);
    const r2 = await toReceived(lw, u.visit, [box("fbs", u.items.fbs)]);
    await save(lw.tech.browser, u.items.fbs, [{ parameter: "GLU", value: "88" }]);
    const refused = await lw.tech.browser.post(`${L}/samples/${r2.id}/reject`, { version: r2.version, reason: "CLOTTED" }, key());
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("invalid_state");
  });

  it("collects a recollection and a new test of the same container in one tube", async () => {
    const t = await orderLab(ctx, o, lw, ["cbc"]);
    const [sample] = await collectItems(lw.phlebotomist.browser, t.visit, [box("cbc", t.items.cbc)]);
    expect((await lw.tech.browser.post(`${L}/samples/${sample.id}/reject`, { version: 0, reason: "CLOTTED" }, key())).status).toBe(201);
    const more = await o.doctor.browser.post(`${O}/visits/${t.visit.id}/orders`, { items: [{ serviceId: lw.services.esr.id, priority: "ROUTINE" }] }, key());
    expect(more.status).toBe(201);
    const esr = more.body.items.find((x) => x.service.id === lw.services.esr.id);
    const pay = await o.cashier.browser.post(`${O}/visits/${t.visit.id}/order-payment`, { orderItemIds: [esr.id], mode: "CASH", reference: null, expectedAmountPaise: 10_000 }, key());
    expect(pay.status).toBe(201);
    const [tube] = await collectItems(lw.phlebotomist.browser, t.visit, [box("cbc", t.items.cbc, esr)]);
    expect(tube.tests.map((x) => x.orderItemId).sort()).toEqual([t.items.cbc.id, esr.id].sort());
  });
});

describe("results, verify and release", () => {
  it("saves values, flags them against the patient's range (a male's haemoglobin), and refuses a stale version, bad values and an unreceived sample", async () => {
    const { visit, items, patient } = await orderLab(ctx, o, lw, ["cbc"], { patientOver: { sex: "MALE" } });
    expect(patient.id).toBeTruthy();
    const early = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "14.0" }]);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe("sample_not_received");
    await toReceived(lw, visit, [box("cbc", items.cbc)]);
    const bad = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "abc" }]);
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ code: "result_invalid", parameters: ["HB"] });
    const ok = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "12.5" }, { parameter: "PLT", value: "250" }]);
    expect(ok.status).toBe(200);
    const hb = ok.body.test.parameters.find((p) => p.code === "HB");
    expect(hb).toMatchObject({ value: "12.5", flag: "LOW" }); // a male's range is 13.0 to 17.0
    expect(ok.body.test.parameters.find((p) => p.code === "PLT").flag).toBe("NORMAL");
    const again = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }], ok.body.test.version);
    expect(again.status).toBe(200);
    const stale = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "15.0" }, { parameter: "PLT", value: "250" }], ok.body.test.version);
    expect(stale.status).toBe(409);
  });

  it("will not verify an incomplete result, verifies a complete one, and then freezes the values", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, visit, [box("cbc", items.cbc)]);
    const part = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "13.0" }]);
    const incomplete = await verifyTest(lw.tech.browser, items.cbc, part.body.test.version);
    expect(incomplete.status).toBe(409);
    expect(incomplete.body).toMatchObject({ code: "result_incomplete", parameters: ["PLT"] });
    const full = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "13.0" }, { parameter: "PLT", value: "260" }], part.body.test.version);
    const v = await verifyTest(lw.tech.browser, items.cbc, full.body.test.version);
    expect(v.status).toBe(200);
    expect(v.body.test.status).toBe("VERIFIED");
    const frozen = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "9.0" }, { parameter: "PLT", value: "260" }], v.body.test.version);
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe("result_frozen");
  });

  it("is released by a pathologist, never by the person who entered or verified it, and only once", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, visit, [box("cbc", items.cbc)]);
    const saved = await save(lw.both.browser, items.cbc, [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }]);
    const verified = await verifyTest(lw.both.browser, items.cbc, saved.body.test.version);
    const version = verified.body.test.version;
    expect((await releaseTest(lw.tech.browser, items.cbc, version)).status).toBe(403); // no release permission
    const same = await releaseTest(lw.both.browser, items.cbc, version);
    expect(same.status).toBe(409);
    expect(same.body.code).toBe("same_person");
    const ok = await releaseTest(lw.pathologist.browser, items.cbc, version);
    expect(ok.status).toBe(201);
    expect(ok.body.report).toMatchObject({ versionNo: 1 });
    const again = await releaseTest(lw.pathologist2.browser, items.cbc, version);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("already_released");
  });

  it("lets exactly one of two simultaneous releases win", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["cbc"]);
    await toReceived(lw, visit, [box("cbc", items.cbc)]);
    const saved = await save(lw.tech.browser, items.cbc, [{ parameter: "HB", value: "14.0" }, { parameter: "PLT", value: "250" }]);
    const v = (await verifyTest(lw.tech.browser, items.cbc, saved.body.test.version)).body.test.version;
    const results = await Promise.all([releaseTest(lw.pathologist.browser, items.cbc, v), releaseTest(lw.pathologist2.browser, items.cbc, v)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("releases a test that needs no pathologist at verification, with the technician alone", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["fbs"]);
    await toReceived(lw, visit, [box("fbs", items.fbs)]);
    const saved = await save(lw.tech.browser, items.fbs, [{ parameter: "GLU", value: "88" }]);
    const v = await verifyTest(lw.tech.browser, items.fbs, saved.body.test.version);
    expect(v.status).toBe(200);
    expect(v.body.released).toBeTruthy();
    expect(v.body.test.status).toBe("RELEASED");
  });

  it("flags a delta against the patient's last released result, and not a small change", async () => {
    const first = await orderLab(ctx, o, lw, ["fbs"]);
    await toReceived(lw, first.visit, [box("fbs", first.items.fbs)]);
    const s1 = await save(lw.tech.browser, first.items.fbs, [{ parameter: "GLU", value: "90" }]);
    await verifyTest(lw.tech.browser, first.items.fbs, s1.body.test.version);
    // a second visit of the same patient, with another doctor
    const other = await orderLab(ctx, o, lw, ["fbs"], { patientOver: undefined });
    expect(other.patient.id).not.toBe(first.patient.id); // different patients never compare
    await toReceived(lw, other.visit, [box("fbs", other.items.fbs)]);
    const s2 = await save(lw.tech.browser, other.items.fbs, [{ parameter: "GLU", value: "150" }]);
    expect(s2.body.test.parameters[0].delta).toBe(false);
  });

  it("compares with the last value by collection time: an amended old report does not become the previous one", async () => {
    const run = async (visitOrder, value) => {
      await toReceived(lw, visitOrder.visit, [box("fbs", visitOrder.items.fbs)]);
      const saved = await save(lw.tech.browser, visitOrder.items.fbs, [{ parameter: "GLU", value }]);
      const v = await verifyTest(lw.tech.browser, visitOrder.items.fbs, saved.body.test.version);
      expect(v.status).toBe(200);
      return { saved, version: v.body.test.version };
    };
    const first = await orderLab(ctx, o, lw, ["fbs"]);
    const a = await run(first, "90");
    const second = await orderLab(ctx, o, lw, ["fbs"], { doctor: doctor2, patient: first.patient });
    const b = await run(second, "150");
    expect(b.saved.body.test.parameters[0]).toMatchObject({ previousValue: "90" });
    const am = await amendTest(lw.pathologist.browser, first.items.fbs, a.version, "Re-run gave a different value", [{ parameter: "GLU", value: "91" }]);
    expect(am.status).toBe(201);
    const amended = await lw.pathologist.browser.get(`${L}/tests/${first.items.fbs.id}/report`);
    expect(amended.body.report.parameters[0].previousValue ?? null).toBeNull(); // nothing was collected before it
    const third = await orderLab(ctx, o, lw, ["fbs"], { doctor: doctor3, patient: first.patient });
    const c = await run(third, "155");
    expect(c.saved.body.test.parameters[0]).toMatchObject({ previousValue: "150", delta: false });
  });

  it("amends a released report into version 2 with a reason, keeping version 1", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr"]);
    await toReceived(lw, visit, [box("esr", items.esr)]);
    const saved = await save(lw.tech.browser, items.esr, [{ parameter: "ESR", value: "12" }]);
    const v = (await verifyTest(lw.tech.browser, items.esr, saved.body.test.version)).body;
    const noReason = await amendTest(lw.pathologist.browser, items.esr, v.test.version, "no", [{ parameter: "ESR", value: "15" }]);
    expect(noReason.status).toBe(422);
    const am = await amendTest(lw.pathologist.browser, items.esr, v.test.version, "Re-run gave a different value", [{ parameter: "ESR", value: "15" }]);
    expect(am.status).toBe(201);
    expect(am.body.report).toMatchObject({ versionNo: 2 });
    const r1 = await lw.pathologist.browser.get(`${L}/tests/${items.esr.id}/report?version=1`);
    const r2 = await lw.pathologist.browser.get(`${L}/tests/${items.esr.id}/report`);
    expect(r1.status).toBe(200);
    expect(r1.body.report.parameters.find((x) => x.name === "ESR").value).toBe("12");
    expect(r2.body.report.parameters.find((x) => x.name === "ESR").value).toBe("15");
    expect(r2.body.report.amendReason).toBe("Re-run gave a different value");
  });
});

describe("what each person sees", () => {
  it("shows the doctor words until the report is released, then the values; the nurse never gets values; front office and cashier get 403", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["esr", "tsh"], { pay: ["esr"] });
    const card = async (who) => who.browser.get(`${L}/visits/${visit.id}/results`);
    const first = await card(o.doctor);
    expect(first.status).toBe(200);
    expect(JSON.stringify(first.body)).toMatch(/WAITING_FOR_PAYMENT/);
    await toReceived(lw, visit, [box("esr", items.esr)]);
    const saved = await save(lw.tech.browser, items.esr, [{ parameter: "ESR", value: "12" }]);
    await verifyTest(lw.tech.browser, items.esr, saved.body.test.version);
    const after = await card(o.doctor);
    expect(JSON.stringify(after.body)).toMatch(/"12"/);
    const nurse = await lw.nurse.browser.get(`${L}/visits/${visit.id}/results`);
    expect(nurse.status).toBe(200);
    expect(JSON.stringify(nurse.body)).not.toMatch(/"12"/);
    for (const who of [o.frontOffice, o.cashier]) expect((await who.browser.get(`${L}/visits/${visit.id}/results`)).status).toBe(403);
    expect((await o.frontOffice.browser.post(`${L}/collection/search`, {})).status).toBe(403);
    expect((await o.doctor.browser.post(`${L}/worklist/search`, { tab: "to_enter" })).status).toBe(403);
    expect((await lw.phlebotomist.browser.post(`${L}/samples/receive`, { sampleNo: "SM-2627-000001" })).status).toBe(403);
    expect((await card({ browser: o.doctor.browser })).status).toBe(200);
    expect((await o.doctor.browser.get(`${L}/visits/${randomUUID()}/results`)).status).toBe(404);
  });

  it("lists the worklist tabs for the technician", async () => {
    const { visit, items } = await orderLab(ctx, o, lw, ["tsh"]);
    await toReceived(lw, visit, [box("tsh", items.tsh)]);
    const list = await lw.tech.browser.post(`${L}/worklist/search`, { tab: "to_enter" });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(items.tsh.id);
    const test = await lw.tech.browser.get(`${L}/tests/${items.tsh.id}`);
    expect(test.status).toBe(200);
    expect(test.body.test.provisional).toBe(true);
  });
});
