// Patient allergies (spec slice 4, C4/C9): reading writes an ACCESS row,
// adding with Idempotency-Key, entered in error with optimistic version,
// No known allergies refused when active allergies exist, and permission checks.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { createTestContext, loginAs, ownerExec, resetRateLimits } from "#test/helpers.js";
import { createPatient, opdWorld } from "#test/opd-fixtures.js";

let ctx;
let w;
let nurse;

beforeAll(async () => {
  ctx = await createTestContext();
  w = await opdWorld(ctx);
  nurse = await loginAs(ctx, { roles: ["opd_nurse"] });
});

afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

describe("patient allergies API", () => {
  it("doctor and OPD nurse read and record allergies; reading writes ACCESS; front office and cashier get 403", async () => {
    const patient = await createPatient(ctx.prisma);

    // Front office and cashier are refused.
    for (const browser of [w.frontOffice.browser, w.cashier.browser]) {
      expect((await browser.get(`/api/v1/patients/${patient.id}/allergies`)).status).toBe(403);
      expect((await browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Penicillin", reaction: "Rash", severity: "SEVERE" }, { "Idempotency-Key": randomUUID() })).status).toBe(403);
      expect((await browser.post(`/api/v1/patients/${patient.id}/allergies/none-known`, { version: 0 })).status).toBe(403);
    }

    // Initial state: UNKNOWN, version 0, and GET writes an ACCESS audit row.
    const r0 = await nurse.browser.get(`/api/v1/patients/${patient.id}/allergies`);
    expect(r0.status).toBe(200);
    expect(r0.body).toMatchObject({ patientId: patient.id, state: "UNKNOWN", version: 0, allergies: [] });
    expect(r0.body.listDigest).toMatch(/^[0-9a-f]{64}$/);
    const { rows: accessRows } = await ownerExec(
      "SELECT count(*)::int AS n FROM audit_event WHERE table_name = 'patient' AND row_id = $1 AND action = 'ACCESS' AND user_id = $2",
      [patient.id, nurse.user.id],
    );
    expect(accessRows[0].n).toBeGreaterThanOrEqual(1);

    // Add allergy with Idempotency-Key (replay is idempotent).
    const key = randomUUID();
    const a1 = await nurse.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Penicillin", reaction: "Anaphylaxis", severity: "SEVERE" }, { "Idempotency-Key": key });
    expect(a1.status).toBe(201);
    expect(a1.body.allergies).toMatchObject({
      state: "HAS_ALLERGIES",
      version: 0,
      allergies: [{ substance: "Penicillin", reaction: "Anaphylaxis", severity: "SEVERE", status: "ACTIVE", version: 0 }],
    });
    const replay = await nurse.browser.post(`/api/v1/patients/${patient.id}/allergies`, { substance: "Penicillin", reaction: "Anaphylaxis", severity: "SEVERE" }, { "Idempotency-Key": key });
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.allergies.allergies).toHaveLength(1);

    // No known allergies refused while an ACTIVE allergy exists.
    const nkRefused = await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies/none-known`, { version: a1.body.allergies.version });
    expect(nkRefused.status).toBe(409);
    expect(nkRefused.body.code).toBe(PROBLEM.ACTIVE_ALLERGY_EXISTS);

    // Marking entered in error with stale version -> 409; right version -> UNKNOWN state, then NONE_KNOWN succeeds.
    const allergy = a1.body.allergies.allergies[0];
    expect((await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies/${allergy.id}/entered-in-error`, { reason: "Wrong patient", version: 9 })).status).toBe(409);
    const errRes = await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies/${allergy.id}/entered-in-error`, { reason: "Wrong patient", version: allergy.version });
    expect(errRes.status).toBe(200);
    expect(errRes.body.allergies.state).toBe("UNKNOWN");
    expect(errRes.body.allergies.allergies[0]).toMatchObject({ status: "ENTERED_IN_ERROR", errorReason: "Wrong patient" });

    // Stale version on none-known -> 409 conflict; current version -> NONE_KNOWN.
    expect((await nurse.browser.post(`/api/v1/patients/${patient.id}/allergies/none-known`, { version: 0 })).status).toBe(409);
    const nkOk = await nurse.browser.post(`/api/v1/patients/${patient.id}/allergies/none-known`, { version: errRes.body.allergies.version });
    expect(nkOk.status).toBe(200);
    expect(nkOk.body.allergies.state).toBe("NONE_KNOWN");
  });

  it("the allergy list read is its own access row, apart from opening the patient page (finding 6)", async () => {
    const patient = await createPatient(ctx.prisma);
    expect((await w.doctor.browser.post(`/api/v1/patients/${patient.id}/allergies/none-known`, { version: 0 })).status).toBe(200);
    expect((await nurse.browser.get(`/api/v1/patients/${patient.id}`)).status).toBe(200);
    expect((await nurse.browser.get(`/api/v1/patients/${patient.id}/allergies`)).status).toBe(200);
    const { rows } = await ownerExec(
      "SELECT table_name FROM audit_event WHERE action = 'ACCESS' AND user_id = $1 AND row_id = $2 ORDER BY table_name",
      [nurse.user.id, patient.id],
    );
    expect(rows.map((r) => r.table_name)).toEqual(["patient", "patient_allergy_state"]);
  });

  it("refuses guessed ids (404) and another patient's visitId (404)", async () => {
    const p1 = await createPatient(ctx.prisma);
    const p2 = await createPatient(ctx.prisma);
    expect((await w.doctor.browser.get(`/api/v1/patients/${randomUUID()}/allergies`)).status).toBe(404);
    expect((await w.doctor.browser.get(`/api/v1/patients/${p1.id}/allergies?visitId=${randomUUID()}`)).status).toBe(404);
    const v2 = await w.frontOffice.browser.post(`/api/v1/opd/patients/${p2.id}/visits`, {
      departmentId: w.department.id,
      doctorStaffId: w.doctor.staffId,
      serviceId: w.services.paid.id,
      visitType: "NEW",
      payer: { kind: "PANEL", priceListId: w.panel.id, reference: "A1" },
    }, { "Idempotency-Key": randomUUID() });
    expect((await w.doctor.browser.get(`/api/v1/patients/${p1.id}/allergies?visitId=${v2.body.visit.id}`)).status).toBe(404);
  });
});
