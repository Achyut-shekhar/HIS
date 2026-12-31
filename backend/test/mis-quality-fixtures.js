// Fixtures for the monthly feedback and complaint measures (slice 37): two completed OPD visits and one ended stay made through the real services (their doctor and consultant are what the
// measures group by), then rows planted as the owner with the guards off (the services never allow a past date). Test databases only. Synthetic data.
import { randomUUID } from "node:crypto";
import { createStaffUser, ownerExec } from "./helpers.js";
import { staffIdOf } from "./roster-fixtures.js";
import { completedVisit, endedStay, feedbackWorld } from "./feedback-fixtures.js";
import { withTriggersOff } from "./rf3-fixtures.js";

/** { visitA, visitB (encounter ids), doctorA, doctorB (their doctors' staff ids), stay (admission id), consultant, patientId, departmentId, staffId }. */
export async function qualityMonthWorld(ctx) {
  const fw = await feedbackWorld(ctx);
  const a = await completedVisit(ctx, fw);
  const b = await completedVisit(ctx, fw);
  const { admission } = await endedStay(ctx, fw, "LAMA");
  const one = async (sql, p) => (await ownerExec(sql, p)).rows[0];
  const ea = await one("SELECT id::text AS id, doctor_staff_id::text AS d, patient_id::text AS p, department_id::text AS dep FROM encounter WHERE id = $1::uuid", [a.visit.id]);
  const eb = await one("SELECT doctor_staff_id::text AS d FROM encounter WHERE id = $1::uuid", [b.visit.id]);
  // The stay's consultant is made a different person from the visits' doctor, so a split by doctor can tell them apart.
  const other = await staffIdOf((await createStaffUser(ctx.prisma, { roles: [] })).id);
  await withTriggersOff(["admission"], (c) => c.query("UPDATE admission SET consultant_staff_id = $2::uuid WHERE id = $1::uuid", [admission.id, other]));
  const ad = await one("SELECT id::text AS id, consultant_staff_id::text AS c, patient_id::text AS p, department_id::text AS dep FROM admission WHERE id = $1::uuid", [admission.id]);
  return { visitA: ea.id, visitB: b.visit.id, doctorA: ea.d, doctorB: eb.d, stay: ad.id, consultant: ad.c, patientA: ea.p, patientStay: ad.p, deptA: ea.dep, deptStay: ad.dep, staffId: ea.d };
}

/** A feedback response planted: `on` the receipt date, `doctor` a staff id or null, `overall` 1 to 5; for a visit (`encounterId`) or a stay (`admissionId`). Returns its id. */
export async function plantResponse(w, { encounterId = null, admissionId = null, on, doctor = null, overall = 5 }) {
  const id = randomUUID();
  const stay = admissionId !== null;
  await withTriggersOff(["qa_feedback_response"], (c) =>
    c.query(
      `INSERT INTO qa_feedback_response (id, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall, received_on, entered_by_id)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::date, 'PAPER', $9, $8::date, $10::uuid)`,
      [id, stay ? "DISCHARGE" : "OPD_VISIT", encounterId, admissionId, stay ? w.patientStay : w.patientA, stay ? w.deptStay : w.deptA, doctor, on, overall, w.staffId],
    ),
  );
  return id;
}

/** A RECORDED complaint planted with its own number; `status` OPEN, REPLIED (replied at `repliedAt`) or WITHDRAWN. Returns its id. */
export async function plantComplaint(w, { receivedOn, dueOn, status = "OPEN", repliedAt = null, encounterId = null, admissionId = null }) {
  const id = randomUUID();
  const number = `CP-2019-${String(Math.floor(100000 + Math.random() * 899999))}`;
  const replied = status === "REPLIED";
  const withdrawn = status === "WITHDRAWN";
  await withTriggersOff(["qa_complaint"], (c) =>
    c.query(
      `INSERT INTO qa_complaint (id, number, source, received_via, department_id, encounter_id, admission_id, category, text, wants_contact, recorded_by_staff_id, received_on, reply_due_on, status,
                                 replied_at, replied_by_staff_id, reply_method, reply_text, withdrawn_at, withdrawn_by_staff_id, withdrawn_reason)
       VALUES ($1::uuid, $2, 'RECORDED', 'PHONE', $3::uuid, $4::uuid, $5::uuid, 'DOCTOR', 'A synthetic complaint text for the tests.', true, $6::uuid, $7::date, $8::date, $9,
               $10::timestamptz, $11::uuid, $12, $13, $14::timestamptz, $15::uuid, $16)`,
      [
        id, number, w.deptA, encounterId, admissionId, w.staffId, receivedOn, dueOn, status,
        replied ? repliedAt : null, replied ? w.staffId : null, replied ? "PHONE" : null, replied ? "Called and explained the matter." : null,
        withdrawn ? repliedAt : null, withdrawn ? w.staffId : null, withdrawn ? "Taken back by the family." : null,
      ],
    ),
  );
  return id;
}

/** Removes planted rows of a table by id (as the owner, guards off). */
export const removeRows = (table, ids) => (ids.length === 0 ? null : withTriggersOff([table], (c) => c.query(`DELETE FROM ${table} WHERE id = ANY($1::uuid[])`, [ids])));
