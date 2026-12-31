// The incident and alert cases of slice 34 (E7): IN-A to IN-F, AL-A to AL-D and one changed acknowledgement time. Only the demo seed (src/demo-seed.js) calls this, after the people exist (every login here
// is one an earlier step made) and after the laboratory and radiology seeds. Everything goes through the real services as the person the workflow names: the ward nurses report, the quality team grades,
// declines and closes, the investigators record findings and give out actions, the owners mark them done, the ordering doctor acknowledges a critical value, the medical superintendent acknowledges an
// alert and changes an acknowledgement time. What no service allows is planted as the database owner (env.MIGRATION_DATABASE_URL, one guard off for those statements only), skipped with a reason without
// it: an investigation due date or an action due date that has passed (a service refuses a date before today).
// Escalations are made by the job's own handler (platform.alert_escalations) run with a clock set to the past, never written directly: an alert is raised at an instant in the past (the engine takes the
// instant from its caller), the job runs at later instants that are all before the real now, so every instant in the database is in the past.
//
//   IN-A  a fall in the medical ward, REPORTED, waiting to be graded
//   IN-B  a medication error reported as SEVERE in the ICU: the serious-incident alert open, not acknowledged, past its 30 minutes (overdue); nothing runs the job after it
//   IN-C  INVESTIGATING with an investigator and an investigation due date that has passed
//   IN-D  FINDINGS_RECORDED with two actions, one done and one overdue
//   IN-E  CLOSED with the closure note the reporter reads
//   IN-F  DECLINED as a duplicate of IN-A
//   AL-A  a lab critical value alert open at level 1 for its ordering doctor
//   AL-B  a lab critical value alert escalated to the head of the Medicine department (level 2)
//   AL-C  a radiology critical finding alert escalated to the medical superintendent (level 3), then acknowledged by them with a note
//   AL-D  a lab critical value alert settled when the ordering doctor acknowledged the value
//   changed time: the second level of a lab critical value, 15 minutes then 20, set by the medical superintendent (two versions in the history)
//
// Every case finds its own rows (an incident by its reporter and description, an alert by its source) and does only what is missing, so a second run adds nothing, and a run on a later day (or the last
// day of a month) finishes what an older run could not. The jobs run only for a case this run made. A case that cannot be made says why and the others go on.
import pg from "pg";
import { addDays, hospitalDate } from "@his/shared/dates";
import { acknowledgeRequest, changeSettingRequest } from "@his/shared/contracts/alerts";
import { addActionRequest, actionDoneRequest, closeRequest, declineRequest, findingsRequest, gradeRequest, reportIncidentRequest } from "@his/shared/contracts/incidents";
import { JOB_NAMES } from "@his/shared/census-rules";
import { seedDemoLabCriticals } from "#modules/lab/index.js";
import { seedDemoRadiologyAlert } from "#modules/radiology/index.js";
import { alertJobs } from "#platform/alerts/index.js";
import { ACK_SCOPE, SETTING_SCOPE, acknowledge, changeSetting } from "#platform/alerts/alerts.service.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { randomUUID } from "node:crypto";
import { ACTION_SCOPE, REPORT_SCOPE, actionDone, addAction, close, decline, grade, recordFindings, report } from "../features/incidents/incidents.service.js";

const PEOPLE = {
  nurse: "pushpa.bisht",
  icuNurse: "lalita.rawat",
  quality: "garima.rana",
  superintendent: "mahesh.dangwal",
  investigatorMed: "surendra.panwar",
  investigatorEd: "ashutosh.nainwal",
  ownerFacilities: "harish.kandpal",
  ownerHousekeeping: "dharmendra.negi",
  doctor: "anil.joshi",
};
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const MIN = 60_000;
const CASES = ["IN-A", "IN-B", "IN-C", "IN-D", "IN-E", "IN-F", "AL-A", "AL-B", "AL-C", "AL-D", "ACK-TIME"];
// Potassium values no other seed uses; each finds its own entry again.
const K_VALUES = { "AL-B": "6.9", "AL-D": "7.0", "AL-A": "7.1" };

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

async function actorOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user || !user.staffId) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  return { userId: user.id, staffId: user.staffId, ctx: { userId: user.id, sessionId: null, requestId: null }, caller: { userId: user.id, staffId: user.staffId, perms: permissions } };
}

const INCIDENTS = Object.freeze({
  "IN-A": {
    reporter: "nurse", unit: "WARD-MED", category: "PATIENT_FALL", harm: "MILD", hoursAgo: 20,
    description: "An elderly patient slipped on the wet floor beside the bed while going to the toilet at night and fell on one side. The patient was helped up, checked and kept under observation.",
    immediateAction: "Patient helped back to bed and the doctor on duty informed. Floor dried and a caution sign put up.",
  },
  "IN-B": {
    reporter: "icuNurse", unit: "ICU", category: "MEDICATION_ERROR", harm: "SEVERE", hoursAgo: 3,
    description: "A double dose of a sedative was given to a ventilated patient because two similar vials were stored together. The patient's breathing slowed and the team had to support it.",
    immediateAction: "The doctor on duty was called at once, the effect was treated and the two vials were separated.",
  },
  "IN-C": {
    reporter: "nurse", unit: "WARD-MED", category: "PRESSURE_INJURY", harm: "MODERATE", hoursAgo: 120,
    description: "A pressure sore on the lower back of a bedridden patient was found at the morning round; it was not on the admission sheet and the turning chart had gaps.",
    immediateAction: "Dressing done, the patient turned every two hours and the ward doctor shown the wound.",
  },
  "IN-D": {
    reporter: "icuNurse", unit: "ICU", category: "EQUIPMENT_FAILURE", harm: "NO_HARM", hoursAgo: 240,
    description: "A syringe pump stopped delivering without an alarm during a night infusion. The nurse noticed the empty line at the next check and restarted the infusion on another pump.",
    immediateAction: "The pump was taken out of use and tagged for the engineer.",
  },
  "IN-E": {
    reporter: "nurse", unit: "WARD-MED", category: "DOCUMENTATION", harm: "NO_HARM", hoursAgo: 400,
    description: "Two patients with the same first name were in adjacent beds and their blood sample labels were nearly swapped; the nurse noticed at the bedside before drawing.",
    immediateAction: "Both wristbands were checked with the patients and the labels were written at the bedside.",
  },
  "IN-F": {
    reporter: "icuNurse", unit: "WARD-MED", category: "PATIENT_FALL", harm: "MILD", hoursAgo: 19,
    description: "I saw the elderly patient fall beside the bed in the medical ward when going to the toilet at night; the floor was wet and nobody was near the bed.",
    immediateAction: null,
  },
});
const GRADE = { "IN-C": { harm: "MODERATE", category: "PRESSURE_INJURY", by: "investigatorMed" }, "IN-D": { harm: "NO_HARM", category: "EQUIPMENT_FAILURE", by: "investigatorEd" }, "IN-E": { harm: "NO_HARM", category: "PATIENT_IDENTIFICATION", by: "investigatorMed" } };
const FINDINGS = {
  "IN-D": { text: "The pump's battery had run flat and its low-battery alarm had been silenced at the last service. It had not been checked since it came back from repair.", factors: ["EQUIPMENT", "POLICY_PROCEDURE"] },
  "IN-E": { text: "The two samples were nearly mislabelled because the labels were written at the nursing station. A rule to write labels at the bedside, with the wristband read out, is now in the ward's practice.", factors: ["COMMUNICATION", "POLICY_PROCEDURE"] },
};
const ACTIONS = {
  "IN-D": [
    { description: "Replace the pump's battery and test every pump of the ICU for its low-battery alarm.", owner: "ownerFacilities", dueDays: 14, done: "All pumps of the ICU were tested and the faulty battery was replaced." },
    { description: "Add the alarm test of each infusion pump to the weekly housekeeping and equipment round sheet.", owner: "ownerHousekeeping", dueDays: 14, late: 4 },
  ],
};
const CLOSURE_E = "Thank you for reporting this before the sample was drawn. The ward now writes every sample label at the bedside and reads the patient's name aloud with the wristband.";

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: { "IN-A": "created" | "kept" | "skipped: why", ... } }. */
export async function seedDemoIncidents(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await actorOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const canPlant = Boolean(env?.MIGRATION_DATABASE_URL);
  const units = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM unit`).map((u) => [u.code, u.id]));
  const made = new Set();
  const skipped = new Map();
  const skip = (key, reason) => {
    if (!skipped.has(key)) skipped.set(key, reason);
  };
  const [{ day: dbToday }] = await prisma.$queryRaw`SELECT hospital_today()::text AS day`;
  const today = hospitalDate(at);

  const planted = async (table, trigger, fn) => {
    const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      await client.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
      try {
        await fn(client);
      } finally {
        await client.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
      }
    } finally {
      await client.end();
    }
  };
  const runEscalations = (clock) => {
    const job = alertJobs().find((j) => j.name === JOB_NAMES.ALERT_ESCALATIONS);
    return job.handler({ date: dbToday, logger: QUIET, prisma, now: () => clock, checkpoint: async () => {}, withTx: (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn, { timeoutMs: 60_000 }) });
  };
  const alertOf = async (kind, sourceId) => (await prisma.$queryRaw`SELECT id::text AS id, status, level FROM alert WHERE kind = ${kind} AND source_id = ${sourceId}::uuid ORDER BY raised_at DESC LIMIT 1`)[0] ?? null;

  // ================= Alerts (first: their jobs run at past clocks, and IN-B must not be moved by them) =================
  // AL-C: the radiology finding (its alert was raised 100 minutes ago by the radiology seed, or is raised so here on a database older than the slice): up a level at 65 and again at 45 minutes ago, then
  // acknowledged by the medical superintendent. Each step is taken only when the alert is at the step before it.
  const rad = await seedDemoRadiologyAlert(prisma, { raiseAt: new Date(at.getTime() - 100 * MIN) });
  if (rad.skipped) skip("AL-C", rad.reason);
  else {
    const c1 = new Date(at.getTime() - 65 * MIN);
    const c2 = new Date(at.getTime() - 45 * MIN);
    let alert = rad.alert;
    if (alert.status === "OPEN" && alert.level === 1 && new Date(alert.dueAt).getTime() <= c1.getTime()) {
      await runEscalations(c1);
      await runEscalations(c2);
      made.add("AL-C");
      alert = await alertOf("radiology.critical_finding", rad.entryId);
    }
    if (alert.status === "OPEN" && alert.level === 3) {
      const body = acknowledgeRequest.parse({ note: "Seen. I have asked the radiologist to speak to the ordering doctor now." });
      await acknowledge({ prisma, ctx: people.superintendent.ctx, caller: people.superintendent.caller, idem: idemOf(ACK_SCOPE, { id: alert.id, ...body }), id: alert.id, body, now: () => now() });
      made.add("AL-C");
    } else if (alert.status === "OPEN") skip("AL-C", "ALERT_NOT_AT_THE_STEP");
  }

  // AL-B, AL-D, AL-A: three real critical potassium values, the alert of each raised in its verification at the instant given.
  const labCases = [
    { key: "AL-B", value: K_VALUES["AL-B"], raiseAt: new Date(at.getTime() - 40 * MIN), acknowledge: false },
    { key: "AL-D", value: K_VALUES["AL-D"], raiseAt: new Date(at.getTime() - 20 * MIN), acknowledge: true },
    { key: "AL-A", value: K_VALUES["AL-A"], raiseAt: new Date(at.getTime() - 3 * MIN), acknowledge: false },
  ];
  const lab = await seedDemoLabCriticals(prisma, { now, cases: labCases });
  if (lab.skipped) for (const c of labCases) skip(c.key, lab.reason);
  else {
    for (const c of labCases) {
      const r = lab.cases[c.key];
      if (r.outcome === "created") made.add(c.key);
      else if (r.outcome !== "kept") skip(c.key, r.outcome.replace(/^skipped: /, ""));
    }
    // AL-B's first level ran out ten minutes ago: the job's own handler, run one minute ago, moves it to the head of the department (AL-A, raised 3 minutes ago, is not due).
    if (lab.cases["AL-B"].outcome === "created") await runEscalations(new Date(at.getTime() - 1 * MIN));
  }

  // The changed time: the second level of a lab critical value, set by the medical superintendent (from now on; open alerts keep their deadlines).
  {
    const [has] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM alert_ack_setting WHERE kind = 'lab.critical_value' AND level = 2 AND set_by_staff_id IS NOT NULL`;
    if (has.n === 0) {
      const body = changeSettingRequest.parse({ kind: "lab.critical_value", level: 2, minutes: 20, reason: "The head of department needs longer to reach a ward from the laboratory" });
      await changeSetting({ prisma, ctx: people.superintendent.ctx, caller: people.superintendent.caller, idem: idemOf(SETTING_SCOPE, body), body, now: () => now() });
      made.add("ACK-TIME");
    }
  }

  // ================= Incidents =================
  const ids = new Map();
  const rowOf = async (key) => {
    const spec = INCIDENTS[key];
    const [row] = await prisma.$queryRaw`
      SELECT id::text AS id, status, version, investigation_due_on::text AS due FROM qa_incident
       WHERE reported_by_staff_id = ${people[spec.reporter].staffId}::uuid AND description = ${spec.description} LIMIT 1`;
    return row ?? null;
  };
  const versionOf = async (id) => (await prisma.$queryRaw`SELECT version FROM qa_incident WHERE id = ${id}::uuid`)[0].version;
  async function ensure(key) {
    const spec = INCIDENTS[key];
    let row = await rowOf(key);
    if (row) return row;
    const unitId = units.get(spec.unit);
    if (!unitId) {
      skip(key, `NO_UNIT_${spec.unit}`);
      return null;
    }
    // IN-B's report is judged at an instant 150 minutes back, so its alert (30 minutes) is past its time, and it has sat at its last level longer than the
    // 2 hours of the red flag platform.alert_unacknowledged (slice 36): the alert takes its raise time from this instant.
    const clock = key === "IN-B" ? new Date(at.getTime() - 150 * MIN) : at;
    const body = reportIncidentRequest.parse({
      occurredAt: new Date(clock.getTime() - spec.hoursAgo * 3_600_000).toISOString(),
      unitId,
      category: spec.category,
      description: spec.description,
      immediateAction: spec.immediateAction,
      reporterHarm: spec.harm,
      uhid: null,
    });
    const who = people[spec.reporter];
    await report({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(REPORT_SCOPE, body), body, now: clock });
    made.add(key);
    row = await rowOf(key);
    return row;
  }
  const doGrade = async (key, row) => {
    if (row.status !== "REPORTED") return;
    const g = GRADE[key];
    const body = gradeRequest.parse({ version: row.version, harm: g.harm, category: g.category, investigatorStaffId: people[g.by].staffId, investigationDueOn: null });
    await grade({ prisma, ctx: people.quality.ctx, caller: people.quality.caller, id: row.id, body, now: at });
    made.add(key);
  };
  const doFindings = async (key, row) => {
    const f = FINDINGS[key];
    const body = findingsRequest.parse({ version: await versionOf(row.id), findings: f.text, contributingFactors: f.factors });
    const who = people[GRADE[key].by];
    await recordFindings({ prisma, ctx: who.ctx, caller: who.caller, id: row.id, body, now: at });
  };

  for (const key of ["IN-A", "IN-B"]) {
    if (await ensure(key)) ids.set(key, (await rowOf(key)).id);
  }

  // IN-C
  {
    let row = await ensure("IN-C");
    if (row) {
      await doGrade("IN-C", row);
      row = await rowOf("IN-C");
      if (row.due !== null && row.due >= today) {
        if (canPlant) {
          await planted("qa_incident", "qa_incident_guard", (c) => c.query("UPDATE qa_incident SET investigation_due_on = $1::date WHERE id = $2::uuid", [addDays(today, -3), row.id]));
          made.add("IN-C");
        } else skip("IN-C", "NO_OWNER_CONNECTION");
      }
    }
  }

  // IN-D
  {
    let row = await ensure("IN-D");
    if (row) {
      await doGrade("IN-D", row);
      row = await rowOf("IN-D");
      for (const a of ACTIONS["IN-D"]) {
        const [existing] = await prisma.$queryRaw`SELECT id::text AS id, status, version, due_on::text AS due FROM qa_incident_action WHERE incident_id = ${row.id}::uuid AND description = ${a.description}`;
        let action = existing;
        if (!action) {
          const body = addActionRequest.parse({ description: a.description, ownerStaffId: people[a.owner].staffId, dueOn: addDays(today, a.dueDays) });
          const who = people.investigatorEd;
          await addAction({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(ACTION_SCOPE, { id: row.id, ...body }), id: row.id, body, now: at });
          [action] = await prisma.$queryRaw`SELECT id::text AS id, status, version, due_on::text AS due FROM qa_incident_action WHERE incident_id = ${row.id}::uuid AND description = ${a.description}`;
          made.add("IN-D");
        }
        if (a.done && action.status === "OPEN") {
          const body = actionDoneRequest.parse({ version: action.version, note: a.done });
          await actionDone({ prisma, ctx: people[a.owner].ctx, caller: people[a.owner].caller, id: action.id, body, now: at });
          made.add("IN-D");
        }
        if (a.late && action.status === "OPEN" && action.due >= today) {
          if (canPlant) {
            await planted("qa_incident_action", "qa_incident_action_guard", (c) => c.query("UPDATE qa_incident_action SET due_on = $1::date WHERE id = $2::uuid", [addDays(today, -a.late), action.id]));
            made.add("IN-D");
          } else skip("IN-D", "NO_OWNER_CONNECTION");
        }
      }
      if (row.status === "INVESTIGATING") {
        await doFindings("IN-D", row);
        made.add("IN-D");
      }
    }
  }

  // IN-E
  {
    let row = await ensure("IN-E");
    if (row) {
      await doGrade("IN-E", row);
      row = await rowOf("IN-E");
      if (row.status === "INVESTIGATING") {
        await doFindings("IN-E", row);
        row = await rowOf("IN-E");
        made.add("IN-E");
      }
      if (row.status === "FINDINGS_RECORDED") {
        const body = closeRequest.parse({ version: row.version, closureNote: CLOSURE_E });
        await close({ prisma, ctx: people.quality.ctx, caller: people.quality.caller, id: row.id, body, now: at });
        made.add("IN-E");
      }
    }
  }

  // IN-F (a duplicate of IN-A)
  {
    const a = await rowOf("IN-A");
    const row = await ensure("IN-F");
    if (row && row.status === "REPORTED") {
      if (!a) skip("IN-F", "NO_IN_A");
      else {
        const body = declineRequest.parse({ version: row.version, reason: "The same fall was reported by the nurse of the ward; this is a duplicate.", duplicateOfId: a.id });
        await decline({ prisma, ctx: people.quality.ctx, caller: people.quality.caller, id: row.id, body, now: at });
        made.add("IN-F");
      }
    }
  }

  const cases = {};
  for (const key of CASES) cases[key] = skipped.has(key) ? `skipped: ${skipped.get(key)}` : made.has(key) ? "created" : "kept";
  return { skipped: false, cases, encounterIds: lab.skipped ? [] : lab.encounterIds };
}
