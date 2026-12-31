// Fixtures for the tests that need a census of ICU units on past dates (slice 23): an ICU unit of its own with beds that existed long before,
// patients whose ICU stay began in the past (so the census of a July date sees them), device episodes planted with past times. The owner
// connection moves times (only tests do this); the guards that stamp now() are off for those statements and on again before the commit.
import pg from "pg";
import { censusInstantIso } from "@his/shared/census-rules";
import { ensureBeds } from "#modules/inpatient/index.js";
import { plantIcu } from "#modules/inpatient/features/icu-chart/icu.plant.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { createUnit, loginAs, ownerExec, testDb } from "./helpers.js";
import { staffOf } from "./icu-chart-fixtures.js";
import { wardPatient } from "./ward-care-fixtures.js";

/** The census instant of `date` (18:30:00Z of the date itself) and a moment `sec` seconds from it. */
export const T = (date, sec = 0) => new Date(new Date(censusInstantIso(date)).getTime() + sec * 1000).toISOString();
export const sql = async (text, params) => (await ownerExec(text, params)).rows;

async function ownerTx(fn) {
  const owner = new pg.Client({ connectionString: testDb().ownerUrl });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const out = await fn((text, params) => owner.query(text, params));
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("COMMIT");
    return out;
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}

let tagN = 0;
/** An ICU unit of its own with `beds` beds made long ago, a nurse and an ICU doctor of the unit: { unit, beds, nurse, doctor, next }. */
export async function newIcuUnit(ctx, w, { beds = 4 } = {}) {
  const unit = await createUnit(ctx.prisma, { kind: "ICU" });
  const codes = Array.from({ length: beds }, (_, i) => `CU${(tagN++).toString(36).toUpperCase()}${i}`);
  await ensureBeds(ctx.prisma, [{ unitId: unit.id, bedClass: "ICU", codes }]);
  await ownerTx(async (q) => {
    await q("ALTER TABLE bed DISABLE TRIGGER his_stamp");
    await q("ALTER TABLE bed DISABLE TRIGGER bed_guard");
    await q("UPDATE bed SET created_at = '2026-06-01T00:00:00Z' WHERE unit_id = $1::uuid", [unit.id]);
    await q("SET CONSTRAINTS ALL IMMEDIATE");
    await q("ALTER TABLE bed ENABLE TRIGGER bed_guard");
    await q("ALTER TABLE bed ENABLE TRIGGER his_stamp");
  });
  const ids = (await sql("SELECT id::text AS id FROM bed WHERE unit_id = $1::uuid ORDER BY code", [unit.id])).map((r) => r.id);
  const nurse = await loginAs(ctx, { roles: ["ward_nurse"], unitId: unit.id });
  nurse.staffId = await staffOf(nurse);
  const doctor = await loginAs(ctx, { roles: ["icu_doctor"], unitId: unit.id, departmentId: w.otherDepartment.id });
  doctor.staffId = await staffOf(doctor);
  const [{ name }] = await sql("SELECT name FROM unit WHERE id = $1::uuid", [unit.id]);
  return { unit: { ...unit, name }, beds: ids, nurse, doctor, next: 0 };
}

/** The admission's open stay began at `startedAt` and the one before it ended then; the bed's history says occupied since; the admission is that old. */
async function stayedSince(admission, startedAt, { moved }) {
  await ownerTx(async (q) => {
    for (const [t, g] of [["admission", "admission_guard"], ["bed_stay", "bed_stay_guard"], ["bed_state_event", "inpatient_frozen_guard"], ["bed", "his_stamp"], ["bed", "bed_guard"]]) {
      await q(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
    }
    const day = new Date(new Date(startedAt).getTime() - 86_400_000).toISOString();
    const stays = (await q("SELECT id::text AS id, bed_id::text AS bed FROM bed_stay WHERE admission_id = $1::uuid AND voided_at IS NULL ORDER BY (ended_at IS NULL), started_at, id", [admission.id])).rows;
    const open = stays[stays.length - 1];
    if (moved) await q("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = $3::timestamptz WHERE id = $1::uuid", [stays[0].id, day, startedAt]);
    await q("UPDATE bed_stay SET started_at = $2::timestamptz, ended_at = NULL WHERE id = $1::uuid", [open.id, startedAt]);
    for (const e of (await q("SELECT id::text AS id FROM bed_state_event WHERE bed_id = $1::uuid", [open.bed])).rows) {
      await q("UPDATE bed_state_event SET at = $2::timestamptz WHERE id = $1::uuid", [e.id, startedAt]);
    }
    await q("UPDATE admission SET started_at = $2::timestamptz, allotted_at = $2::timestamptz, ward_arrived_at = $2::timestamptz WHERE id = $1::uuid", [admission.id, day]);
    await q("SET CONSTRAINTS ALL IMMEDIATE");
    for (const [t, g] of [["bed", "bed_guard"], ["bed", "his_stamp"], ["bed_state_event", "inpatient_frozen_guard"], ["bed_stay", "bed_stay_guard"], ["admission", "admission_guard"]]) {
      await q(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
    }
  });
}

/** A patient of `icu` (an ICU unit from newIcuUnit) whose ICU stay began at `startedAt`. */
export async function icuPatientSince(ctx, x, icu, startedAt) {
  const { admission, patient } = await wardPatient(ctx, x.w);
  await x.moveTo(admission, icu, icu.beds[icu.next++], icu.nurse, "ICU");
  await stayedSince(admission, startedAt, { moved: true });
  return { admission, patient };
}
/** A ward-A patient whose stay began at `startedAt`. */
export async function wardPatientSince(ctx, x, startedAt) {
  const { admission, patient } = await wardPatient(ctx, x.w);
  await stayedSince(admission, startedAt, { moved: false });
  return { admission, patient };
}

const DETAIL = { VENTILATOR: "ENDOTRACHEAL_TUBE", CENTRAL_LINE: "INTERNAL_JUGULAR", URINARY_CATHETER: "URETHRAL" };
/** A device episode op for plantIcu, recorded and inserted by `nurse`. */
export const deviceOp = (admission, nurse, kind, over = {}) => ({
  type: "device",
  admissionId: admission.id,
  userId: nurse.user.id,
  kind,
  detail: DETAIL[kind],
  side: kind === "CENTRAL_LINE" ? "LEFT" : null,
  insertedWhere: "THIS_UNIT",
  insertedByStaffId: nurse.staffId,
  recordedAt: "2026-06-01T00:00:00Z",
  ...over,
});
export const plant = (ops) => plantIcu({ url: testDb().ownerUrl, ops });
