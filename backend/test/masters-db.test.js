// The database's own guarantees for slice 13 (migrations masters_approvals and masters_lab_pathologist_flag), tried directly in SQL as the
// app role: an approved dose rule set, lab range set or study version is written only by the approval of its own kind decided by the
// current user (HIS20), the fixed columns of items, generics and vendors cannot be rewritten, the pathologist flag moves only by an
// approved request, and a laboratory or imaging test with no definition cannot be ordered, by SQL or through the API.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, createTestContext, loginAs, ownerClient, ownerExec, approvedTariffs, testDb } from "#test/helpers.js";
import { consultVisit, opdWorld, openSession } from "#test/opd-fixtures.js";
import { labWorld } from "#test/lab-fixtures.js";
import { key, pharmacyWorld } from "#test/pharmacy-fixtures.js";

let ctx;
let owner;
let app;
let w;
let superintendent;
let requestId; // an APPROVED pharmacy.formulary_change decided by the superintendent
let o;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
  w = await pharmacyWorld(ctx);
  superintendent = await loginAs(ctx, { roles: ["medical_superintendent"] });
  const current = (await superintendent.browser.get("/api/v1/pharmacy/masters/dose-rules")).body.doseRules.version;
  const proposed = await w.pharmacist.browser.post(
    "/api/v1/pharmacy/masters/changes",
    { note: "Approve as they are", change: { op: "DOSE_RULES", baseVersion: current, changes: [] } },
    key(),
  );
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  requestId = proposed.body.requestId;
  const detail = await superintendent.browser.get(`/api/v1/approvals/${requestId}`);
  const approved = await superintendent.browser.post(`/api/v1/approvals/${requestId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  o = await opdWorld(ctx);
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await app.end();
  await owner.end();
  await ctx.close();
});

async function as(userId, sql, params = []) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await app.query(sql, params);
    await app.query("COMMIT");
    return null;
  } catch (e) {
    await app.query("ROLLBACK").catch(() => {});
    return e.code;
  }
}
const pharmacistId = () => w.pharmacist.user.id;
const superId = () => superintendent.user.id;

const insertDoseSet = (userId, requestIdValue, status = "APPROVED") =>
  as(userId, "INSERT INTO dose_rule_set (version, status, effective_from, approval_request_id) VALUES ($1, $2, CURRENT_DATE, $3)", [
    900_000 + Math.floor(Math.random() * 90_000), status, requestIdValue,
  ]);
const insertLabSet = (userId, requestIdValue, status = "APPROVED") =>
  as(userId, "INSERT INTO lab_range_set (definition_id, version, status, effective_from, approval_request_id) VALUES ($1, 1, $2, CURRENT_DATE, $3)", [
    randomUUID(), status, requestIdValue,
  ]);
const insertRadVersion = (userId, requestIdValue, status = "APPROVED") =>
  as(
    userId,
    `INSERT INTO rad_definition_version (definition_id, version, status, effective_from, slot_minutes, uses_contrast, template_technique, template_findings, template_impression, approval_request_id)
     VALUES ($1, 1, $2, CURRENT_DATE, 10, false, '', '', '', $3)`,
    [randomUUID(), status, requestIdValue],
  );

describe("HIS20: an approved set is written only by its own approval", () => {
  for (const [name, insert] of [["dose rule set", insertDoseSet], ["lab range set", insertLabSet], ["study definition version", insertRadVersion]]) {
    it(`${name}: no such request, another kind of request, someone else's decision, and a provisional row with a request are all refused`, async () => {
      expect(await insert(superId(), randomUUID())).toBe("HIS20"); // the request does not exist
      if (name !== "dose rule set") expect(await insert(superId(), requestId)).toBe("HIS20"); // a pharmacy request is the wrong kind here
      if (name === "dose rule set") {
        expect(await insert(pharmacistId(), requestId)).toBe("HIS20"); // decided by the superintendent, not the writer
      }
      expect(await insert(superId(), requestId, "PROVISIONAL")).toBe("HIS20"); // provisional rows carry no request
    });
  }

  it("an approved row with no request fails the CHECK or a guard, never inserts", async () => {
    expect(await insertDoseSet(superId(), null)).not.toBeNull();
    expect(await insertLabSet(superId(), null)).not.toBeNull();
    expect(await insertRadVersion(superId(), null)).not.toBeNull();
  });
});

describe("the fixed columns of the masters cannot be rewritten", () => {
  it("items, generics and vendors change only the columns M3 names", async () => {
    const [item] = (await ownerExec("SELECT id::text AS id FROM drug_item LIMIT 1")).rows;
    const [generic] = (await ownerExec("SELECT id::text AS id FROM drug_generic LIMIT 1")).rows;
    const [vendor] = (await ownerExec("SELECT id::text AS id FROM vendor LIMIT 1")).rows;
    for (const col of ["code", "strength", "generic_id", "form"]) {
      expect(await as(superId(), `UPDATE drug_item SET ${col} = ${col} WHERE id = $1`, [item.id]), col).toBe("42501");
    }
    expect(await as(superId(), "UPDATE drug_generic SET name = name WHERE id = $1", [generic.id])).toBe("42501");
    expect(await as(superId(), "UPDATE vendor SET name = name WHERE id = $1", [vendor.id])).toBe("42501");
    expect(await as(superId(), "UPDATE vendor SET gstin = gstin WHERE id = $1", [vendor.id])).toBe("42501");
    expect(await as(superId(), "UPDATE drug_item SET default_route = default_route WHERE id = $1", [item.id])).toBeNull();
  });

  it("the pathologist flag of a lab test moves only by an approved request; no other column moves", async () => {
    const lw = await labWorld(ctx, o, { only: ["cbc"] });
    const [def] = (await ownerExec("SELECT id::text AS id FROM lab_test_definition WHERE service_id = $1", [Object.values(lw.services)[0].id])).rows;
    expect(await as(superId(), "UPDATE lab_test_definition SET needs_pathologist = NOT needs_pathologist WHERE id = $1", [def.id])).toBe("HIS20");
    expect(await as(superId(), "UPDATE lab_test_definition SET container = container WHERE id = $1", [def.id])).toBe("42501");
  });
});

describe("the gate: a laboratory or imaging test with no definition is not ordered", () => {
  async function unsetService(code) {
    const [{ id: departmentId }] = (await ownerExec("SELECT id::text AS id FROM department WHERE code = $1", [code])).rows;
    const service = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId, name: `Gate ${code} ${hex()}` });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: service.code, amountPaise: 20_000 }]);
    return service;
  }

  it("raw SQL: inserting an order item for a service with no definition raises HIS20", async () => {
    // A real visit with the doctor and one valid order (an ordinary investigation), so the older guard passes and ours is the one that speaks.
    const visit = await consultVisit(ctx, o);
    const plain = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: o.department.id, name: `Plain ${hex()}` });
    await approvedTariffs(ctx, [{ priceListCode: "CASH", serviceCode: plain.code, amountPaise: 10_000 }]);
    const first = await o.doctor.browser.post(`/api/v1/opd/visits/${visit.visit.id}/orders`, { items: [{ serviceId: plain.id, priority: "ROUTINE" }] }, { "Idempotency-Key": randomUUID() });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const [row] = (await ownerExec("SELECT order_id::text AS order_id, encounter_id::text AS encounter_id, patient_id::text AS patient_id FROM clinical_order_item WHERE service_id = $1", [plain.id])).rows;
    const [{ id: doctorUserId }] = (await ownerExec("SELECT u.id::text AS id FROM app_user u JOIN encounter e ON e.doctor_staff_id = u.staff_id WHERE e.id = $1", [row.encounter_id])).rows;
    for (const code of ["LABORATORY", "RADIOLOGY"]) {
      const service = await unsetService(code);
      expect(
        await as(
          doctorUserId,
          "INSERT INTO clinical_order_item (order_id, encounter_id, patient_id, service_id, priority, note) VALUES ($1, $2, $3, $4, 'ROUTINE', 'Persistent cough for a month')",
          [row.order_id, row.encounter_id, row.patient_id, service.id],
        ),
        code,
      ).toBe("HIS20");
    }
  });

  it("the API: the orderables answer says not ready, and placing the order is refused with the service ids", async () => {
    const lab = await unsetService("LABORATORY");
    const visit = await consultVisit(ctx, o);
    const listed = await o.doctor.browser.get(`/api/v1/opd/orderables?q=${encodeURIComponent(lab.name)}`);
    expect(listed.status).toBe(200);
    const row = listed.body.orderables.find((x) => x.id === lab.id);
    expect(row.ready).toBe(false);
    expect(row.notReadyText).toBe("Not set up in the laboratory yet");
    const placed = await o.doctor.browser.post(`/api/v1/opd/visits/${visit.visit.id}/orders`, { items: [{ serviceId: lab.id, priority: "ROUTINE" }] }, { "Idempotency-Key": randomUUID() });
    expect(placed.status, JSON.stringify(placed.body)).toBe(422);
    expect(placed.body.code).toBe("service_not_set_up");
    expect(placed.body.serviceIds).toEqual([lab.id]);
  });
});
