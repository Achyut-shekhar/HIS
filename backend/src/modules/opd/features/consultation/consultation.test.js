// Consultation notes, ICD-10 search, allergy review, amendments, and finish gate
// (spec slice 4, C5-C9): own-doctor access, allergy digest staleness, draft
// privacy, signing prerequisites, amendments after finish, and permission bounds.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient, doctorIn, opdWorld, postVisit, recordOutcome, visitBody } from "#test/opd-fixtures.js";

let ctx;
let w;
let nurse;

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await opdWorld(ctx);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

async function calledInVisit(doctor = w.doctor) {
  const patient = await createPatient(ctx.prisma);
  const created = await postVisit(
    w.frontOffice.browser,
    patient.id,
    visitBody(w, { doctorStaffId: doctor.staffId, payer: { kind: "PANEL", priceListId: w.panel.id, reference: "C1" } }),
  );
  const called = await doctor.browser.post(`/api/v1/opd/visits/${created.body.visit.id}/call`, { version: created.body.visit.version });
  expect(called.status).toBe(200);
  return called.body.visit;
}

describe("OPD consultation API", () => {
  it("full journey: diagnosis search, allergy review + digest lock, draft privacy, sign, finish, amend v2", async () => {
    const visit = await calledInVisit();
    const otherDoc = await doctorIn(ctx, w.department.id);

    // Search ICD-10.
    const codes = await w.doctor.browser.get("/api/v1/opd/diagnosis-codes?q=J06");
    expect(codes.status).toBe(200);
    expect(codes.body.codes[0]).toMatchObject({ code: "J06.9" });

    // Signing before allergy review or draft refused.
    const d1 = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, {
      complaints: "Fever and cough for 2 days",
      history: "No prior asthma",
      examination: "Throat congested",
      advice: "Hydration and rest",
      diagnoses: [{ code: "J06.9", qualifier: "Viral URI", isPrincipal: true }],
      version: 0,
    });
    expect(d1.status).toBe(200);
    expect(d1.body.note.status).toBe("DRAFT");

    // Other doctor and nurse read GET /note -> see note without draft, ACCESS logged.
    const nurseRead = await nurse.browser.get(`/api/v1/opd/visits/${visit.id}/note`);
    expect(nurseRead.status).toBe(200);
    expect(nurseRead.body.mine).toBe(false);
    expect(nurseRead.body.note.draft).toBeNull();
    const { rows: accessRows } = await ownerExec(
      "SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'consultation_note' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2",
      [d1.body.note.id, nurse.user.id],
    );
    expect(accessRows[0].n).toBe(1);

    // Sign fails without allergy review (409 allergies_not_reviewed).
    const sFail1 = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d1.body.note.version });
    expect(sFail1.status).toBe(409);
    expect(sFail1.body.code).toBe(PROBLEM.ALLERGIES_NOT_REVIEWED);

    // Allergy review fails while UNKNOWN (409 allergies_not_recorded).
    const aGet = await w.doctor.browser.get(`/api/v1/patients/${visit.patient.id}/allergies?visitId=${visit.id}`);
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: aGet.body.listDigest }, { "Idempotency-Key": randomUUID() })).body.code).toBe(PROBLEM.ALLERGIES_NOT_RECORDED);

    // Add allergy, review with stale digest -> 409 allergies_changed; review with current digest -> 201.
    const aAdd = await w.doctor.browser.post(`/api/v1/patients/${visit.patient.id}/allergies`, { substance: "Sulfa", reaction: "Rash", severity: "MODERATE" }, { "Idempotency-Key": randomUUID() });
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: aGet.body.listDigest }, { "Idempotency-Key": randomUUID() })).body.code).toBe(PROBLEM.ALLERGIES_CHANGED);
    const revOk = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: aAdd.body.allergies.listDigest }, { "Idempotency-Key": randomUUID() });
    expect(revOk.status).toBe(201);

    // Sign v1 succeeds, and first sign rejects an amendmentReason (422).
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d1.body.note.version, amendmentReason: "Not needed" })).status).toBe(422);
    const s1 = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d1.body.note.version });
    expect(s1.status).toBe(200);
    expect(s1.body.note).toMatchObject({ status: "SIGNED", currentVersion: 1, draft: null });
    expect(s1.body.note.versions).toHaveLength(1);

    // Finish succeeds once signed and the outcome is recorded.
    await recordOutcome(w.doctor.browser, visit);
    const fin = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/finish`, { version: visit.version });
    expect(fin.status).toBe(200);
    expect(fin.body.visit.status).toBe("COMPLETED");

    // Another doctor cannot save, review, sign or amend -> 404.
    expect((await otherDoc.browser.post(`/api/v1/opd/visits/${visit.id}/note/amend`, { version: s1.body.note.version })).status).toBe(404);
    expect((await otherDoc.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, { complaints: "X", history: null, examination: null, advice: null, diagnoses: [], version: 0 })).status).toBe(404);
    expect((await otherDoc.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: s1.body.note.version })).status).toBe(404);
    expect(
      (
        await otherDoc.browser.post(
          `/api/v1/opd/visits/${visit.id}/allergy-review`,
          { listDigest: "0".repeat(64) },
          { "Idempotency-Key": randomUUID() },
        )
      ).status,
    ).toBe(404);

    // Own doctor amends after finish -> DRAFT -> signs v2 (requires reason).
    const amend = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/amend`, { version: s1.body.note.version });
    expect(amend.status).toBe(200);
    expect(amend.body.note.status).toBe("DRAFT");
    const d2 = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, {
      ...amend.body.note.draft,
      advice: "Added chest X-ray if fever persists",
      diagnoses: [
        { code: "J06.9", qualifier: "Viral URI", isPrincipal: true },
        { code: "R50.9", qualifier: null, isPrincipal: false },
      ],
      version: amend.body.note.version,
    });
    expect(d2.status).toBe(200);
    expect((await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d2.body.note.version })).body.code).toBe(PROBLEM.REASON_REQUIRED);
    const s2 = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d2.body.note.version, amendmentReason: "Added persistent fever warning" });
    expect(s2.status).toBe(200);
    expect(s2.body.note.currentVersion).toBe(2);
    expect(s2.body.note.versions.map((v) => v.versionNo)).toEqual([2, 1]);
    expect(s2.body.note.versions[1].advice).toBe("Hydration and rest"); // v1 unchanged
  });

  it("a second tab saving with version 0 after the first created the note gets 409 (finding 2)", async () => {
    const visit = await calledInVisit();
    const body = { complaints: "First tab", history: null, examination: null, advice: null, diagnoses: [], version: 0 };
    const first = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, body);
    expect(first.status).toBe(200);
    expect(first.body.note.version).toBeGreaterThanOrEqual(1);
    const second = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, { ...body, complaints: "Second tab" });
    expect(second.status).toBe(409);
    expect((await w.doctor.browser.get(`/api/v1/opd/visits/${visit.id}/note`)).body.note.draft.complaints).toBe("First tab");
  });

  it("opening the visit and then the note write two separate access rows (finding 6)", async () => {
    const visit = await calledInVisit();
    const saved = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, { complaints: "x", history: null, examination: null, advice: null, diagnoses: [], version: 0 });
    expect((await nurse.browser.get(`/api/v1/opd/visits/${visit.id}`)).status).toBe(200);
    expect((await nurse.browser.get(`/api/v1/opd/visits/${visit.id}/note`)).status).toBe(200);
    const { rows } = await ownerExec(
      "SELECT table_name FROM audit_event WHERE action = 'ACCESS' AND user_id = $1 AND row_id IN ($2, $3) ORDER BY table_name",
      [nurse.user.id, visit.id, saved.body.note.id],
    );
    expect(rows.map((r) => r.table_name)).toEqual(["consultation_note", "encounter"]);
  });

  it("enforces permissions (front office, cashier, nurse vs doctor) and principal diagnosis rule", async () => {
    const visit = await calledInVisit();
    for (const b of [w.frontOffice.browser, w.cashier.browser]) {
      expect((await b.get(`/api/v1/opd/visits/${visit.id}/note`)).status).toBe(403);
      expect((await b.put(`/api/v1/opd/visits/${visit.id}/note/draft`, { complaints: "X", history: null, examination: null, advice: null, diagnoses: [], version: 0 })).status).toBe(403);
    }
    expect((await nurse.browser.get("/api/v1/opd/diagnosis-codes?q=J06")).status).toBe(403);
    expect((await nurse.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, { complaints: "X", history: null, examination: null, advice: null, diagnoses: [], version: 0 })).status).toBe(403);

    // Allergy review done, draft saved without any principal diagnosis -> 409 no_principal_diagnosis.
    const nk = await w.doctor.browser.post(`/api/v1/patients/${visit.patient.id}/allergies/none-known`, { version: 0 });
    await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: nk.body.allergies.listDigest }, { "Idempotency-Key": randomUUID() });
    const d = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, {
      complaints: "Headache",
      history: null,
      examination: null,
      advice: null,
      diagnoses: [{ code: "R51", qualifier: null, isPrincipal: false }],
      version: 0,
    });
    const signFail = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d.body.note.version });
    expect(signFail.status).toBe(409);
    expect(signFail.body.code).toBe(PROBLEM.NO_PRINCIPAL_DIAGNOSIS);
  });
});
