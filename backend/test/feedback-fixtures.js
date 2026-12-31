// Fixtures for the feedback tests (slice 35): completed OPD visits and ended stays made through the real services, people with the slip permission, and the owner-only plants of past dates (a
// service never makes the past). Synthetic data.
import { randomUUID } from "node:crypto";
import { createHash, randomBytes } from "node:crypto";
import { loginAs, ownerClient, ownerExec } from "./helpers.js";
import { consultVisit, recordOutcome, signVisitNote } from "./opd-fixtures.js";
import { endedAbscond, endedDeath, endedLama, endedReferral, recordsWorld } from "./records-fixtures.js";
import { staffIdOf } from "./roster-fixtures.js";

export const FB = "/api/v1/quality/feedback";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
export const sha256 = (token) => createHash("sha256").update(token, "utf8").digest();
export const newToken = () => randomBytes(32).toString("base64url");
export const hospitalToday = async () => (await rows("SELECT hospital_today()::text AS d"))[0].d;

/** The world: the records world (the care world with its stays) and the people who print slips. */
export async function feedbackWorld(ctx) {
  const r = await recordsWorld(ctx);
  const w = r.w;
  return {
    r,
    w,
    front: w.o.frontOffice, // front_office: the slip hospital-wide
    nurseA: w.nurseA, // ward_nurse of ward A: the slip for stays whose last bed was in ward A
    nurseB: w.nurseB,
    desk: w.desk, // admission_desk
    cashier: w.o.cashier, // no slip permission
    quality: await loginAs(ctx, { roles: ["quality_team"] }),
  };
}

/** A completed OPD visit: { visit (as finished), patient, doctor }. */
export async function completedVisit(ctx, fw) {
  const o = fw.w.o;
  const c = await consultVisit(ctx, o, { review: false });
  await signVisitNote(c.doctor.browser, c.visit);
  await recordOutcome(c.doctor.browser, c.visit);
  const fin = await c.doctor.browser.post(`/api/v1/opd/visits/${c.visit.id}/finish`, { version: c.visit.version });
  if (fin.status !== 200) throw new Error(`completedVisit finish -> ${fin.status} ${JSON.stringify(fin.body)}`);
  return { visit: fin.body.visit, patient: c.patient, doctor: c.doctor };
}

/** A stay ended by LAMA (a kind that gets a slip), referral (the same), absconding or death (neither). { admission }. */
export async function endedStay(ctx, fw, kind) {
  const make = { LAMA: endedLama, REFERRED: endedReferral, ABSCONDED: endedAbscond, DEATH: endedDeath }[kind];
  const { admission } = await make(ctx, fw.r);
  return { admission };
}

/** A body of answers with sensible defaults. */
export const answers = (over = {}) => ({ overall: 5, aspects: {}, comment: null, wantsContact: false, complaint: false, complaintText: null, ...over });

/** Runs `fn(client)` as the owner in a transaction with the given guard triggers of `table` off (and app.user_id the system user): for planting a past date the services never allow. */
export async function planted(table, triggers, fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    for (const t of triggers) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${t}`);
    await fn(c);
    for (const t of triggers) await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${t}`);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

/** Moves a visit's service date to `days` days before the hospital date (the visit stays completed). */
export const plantVisitDate = (encounterId, days) =>
  planted("encounter", ["encounter_guard"], (c) => c.query("UPDATE encounter SET service_date = hospital_today() - $2::int WHERE id = $1::uuid", [encounterId, days]));

/** Moves the time a stay ended to `days` whole hospital days before the hospital date (noon IST, so the date is stable). */
export const plantEndedOn = (admissionId, days) =>
  planted("admission_end", ["admission_end_guard"], (c) =>
    c.query("UPDATE admission_end SET ended_at = ((hospital_today() - $2::int)::text || ' 12:00:00+05:30')::timestamptz WHERE admission_id = $1::uuid", [admissionId, days]),
  );

export { staffIdOf };
