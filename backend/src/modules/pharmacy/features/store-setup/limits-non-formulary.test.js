// Slice 29, E2 (non-formulary use) and E10 (approval limits for purchases and stock adjustments): the request and its approval, the prescription and the medicine order
// accepting an approved use only for that patient within its validity, the limit helper the later kinds use, the limit change kind, and the database's HIS37 backstop as raw SQL.
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { limitHooks, recordLimitedAmount, seedPharmacy } from "#modules/pharmacy/index.js";
import { reauth } from "#test/admin-fixtures.js";
import { createTestContext, loginAs, ownerClient, ownerExec, resetRateLimits, testDb } from "#test/helpers.js";
import { consultVisit } from "#test/opd-fixtures.js";
import { IP, careWorld, wardPatient } from "#test/ward-care-fixtures.js";
import { APPROVALS, P, hex, key, limitedApprover, newDrug, plantLimit, rows, withTriggersOff } from "./store-setup-fixtures.js";

let ctx;
let w;
let ms;
let manager;
let app;
const OPD = "/api/v1/opd";
const today = () => hospitalDate(new Date());

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  await seedPharmacy(ctx.prisma);
  w = await careWorld(ctx);
  ms = await loginAs(ctx, { roles: ["medical_superintendent"] });
  manager = await loginAs(ctx, { roles: ["materials_manager"] });
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  // requests made here and never decided have no order: leave none waiting, they would crash the Inbox of other files on this worker
  await withTriggersOff("approval_request", ["approval_request_guard"], (c) =>
    c.query("UPDATE approval_request SET status = 'REJECTED', decision_note = 'Test cleanup', decided_by_id = $1::uuid, decided_at = now() WHERE summary = 'Limit probe' AND status = 'PENDING'", [ms.user.id]),
  ).catch(() => {});
  await app?.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const decide = async (who, id, action = "approve") => {
  await reauth(ctx, who.browser, who.user);
  const detail = await who.browser.get(`${APPROVALS}/${id}`);
  return who.browser.post(`${APPROVALS}/${id}/${action}`, action === "approve" ? { expectedPayloadHash: detail.body.request?.payloadHash ?? "0".repeat(64) } : { note: "Not needed now" });
};
const line = (item, over = {}) => ({ itemId: item.id, dose: 1, doseUnit: "TABLET", route: "ORAL", frequency: "TDS", durationDays: 3, ...over });
const sign = (who, visitId, item) => who.browser.post(`${OPD}/visits/${visitId}/prescriptions`, { lines: [line(item)] }, key());
const ipBody = (item) => ({ itemId: item.id, dose: 1, route: "ORAL", frequency: "BD", startAt: null, days: 3, firstDoseNow: false, indication: null, minIntervalHours: null, instructions: null });
const orderIp = (who, admissionId, item) => who.browser.post(`${IP}/admissions/${admissionId}/medication-orders`, ipBody(item), key());
const ask = (who, item, encounter, reason = "The formulary has no substitute for this patient") => who.browser.post(`${P}/non-formulary`, { itemId: item.id, encounter, reason }, key());
const search = (who, query) => who.browser.get(`${P}/items?${query}`);
const approved = async (who, item, encounter) => {
  const res = await ask(who, item, encounter);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const ok = await decide(ms, res.body.approvalRequest.id);
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return res.body;
};
// The visit ends (planted as the owner: finishing one properly needs a signed note, outcome and more that have nothing to do with this test).
const endVisit = (visitId) =>
  withTriggersOff("encounter", ["encounter_guard"], (c) => c.query("UPDATE encounter SET status = 'COMPLETED', completed_at = now(), version = version + 1 WHERE id = $1::uuid", [visitId]));
const validNow = async (itemId, encounterId) =>
  (await rows("SELECT pharmacy_non_formulary_valid(patient_id, item_id, encounter_id) AS ok FROM pharmacy_non_formulary_use WHERE item_id = $1::uuid AND encounter_id = $2::uuid", [itemId, encounterId]))[0].ok;

describe("non-formulary use on a visit", () => {
  it("the visit's doctor asks, the medical superintendent approves, and then that patient's prescription takes the medicine", async () => {
    const d = await newDrug();
    const { visit, patient } = await consultVisit(ctx, w.o);
    const before = await sign(w.o.doctor, visit.id, d);
    expect(before.status).toBe(409);
    expect(before.body.code).toBe("non_formulary_not_approved");
    const asked = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.use).toMatchObject({ status: "PENDING", item: { id: d.id }, encounter: { kind: "VISIT", id: visit.id }, patient: { uhid: patient.uhid } });
    const dup = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("non_formulary_pending");
    expect((await sign(w.o.doctor, visit.id, d)).status).toBe(409); // still waiting
    expect((await decide(w.o.frontOffice, asked.body.approvalRequest.id)).status).toBe(403);
    expect((await decide(ms, asked.body.approvalRequest.id)).status).toBe(200);
    const again = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("non_formulary_not_needed");
    const signed = await sign(w.o.doctor, visit.id, d);
    expect(signed.status, JSON.stringify(signed.body)).toBe(201);
  });

  it("two requests racing for the same patient and medicine: one is taken, the other is told it waits", async () => {
    const d = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    const [a, b] = await Promise.all([ask(w.o.doctor, d, { kind: "VISIT", id: visit.id }), ask(w.o.doctor, d, { kind: "VISIT", id: visit.id })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it("the drug search lists the patient's approved medicine only for that visit's doctor, marked; never for another doctor or a guessed visit", async () => {
    const d = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    const { visit: other } = await consultVisit(ctx, w.o);
    await approved(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    const q = encodeURIComponent(d.code);
    const mine = await search(w.o.doctor, `q=${q}&visitId=${visit.id}`);
    expect(mine.status).toBe(200);
    expect(mine.body.items.find((i) => i.id === d.id)).toMatchObject({ code: d.code, nonFormularyApproved: true });
    expect((await search(w.o.doctor, `q=${q}`)).body.items.find((i) => i.id === d.id)).toBeUndefined();
    expect((await search(w.o.doctor, `q=${q}&visitId=${other.id}`)).body.items.find((i) => i.id === d.id)).toBeUndefined();
    expect((await search(w.stranger, `q=${q}&visitId=${visit.id}`)).status).toBe(404);
    expect((await search(w.o.doctor, `q=${q}&visitId=${randomUUID()}`)).status).toBe(404);
    expect((await search(w.o.doctor, `q=${q}&visitId=${visit.id}&admissionId=${randomUUID()}`)).status).toBe(422);
  });

  it("another patient's prescription is refused the same medicine; another doctor cannot ask for this visit; a medicine approved for one is not approved for another", async () => {
    const d = await newDrug();
    const e = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    const { visit: other } = await consultVisit(ctx, w.o);
    await approved(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    const refused = await sign(w.o.doctor, other.id, d);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("non_formulary_not_approved");
    expect((await sign(w.o.doctor, visit.id, e)).status).toBe(409);
    expect((await ask(w.stranger, d, { kind: "VISIT", id: visit.id })).status).toBe(404);
    expect((await ask(w.o.doctor, d, { kind: "VISIT", id: randomUUID() })).status).toBe(404);
    expect((await ask(w.o.frontOffice, d, { kind: "VISIT", id: visit.id })).status).toBe(403);
  });

  it("only the requesting doctor and the medical superintendent open a request; another doctor is refused even with its id", async () => {
    const d = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    const asked = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const id = asked.body.approvalRequest.id;
    expect((await w.stranger.browser.get(`${APPROVALS}/${id}`)).status).toBe(403);
    expect((await w.o.doctor.browser.get(`${APPROVALS}/${id}`)).status).toBe(200);
    expect((await ms.browser.get(`${APPROVALS}/${id}`)).status).toBe(200);
    expect((await decide(ms, id, "reject")).status).toBe(200);
  });

  it("the approved use holds through day 30 and is gone from day 31", async () => {
    const d = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    await approved(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    const decidedAgo = (days) =>
      withTriggersOff("pharmacy_non_formulary_use", ["pharmacy_non_formulary_use_guard"], (c) =>
        c.query("UPDATE pharmacy_non_formulary_use SET decided_at = now() - make_interval(days => $3) WHERE item_id = $1::uuid AND encounter_id = $2::uuid", [d.id, visit.id, days]),
      );
    await decidedAgo(30);
    expect(await validNow(d.id, visit.id)).toBe(true);
    expect((await sign(w.o.doctor, visit.id, d)).status).toBe(201);
    await decidedAgo(31);
    expect(await validNow(d.id, visit.id)).toBe(false);
    const { visit: v2 } = await consultVisit(ctx, w.o);
    await approved(w.o.doctor, d, { kind: "VISIT", id: v2.id });
    await withTriggersOff("pharmacy_non_formulary_use", ["pharmacy_non_formulary_use_guard"], (c) =>
      c.query("UPDATE pharmacy_non_formulary_use SET decided_at = now() - interval '31 days' WHERE item_id = $1::uuid AND encounter_id = $2::uuid", [d.id, v2.id]),
    );
    const late = await sign(w.o.doctor, v2.id, d);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("non_formulary_not_approved");
  });

  it("when the visit ends the use is no longer valid, and a request still waiting can no longer be approved (it is rejected instead)", async () => {
    const d = await newDrug();
    const { visit } = await consultVisit(ctx, w.o);
    const waiting = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    expect(waiting.status).toBe(201);
    await endVisit(visit.id);
    const detail = await ms.browser.get(`${APPROVALS}/${waiting.body.approvalRequest.id}`);
    expect(JSON.stringify(detail.body)).toContain("encounter_ended");
    expect((await decide(ms, waiting.body.approvalRequest.id)).status).toBe(409);
    expect((await decide(ms, waiting.body.approvalRequest.id, "reject")).status).toBe(200);
    const { visit: v2 } = await consultVisit(ctx, w.o);
    await approved(w.o.doctor, d, { kind: "VISIT", id: v2.id });
    expect(await validNow(d.id, v2.id)).toBe(true);
    await endVisit(v2.id);
    expect(await validNow(d.id, v2.id)).toBe(false);
  });

  it("refuses a request for a formulary medicine, a consumable and an inactive one; withdrawing is the asker's only, while it waits", async () => {
    const inFormulary = await newDrug({ inFormulary: true });
    const inactive = await newDrug();
    await ownerExec("UPDATE drug_item SET active = false WHERE id = $1::uuid", [inactive.id]);
    const [{ id: consumable }] = await rows("INSERT INTO drug_item (code, kind, brand_name, unit_word, serial_tracked, in_formulary) VALUES ($1, 'CONSUMABLE', 'Gauze st1', 'piece', false, false) RETURNING id::text AS id", [`ST1C-${hex()}`]);
    const { visit } = await consultVisit(ctx, w.o);
    const enc = { kind: "VISIT", id: visit.id };
    expect((await ask(w.o.doctor, inFormulary, enc)).body.code).toBe("non_formulary_not_needed");
    expect((await ask(w.o.doctor, inactive, enc)).body.code).toBe("item_inactive");
    expect((await ask(w.o.doctor, { id: consumable }, enc)).body.code).toBe("item_not_a_drug");
    expect((await ask(w.o.doctor, { id: randomUUID() }, enc)).status).toBe(404);
    expect((await ask(w.o.doctor, inFormulary, enc, "short")).status).toBe(422);
    const d = await newDrug();
    const waiting = await ask(w.o.doctor, d, enc);
    const useId = waiting.body.use.id;
    expect((await w.stranger.browser.post(`${P}/non-formulary/${useId}/withdraw`, { version: 0 })).status).toBe(404);
    expect((await w.o.doctor.browser.post(`${P}/non-formulary/${useId}/withdraw`, { version: 5 })).status).toBe(409);
    const withdrawn = await w.o.doctor.browser.post(`${P}/non-formulary/${useId}/withdraw`, { version: 0 });
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
    expect(withdrawn.body.use.status).toBe("WITHDRAWN");
    expect((await w.o.doctor.browser.post(`${P}/non-formulary/${useId}/withdraw`, { version: 1 })).status).toBe(409);
    expect((await w.o.doctor.browser.post(`${P}/non-formulary/${randomUUID()}/withdraw`, { version: 0 })).status).toBe(404);
  });

  it("lists a doctor's own requests, and everyone's for the approver; nobody else reads the list", async () => {
    const d = await newDrug();
    const { visit, patient } = await consultVisit(ctx, w.o);
    const asked = await ask(w.o.doctor, d, { kind: "VISIT", id: visit.id });
    const own = await w.o.doctor.browser.get(`${P}/non-formulary`);
    expect(own.status).toBe(200);
    expect(own.body.uses.find((u) => u.id === asked.body.use.id)).toMatchObject({ patient: { uhid: patient.uhid }, status: "PENDING" });
    expect((await w.stranger.browser.get(`${P}/non-formulary`)).body.uses.find((u) => u.id === asked.body.use.id)).toBeUndefined();
    expect((await ms.browser.get(`${P}/non-formulary?status=PENDING`)).body.uses.find((u) => u.id === asked.body.use.id)).toBeTruthy();
    expect((await w.o.frontOffice.browser.get(`${P}/non-formulary`)).status).toBe(403);
    expect((await ms.browser.get(`${P}/non-formulary?cursor=garbage`)).status).toBe(422);
  });
});

describe("non-formulary use on an admission", () => {
  it("the admission's doctor asks, it is approved, and that stay's medicine order takes it; another patient's order and another department's doctor do not", async () => {
    const d = await newDrug();
    const { admission } = await wardPatient(ctx, w);
    const { admission: other } = await wardPatient(ctx, w);
    const refused = await orderIp(w.doctor, admission.id, d);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("non_formulary_not_approved");
    expect((await ask(w.stranger, d, { kind: "ADMISSION", id: admission.id })).status).toBe(404);
    await approved(w.doctor, d, { kind: "ADMISSION", id: admission.id });
    const q = encodeURIComponent(d.code);
    expect((await search(w.doctor, `q=${q}&admissionId=${admission.id}`)).body.items.find((i) => i.id === d.id)).toMatchObject({ nonFormularyApproved: true });
    expect((await search(w.doctor, `q=${q}&admissionId=${other.id}`)).body.items.find((i) => i.id === d.id)).toBeUndefined();
    expect((await search(w.stranger, `q=${q}&admissionId=${admission.id}`)).status).toBe(404);
    const ok = await orderIp(w.doctor, admission.id, d);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const no = await orderIp(w.doctor, other.id, d);
    expect(no.status).toBe(409);
    expect(no.body.code).toBe("non_formulary_not_approved");
  });
});

// ---- Limits (E10)
const asApp = async (userId, sql, params = []) => {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    return { ok: true, result: await app.query(sql, params) };
  } catch (e) {
    return { ok: false, code: e.code, message: e.message };
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
};
const randomHash = () => (randomUUID() + randomUUID()).replaceAll("-", "").slice(0, 64);

describe("the limit helper a later kind uses", () => {
  const PO = "pharmacy.purchase_order";
  const AD = "pharmacy.stock_adjustment";
  const hooks = (kind) => limitHooks({ kind, amountOf: async (_db, r) => r.amount });
  const check = (kind, who, amount) => hooks(kind).checkDecider(ctx.prisma, { id: "x", amount }, { userId: who.user.id });

  it("allows exactly the limit and refuses one paisa over, with the limit and the amount in the problem", async () => {
    const { who } = await limitedApprover(ctx, { po: 1_000_000, adj: 50_000 });
    await expect(check(PO, who, 1_000_000)).resolves.toBeUndefined();
    await expect(check(PO, who, 1_000_001)).rejects.toMatchObject({ status: 403, code: "above_approval_limit" });
    await expect(check(AD, who, 50_000)).resolves.toBeUndefined();
    await expect(check(AD, who, 50_001)).rejects.toMatchObject({ status: 403, code: "above_approval_limit" });
  });

  it("no limit means any amount; no row means no approval; the highest of two roles wins; the two scopes are separate", async () => {
    const unlimited = await limitedApprover(ctx, { po: null });
    await expect(check(PO, unlimited.who, 9_000_000_000)).resolves.toBeUndefined();
    await expect(check(AD, unlimited.who, 1)).rejects.toMatchObject({ code: "above_approval_limit" }); // no adjustment row for this role
    const low = await limitedApprover(ctx, { po: 100_000 });
    const high = await limitedApprover(ctx, { po: 700_000 });
    const both = await loginAs(ctx, { roles: [low.role.code, high.role.code] });
    await expect(check(PO, both, 700_000)).resolves.toBeUndefined();
    await expect(check(PO, both, 700_001)).rejects.toMatchObject({ code: "above_approval_limit" });
    const clerk = await loginAs(ctx, { roles: ["purchase_officer"] });
    await expect(check(PO, clerk, 1)).rejects.toMatchObject({ code: "above_approval_limit" });
  });

  it("the view marks above_your_limit only for a viewer who holds a limit, keeps the kind's own mark first, and canDecideFor follows the limit", async () => {
    const lowRole = await limitedApprover(ctx, { po: 1_000 });
    const clerk = await loginAs(ctx, { roles: ["purchase_officer"] });
    const h = hooks(PO);
    const reqs = [{ id: "a", amount: 500 }, { id: "b", amount: 5_000 }];
    const marks = await h.annotate(ctx.prisma, reqs, { actor: { userId: lowRole.who.user.id } });
    expect(marks.get("a").blockedBy).toBeNull();
    expect(marks.get("b").blockedBy).toBe("above_your_limit");
    expect((await h.annotate(ctx.prisma, reqs, { actor: { userId: clerk.user.id } })).get("b").blockedBy).toBeNull();
    expect((await h.annotate(ctx.prisma, reqs, { actor: { userId: lowRole.who.user.id } }, new Map([["b", "stock_changed"]]))).get("b").blockedBy).toBe("stock_changed");
    const can = await h.canDecideFor(ctx.prisma, reqs, { userId: lowRole.who.user.id });
    expect([can.get("a"), can.get("b")]).toEqual([true, false]);
  });

  it("a limit that ended does not count", async () => {
    const r = await limitedApprover(ctx, { po: 1_000 });
    await withTriggersOff("pharmacy_approval_limit", ["pharmacy_approval_limit_guard"], (c) =>
      c.query("UPDATE pharmacy_approval_limit SET valid_to = hospital_today() - 1 WHERE role_code = $1", [r.role.code]),
    );
    await expect(check(PO, r.who, 1)).rejects.toMatchObject({ code: "above_approval_limit" });
  });

  it("only the two limited kinds have a scope", () => {
    expect(() => limitHooks({ kind: "pharmacy.rate_contract", amountOf: async () => 1 })).toThrow(RangeError);
  });
});

describe("HIS37: the database refuses an approval above the approver's limit, whatever the path", () => {
  const makeRequest = async (kind, amount, makerId) => {
    const subject = randomUUID();
    const c = await ownerClient();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.user_id', $1, true)", [makerId]);
      const { rows: r } = await c.query("INSERT INTO approval_request (kind, subject_id, summary, payload_hash) VALUES ($1, $2::uuid, 'Limit probe', $3) RETURNING id::text AS id", [kind, subject, randomHash()]);
      if (amount !== null) await c.query("INSERT INTO pharmacy_limited_amount (kind, subject_id, amount_paise) VALUES ($1, $2::uuid, $3)", [kind, subject, amount]);
      await c.query("COMMIT");
      return r[0].id;
    } finally {
      await c.end();
    }
  };
  const approveSql = (user, id) => asApp(user.user.id, "UPDATE approval_request SET status = 'APPROVED' WHERE id = $1::uuid", [id]);

  it("approves at exactly the limit, refuses over it, with no recorded amount, for a user with no limit, and per scope", async () => {
    const maker = await loginAs(ctx, { roles: ["purchase_officer"] });
    const a = await limitedApprover(ctx, { po: 2_000_000, adj: 10_000 });
    const clerk = await loginAs(ctx, { roles: ["purchase_officer"] });
    const at = await makeRequest("pharmacy.purchase_order", 2_000_000, maker.user.id);
    expect((await approveSql(a.who, at)).ok).toBe(true);
    const over = await makeRequest("pharmacy.purchase_order", 2_000_001, maker.user.id);
    expect(await approveSql(a.who, over)).toMatchObject({ ok: false, code: "HIS37" });
    expect(await approveSql(clerk, at)).toMatchObject({ ok: false, code: "HIS37" });
    const none = await makeRequest("pharmacy.purchase_order", null, maker.user.id);
    expect(await approveSql(a.who, none)).toMatchObject({ ok: false, code: "HIS37" });
    const adj = await makeRequest("pharmacy.stock_adjustment", 10_001, maker.user.id);
    expect(await approveSql(a.who, adj)).toMatchObject({ ok: false, code: "HIS37" });
    const adjOk = await makeRequest("pharmacy.stock_adjustment", 10_000, maker.user.id);
    expect((await approveSql(a.who, adjOk)).ok).toBe(true);
    // a rejection is not an approval: the limit does not stop it
    expect((await asApp(a.who.user.id, "UPDATE approval_request SET status = 'REJECTED', decision_note = 'Not needed' WHERE id = $1::uuid", [over])).ok).toBe(true);
    // one open limit per role and scope at a time (the exclusion constraint)
    await expect(plantLimit(a.role.code, "PURCHASE_ORDER", 1)).rejects.toMatchObject({ code: "23P01" });
  });

  it("the amount registry is insert-only for the app role, and only for the two limited kinds", async () => {
    const maker = await loginAs(ctx, { roles: ["purchase_officer"] });
    const id = await makeRequest("pharmacy.purchase_order", 5, maker.user.id);
    const [{ subject }] = await rows("SELECT subject_id::text AS subject FROM approval_request WHERE id = $1::uuid", [id]);
    expect(await asApp(maker.user.id, "UPDATE pharmacy_limited_amount SET amount_paise = 1 WHERE subject_id = $1::uuid", [subject])).toMatchObject({ ok: false });
    expect(await asApp(maker.user.id, "DELETE FROM pharmacy_limited_amount WHERE subject_id = $1::uuid", [subject])).toMatchObject({ ok: false });
    expect(await asApp(maker.user.id, "INSERT INTO pharmacy_limited_amount (kind, subject_id, amount_paise) VALUES ('pharmacy.rate_contract', gen_random_uuid(), 1)")).toMatchObject({ ok: false });
  });

  it("recordLimitedAmount refuses a kind that has no limit", async () => {
    await expect(recordLimitedAmount(ctx.prisma, "pharmacy.rate_contract", randomUUID(), 5)).rejects.toThrow(RangeError);
  });
});

describe("approval limit changes (the kind pharmacy.approval_limit_change)", () => {
  const propose = (who, body, headers = key()) => who.browser.post(`${P}/approval-limit-changes`, { validFrom: today(), reason: "The turnover has grown, so the limit is raised", ...body }, headers);
  const limitRows = (roleCode, scope) => rows("SELECT max_paise::text AS max, valid_from::text AS \"from\", valid_to::text AS \"to\" FROM pharmacy_approval_limit WHERE role_code = $1 AND scope = $2 ORDER BY valid_from, created_at", [roleCode, scope]);

  it("lists the seeded limits; the materials manager can propose, a purchase officer reads but cannot, an OPD nurse cannot read", async () => {
    const res = await manager.browser.get(`${P}/approval-limits`);
    expect(res.status).toBe(200);
    const mm = res.body.limits.filter((l) => l.roleCode === "materials_manager");
    expect(mm.map((l) => [l.scope, l.maxPaise]).sort()).toEqual([["PURCHASE_ORDER", 20_000_000], ["STOCK_ADJUSTMENT", 2_500_000]]);
    expect(res.body.limits.filter((l) => l.roleCode === "medical_superintendent").every((l) => l.maxPaise === null)).toBe(true);
    expect(res.body.youCan.propose).toBe(true);
    const clerk = await loginAs(ctx, { roles: ["purchase_officer"] });
    const view = await clerk.browser.get(`${P}/approval-limits`);
    expect(view.status).toBe(200);
    expect(view.body.youCan.propose).toBe(false);
    expect((await clerk.browser.post(`${P}/approval-limit-changes`, { roleCode: "x", scope: "PURCHASE_ORDER", maxPaise: 1, validFrom: today(), reason: "Because" }, key())).status).toBe(403);
    expect((await (await loginAs(ctx, { roles: ["opd_nurse"] })).browser.get(`${P}/approval-limits`)).status).toBe(403);
  });

  it("proposes, waits, is approved by the medical superintendent, and the new limit starts today while the old one ends yesterday", async () => {
    const r = await limitedApprover(ctx, { po: 1_000_000 });
    await reauth(ctx, manager.browser, manager.user);
    const res = await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 2_000_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.approvalRequest.id;
    const list = await manager.browser.get(`${P}/approval-limits`);
    expect(list.body.pendingChanges.find((p) => p.approvalRequestId === id)).toMatchObject({ roleCode: r.role.code, scope: "PURCHASE_ORDER", currentMaxPaise: 1_000_000, proposedMaxPaise: 2_000_000 });
    expect((await decide(manager, id)).status).toBe(403); // not the approver
    const dup = await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 3_000_000 });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("approval_limit_change_pending");
    const hooks = limitHooks({ kind: "pharmacy.purchase_order", amountOf: async (_d, q) => q.amount });
    await expect(hooks.checkDecider(ctx.prisma, { id: "x", amount: 2_000_000 }, { userId: r.who.user.id })).rejects.toMatchObject({ code: "above_approval_limit" }); // not yet
    const ok = await decide(ms, id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const now = await limitRows(r.role.code, "PURCHASE_ORDER");
    expect(now).toHaveLength(2);
    expect(now[0]).toMatchObject({ max: "1000000", to: addDays(today(), -1) });
    expect(now[1]).toMatchObject({ max: "2000000", from: today(), to: null });
    await expect(hooks.checkDecider(ctx.prisma, { id: "x", amount: 2_000_000 }, { userId: r.who.user.id })).resolves.toBeUndefined();
    await expect(hooks.checkDecider(ctx.prisma, { id: "x", amount: 2_000_001 }, { userId: r.who.user.id })).rejects.toMatchObject({ code: "above_approval_limit" });
  });

  it("refuses the same limit, a date before today, an unknown role, a missing key and a zero limit; no limit (null) is allowed", async () => {
    const r = await limitedApprover(ctx, { po: 1_000_000 });
    await reauth(ctx, manager.browser, manager.user);
    const same = await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 1_000_000 });
    expect(same.status).toBe(409);
    expect(same.body.code).toBe("approval_limit_unchanged");
    expect((await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 5, validFrom: addDays(today(), -1) })).status).toBe(422);
    expect((await propose(manager, { roleCode: "no_such_role", scope: "PURCHASE_ORDER", maxPaise: 5 })).status).toBe(404);
    expect((await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 0 })).status).toBe(422);
    expect((await manager.browser.post(`${P}/approval-limit-changes`, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 5, validFrom: today(), reason: "The turnover has grown, so the limit is raised" })).status).toBe(400);
    const none = await propose(manager, { roleCode: r.role.code, scope: "STOCK_ADJUSTMENT", maxPaise: null });
    expect(none.status, JSON.stringify(none.body)).toBe(201);
    expect((await decide(ms, none.body.approvalRequest.id, "reject")).status).toBe(200);
  });

  it("a limit changed between raising and deciding makes the proposal stale: it cannot be approved, only rejected", async () => {
    const r = await limitedApprover(ctx, { po: 400_000 });
    await reauth(ctx, manager.browser, manager.user);
    const res = await propose(manager, { roleCode: r.role.code, scope: "PURCHASE_ORDER", maxPaise: 900_000 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.approvalRequest.id;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await withTriggersOff("pharmacy_approval_limit", ["pharmacy_approval_limit_guard"], async (c) => {
      await c.query("UPDATE pharmacy_approval_limit SET valid_to = hospital_today() - 1 WHERE role_code = $1 AND scope = 'PURCHASE_ORDER' AND valid_to IS NULL", [r.role.code]);
      await c.query("INSERT INTO pharmacy_approval_limit (role_code, scope, max_paise, valid_from) VALUES ($1, 'PURCHASE_ORDER', 600000, hospital_today())", [r.role.code]);
    });
    const detail = await ms.browser.get(`${APPROVALS}/${id}`);
    expect(JSON.stringify(detail.body)).toContain("limit_changed");
    expect((await decide(ms, id)).status).toBe(409);
    expect((await decide(ms, id, "reject")).status).toBe(200);
    expect((await limitRows(r.role.code, "PURCHASE_ORDER")).at(-1)).toMatchObject({ max: "600000", to: null });
  });

  it("the database refuses a limit written, ended, edited or deleted outside an approved change (raw SQL as the app role)", async () => {
    const r = await limitedApprover(ctx, { po: 1_000 });
    expect(await asApp(ms.user.id, "INSERT INTO pharmacy_approval_limit (role_code, scope, max_paise, valid_from) VALUES ($1, 'STOCK_ADJUSTMENT', 5, hospital_today())", [r.role.code])).toMatchObject({ ok: false, code: "HIS38" });
    expect(await asApp(ms.user.id, "UPDATE pharmacy_approval_limit SET valid_to = hospital_today() - 1 WHERE role_code = $1", [r.role.code])).toMatchObject({ ok: false, code: "HIS38" });
    expect((await asApp(ms.user.id, "UPDATE pharmacy_approval_limit SET max_paise = 99 WHERE role_code = $1", [r.role.code])).ok).toBe(false);
    expect((await asApp(ms.user.id, "DELETE FROM pharmacy_approval_limit WHERE role_code = $1", [r.role.code])).ok).toBe(false);
  });
});
