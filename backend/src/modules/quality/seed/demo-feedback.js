// The feedback and complaint cases of slice 35 (E9). Only the demo seed (src/demo-seed.js) calls this, after the people exist (every login here is one an earlier step made) and after slice 34's step.
//
// Responses (21 answers, three departments): OPD answers for Dr Anil Joshi and Dr Priya Semwal (Medicine, 5 or more each), Dr Rajesh Nautiyal (Orthopaedics, one answer: fewer than 5), three answers filed under
// Cardiology, and four discharge answers; paper and online, over the last 60 days, with comments and without. Each is made on a real completed visit or ended stay of the seed that is still inside the slip
// window, through the real services as the front office (visits) or the admission desk (stays): a paper form is entered with enterPaper, an online answer is a link (makeLink) answered through
// his_feedback_submit, as his_patient (env.PATIENT_DATABASE_URL) or, when the seed cannot log in as that role, as the owner (env.MIGRATION_DATABASE_URL); the result says which.
// The days are planted as the owner (a service never makes the past): the response's date and its link's. Without the owner connection no response is made (skipped with a reason).
//
// Complaints, one per case, each told apart on screen by its department, category and words:
//   CP-A  from the form (the patient ticked the box, wants contact): Medicine, OPEN, new
//   CP-B  from a low score (2), wants contact: Medicine, OPEN, received ten days ago, so overdue
//   CP-C  recorded in person by the front office: Emergency Medicine, REPLIED by its head of department
//   CP-D  recorded by the OPD nurse: Medicine, CLOSED and UPHELD (replied by the head of department, then closed)
//   CP-E  a paper low score the patient did not want contact about: Medicine, CLOSED by the head of department without a reply
//   CP-F  recorded by the front office, then WITHDRAWN by the quality team
//   CP-G  recorded by the front office for Orthopaedics, which has no head of department: its alert went straight to the medical superintendent
// A complaint a response opens is made by his_feedback_submit (patient page) or enterPaper; the alert of a patient-page complaint is raised by the intake job's own handler (clock set to the
// complaint's day); the alert of every other complaint by the service that made it. Complaints are found by their text and department, responses by their answers (channel, overall, aspects, comment),
// so a second run, a run on a later day and a run on the last day of a month add nothing; an answer whose visit has left the slip window is skipped with a reason.
//
// One open slip: a link for a completed visit, made through makeLink as the front office. Its address is returned (openSlipUrl) so the demo can open the patient page; the seed prints it to the terminal
// once and never writes it anywhere. Only the token's hash is stored, so a later run cannot show it again: it makes a new slip only when no open one is left.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { addDays } from "@his/shared/dates";
import { closeRequest, recordRequest, replyRequest, withdrawRequest } from "@his/shared/contracts/complaints";
import { linkRequest, paperRequest } from "@his/shared/contracts/feedback";
import { SLIP_END_KINDS, slipRefusal } from "@his/shared/feedback-rules";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { close as closeComplaint, record as recordComplaint, reply as replyToComplaint, withdraw as withdrawComplaint, RECORD_SCOPE } from "../features/complaints/complaints.service.js";
import { complaintIntakeJob } from "../features/complaints/complaints.job.js";
import { LINK_SCOPE, PAPER_SCOPE, enterPaper, makeLink } from "../features/feedback/feedback.service.js";

const PEOPLE = {
  front: "kavita.rawat",
  desk: "manoj.rautela",
  nurse: "sarita.uniyal",
  headMedicine: "surendra.panwar",
  headEmergency: "ashutosh.nainwal",
  quality: "garima.rana",
};
const DOCTORS = { anil: "EMP-1003", priya: "EMP-1012", rajesh: "EMP-1013" };
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const RESPONSE_KEYS = ["R-ANIL-1", "R-ANIL-2", "R-ANIL-3", "R-ANIL-4", "R-ANIL-5", "R-ANIL-6", "R-ANIL-7", "R-PRIYA-1", "R-PRIYA-2", "R-PRIYA-3", "R-PRIYA-4", "R-PRIYA-5", "R-PRIYA-6", "R-RAJESH-1", "R-CARDIO-1", "R-CARDIO-2", "R-CARDIO-3", "R-STAY-1", "R-STAY-2", "R-STAY-3", "R-STAY-4"];
export const FEEDBACK_CASES = Object.freeze([...RESPONSE_KEYS, "CP-A", "CP-B", "CP-C", "CP-D", "CP-E", "CP-F", "CP-G", "OPEN-SLIP"]);

// Aspects: OPD [doctorCare, waitingTime, frontDesk, cleanliness]; stay [doctorCare, nursingCare, food, cleanliness, billingDischarge]. Every (channel, overall, aspects, comment) is unique: it is how a response is found again.
const OPD = (a) => ({ doctorCare: a[0], waitingTime: a[1], frontDesk: a[2], cleanliness: a[3] });
const STAY = (a) => ({ doctorCare: a[0], nursingCare: a[1], food: a[2], cleanliness: a[3], billingDischarge: a[4] });
const RESPONSES = [
  { key: "R-ANIL-1", doctor: "anil", channel: "ONLINE", overall: 5, aspects: OPD([5, 5, 4, 5]), comment: "The doctor listened carefully and explained the medicines in simple words.", days: 1 },
  { key: "R-ANIL-2", doctor: "anil", channel: "PAPER", overall: 4, aspects: OPD([5, 3, 4, 4]), comment: "Waited more than an hour before my turn.", days: 4 },
  { key: "R-ANIL-3", doctor: "anil", channel: "ONLINE", overall: 5, aspects: OPD([5, 4, 5, 5]), comment: null, days: 9 },
  { key: "R-ANIL-4", doctor: "anil", channel: "PAPER", overall: 3, aspects: OPD([3, 2, 3, 4]), comment: "Registration was slow and the queue was not clear.", days: 15 },
  { key: "R-ANIL-5", doctor: "anil", channel: "ONLINE", overall: 4, aspects: OPD([4, 4, 4, 5]), comment: null, days: 22 },
  { key: "R-ANIL-6", doctor: "anil", channel: "PAPER", overall: 5, aspects: OPD([5, 4, 5, 5]), comment: "Clean waiting area and polite staff.", days: 31 },
  { key: "R-ANIL-7", doctor: "anil", channel: "ONLINE", overall: 4, aspects: OPD([4, 3, 4, 4]), comment: "Good consultation, but the fee counter was crowded.", days: 44 },
  { key: "R-PRIYA-1", doctor: "priya", channel: "PAPER", overall: 5, aspects: OPD([5, 5, 5, 5]), comment: null, days: 2 },
  { key: "R-PRIYA-2", doctor: "priya", channel: "ONLINE", overall: 4, aspects: OPD([4, 4, 3, 4]), comment: "Short wait and a clear explanation.", days: 6 },
  { key: "R-PRIYA-3", doctor: "priya", channel: "PAPER", overall: 4, aspects: OPD([4, 5, 4, 4]), comment: null, days: 12 },
  { key: "R-PRIYA-4", doctor: "priya", channel: "ONLINE", overall: 3, aspects: OPD([3, 3, 2, 4]), comment: "The waiting time was long for a booked visit.", days: 19 },
  { key: "R-PRIYA-5", doctor: "priya", channel: "PAPER", overall: 5, aspects: OPD([5, 5, 4, 5]), comment: "Very kind doctor.", days: 27 },
  { key: "R-PRIYA-6", doctor: "priya", channel: "ONLINE", overall: 4, aspects: OPD([4, 4, 4, 4]), comment: null, days: 38 },
  { key: "R-RAJESH-1", doctor: "rajesh", channel: "PAPER", overall: 4, aspects: OPD([4, 3, 4, 5]), comment: "The X-ray slip was explained clearly.", days: 3 },
  // Filed under Cardiology (planted): the visit is the Medicine one it was answered on.
  { key: "R-CARDIO-1", doctor: "anil", channel: "PAPER", overall: 4, aspects: OPD([4, 4, 5, 4]), comment: "The consultation was thorough.", days: 8, filedUnder: "CARDIOLOGY" },
  { key: "R-CARDIO-2", doctor: "anil", channel: "ONLINE", overall: 5, aspects: OPD([5, 4, 4, 5]), comment: null, days: 20, filedUnder: "CARDIOLOGY" },
  { key: "R-CARDIO-3", doctor: "anil", channel: "PAPER", overall: 3, aspects: OPD([4, 2, 3, 3]), comment: "No seat was free in the waiting area.", days: 52, filedUnder: "CARDIOLOGY" },
  { key: "R-STAY-1", stay: true, channel: "PAPER", overall: 4, aspects: STAY([4, 5, 3, 4, 3]), comment: "The nurses were caring; the food was cold.", days: 0 },
  { key: "R-STAY-2", stay: true, channel: "ONLINE", overall: 5, aspects: STAY([5, 5, 4, 5, 4]), comment: null, days: 1 },
  { key: "R-STAY-3", stay: true, channel: "PAPER", overall: 3, aspects: STAY([3, 4, 2, 3, 2]), comment: "The discharge bill took a long time to prepare.", days: 2 },
  { key: "R-STAY-4", stay: true, channel: "ONLINE", overall: 4, aspects: STAY([4, 4, 4, 4, 5]), comment: null, days: 3 },
];
// The answers that open a complaint (a score of 2 or less, or the box ticked), each a case of its own.
const COMPLAINT_RESPONSES = {
  "CP-A": { doctor: "anil", channel: "ONLINE", overall: 3, aspects: OPD([3, 2, 3, 3]), comment: "The nurse at the front desk spoke rudely when I asked about my turn.", wantsContact: true, complaint: true, complaintText: "The nurse at the front desk spoke rudely when I asked about my turn and did not say how long the wait would be.", days: 0, department: "MEDICINE" },
  "CP-B": { doctor: "priya", channel: "ONLINE", overall: 2, aspects: OPD([2, 1, 2, 3]), comment: "Waited three hours and nobody told us why the doctor was late.", wantsContact: true, complaint: false, complaintText: null, days: 10, department: "MEDICINE" },
  "CP-E": { doctor: "anil", channel: "PAPER", overall: 1, aspects: OPD([1, 2, 1, 2]), comment: "Left without being seen as the doctor was not available.", wantsContact: false, complaint: false, complaintText: null, days: 0, department: "MEDICINE" },
};
const RECORDED = {
  "CP-C": { by: "front", department: "EMERGENCY", category: "WAITING", receivedVia: "IN_PERSON", wantsContact: true, text: "A relative waited forty minutes in the emergency corridor before anyone looked at a patient with chest pain.", patient: 0 },
  "CP-D": { by: "nurse", department: "MEDICINE", category: "CLEANLINESS", receivedVia: "PHONE", wantsContact: true, text: "The toilet next to the medicine OPD had no water or soap through the whole morning.", patient: 1 },
  "CP-F": { by: "front", department: "MEDICINE", category: "BILLING", receivedVia: "IN_PERSON", wantsContact: true, text: "The consultation fee was charged twice at the counter; the visitor withdrew it after the cashier explained.", patient: 2 },
  "CP-G": { by: "front", department: "ORTHOPAEDICS", category: "DOCTOR", receivedVia: "LETTER", wantsContact: true, text: "A letter says the follow-up visit after the fracture was too short for the questions of the family.", patient: null },
};
const REPLY_C = "The head of department spoke to the family on the phone, apologised and has asked the emergency desk to look at patients with chest pain at once.";
const REPLY_D = "The housekeeping supervisor was told the same day; the toilet was cleaned and stocked, and a check is added to the morning round of the OPD.";
const CLOSE_D = "The complaint is right. Water and soap were restocked and the morning round now checks the OPD toilet.";
const CLOSE_E = "The doctor was called to an emergency and the patient was not told. The OPD desk now tells the queue when a doctor is delayed.";
const WITHDRAW_F = "The visitor came back and said the second charge was a display of the cashier's screen, not a bill.";

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const sha256 = (token) => createHash("sha256").update(token, "utf8").digest();
const noonOf = (day) => new Date(`${day}T12:00:00+05:30`);

async function actorOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user || !user.staffId) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  return { userId: user.id, staffId: user.staffId, ctx: { userId: user.id, sessionId: null, requestId: null }, caller: { userId: user.id, staffId: user.staffId, perms: permissions } };
}

/** Runs `fn(client)` as the database owner with the given guard triggers of `table` off for the statements in `fn` (app.user_id the system user). */
async function planted(env, steps) {
  const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    for (const { table, trigger } of steps.triggers) await client.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    await steps.run(client);
    for (const { table, trigger } of steps.triggers) await client.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

/** Answers a link through his_feedback_submit on its own connection: { complaintNumber }. */
async function submitOnline(connectionString, token, answers) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT his_feedback_submit($1::bytea, $2::jsonb) AS number", [sha256(token), JSON.stringify(answers)]);
    return rows[0].number;
  } finally {
    await client.end();
  }
}

const tokenOf = (url) => url.slice(url.indexOf("#t=") + 3);

/**
 * Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: { key: "created" | "kept" | "skipped: why" }, onlineAs: "his_patient" | "owner" | null, openSlipUrl: string | null }.
 * `config` carries PATIENT_PUBLIC_URL (the slip's address); `env` the connection strings (the owner's and his_patient's).
 */
export async function seedDemoFeedback(prisma, { now = () => new Date(), env = {}, config = {} } = {}) {
  const at = now();
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await actorOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}` };
  }
  const publicUrl = config.PATIENT_PUBLIC_URL ?? env.PATIENT_PUBLIC_URL ?? "http://localhost:5175";
  const canPlant = Boolean(env?.MIGRATION_DATABASE_URL);
  const made = new Set();
  const skipped = new Map();
  const skip = (key, reason) => {
    if (!skipped.has(key)) skipped.set(key, reason);
  };
  const [{ db: dbName, today: dbToday }] = await prisma.$queryRaw`SELECT current_database() AS db, hospital_today()::text AS today`;

  // The connection that answers links: his_patient when its URL is given and points at this very database, else the owner.
  const sameDatabase = async (url) => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      return (await c.query("SELECT current_database() AS db")).rows[0].db === dbName;
    } finally {
      await c.end();
    }
  };
  let onlineUrl = null;
  let onlineAs = null;
  for (const [as, url] of [["his_patient", env.PATIENT_DATABASE_URL], ["owner", env.MIGRATION_DATABASE_URL]]) {
    if (url && (await sameDatabase(url))) {
      onlineUrl = url;
      onlineAs = as;
      break;
    }
  }

  const departments = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM department`).map((d) => [d.code, d.id]));
  const staffIds = new Map();
  for (const [k, no] of Object.entries(DOCTORS)) staffIds.set(k, (await prisma.staff.findUnique({ where: { employeeNo: no }, select: { id: true } }))?.id ?? null);
  const uhids = (await prisma.$queryRaw`SELECT uhid FROM patient WHERE status = 'ACTIVE' AND deceased_at IS NULL ORDER BY uhid LIMIT 3 OFFSET 40`).map((p) => p.uhid);

  // ---- The visits and stays still inside the slip window with no answer and no open link (each used once)
  const visitsOf = async (doctorKey) => {
    const staffId = staffIds.get(doctorKey);
    if (!staffId) return [];
    const rows = await prisma.$queryRaw`
      SELECT e.id::text AS id, e.status::text AS status, e.service_date::text AS "serviceDate" FROM encounter e JOIN patient p ON p.id = e.patient_id
       WHERE e.type = 'OPD' AND e.status = 'COMPLETED' AND e.doctor_staff_id = ${staffId}::uuid AND e.service_date >= hospital_today() - 14 AND p.deceased_at IS NULL AND p.status = 'ACTIVE'
         AND NOT EXISTS (SELECT 1 FROM qa_feedback_response r WHERE r.encounter_id = e.id) AND NOT EXISTS (SELECT 1 FROM qa_feedback_link l WHERE l.encounter_id = e.id AND l.status = 'OPEN')
         AND NOT EXISTS (SELECT 1 FROM lab_critical_entry c WHERE c.encounter_id = e.id) -- the visits of the critical-value alerts (4.31) stay unanswered, for the live slip and paper form of 4.32 (the order of the rest is by random id)
       ORDER BY e.service_date DESC, e.id`;
    return rows.filter((r) => slipRefusal({ kind: "OPD_VISIT", status: r.status, serviceDate: r.serviceDate }, { today: dbToday, answered: false }) === null);
  };
  const staysOf = async () => {
    const rows = await prisma.$queryRaw`
      SELECT a.id::text AS id, a.status::text AS status, ae.kind::text AS "endKind", hospital_date(ae.ended_at)::text AS "endedOn" FROM admission a JOIN admission_end ae ON ae.admission_id = a.id JOIN patient p ON p.id = a.patient_id
       WHERE a.status = 'ENDED' AND ae.kind::text = ANY(${[...SLIP_END_KINDS]}::text[]) AND hospital_date(ae.ended_at) >= hospital_today() - 14 AND p.deceased_at IS NULL AND p.status = 'ACTIVE'
         AND NOT EXISTS (SELECT 1 FROM qa_feedback_response r WHERE r.admission_id = a.id) AND NOT EXISTS (SELECT 1 FROM qa_feedback_link l WHERE l.admission_id = a.id AND l.status = 'OPEN')
       ORDER BY ae.ended_at DESC, a.id`;
    return rows.filter((r) => slipRefusal({ kind: "DISCHARGE", status: r.status, endKind: r.endKind, endedOn: r.endedOn }, { today: dbToday, answered: false }) === null);
  };
  const pools = { anil: await visitsOf("anil"), priya: await visitsOf("priya"), rajesh: await visitsOf("rajesh"), stay: await staysOf() };
  const take = (spec) => pools[spec.stay ? "stay" : spec.doctor].shift() ?? null;

  const aspectColumns = (kind, a) => (kind === "OPD" ? [a.doctorCare, a.waitingTime, a.frontDesk, a.cleanliness, null, null, null] : [a.doctorCare, null, null, a.cleanliness, a.nursingCare, a.food, a.billingDischarge]);
  const findResponse = async (spec) => {
    const [dc, wt, fd, cl, nc, fo, bd] = aspectColumns(spec.stay ? "STAY" : "OPD", spec.aspects);
    return (
      (await prisma.$queryRaw`
        SELECT r.id::text AS id, r.link_id::text AS "linkId" FROM qa_feedback_response r
         WHERE r.channel = ${spec.channel} AND r.overall = ${spec.overall} AND r.comment IS NOT DISTINCT FROM ${spec.comment ?? null}
           AND r.doctor_care IS NOT DISTINCT FROM ${dc ?? null}::smallint AND r.waiting_time IS NOT DISTINCT FROM ${wt ?? null}::smallint AND r.front_desk IS NOT DISTINCT FROM ${fd ?? null}::smallint
           AND r.cleanliness IS NOT DISTINCT FROM ${cl ?? null}::smallint AND r.nursing_care IS NOT DISTINCT FROM ${nc ?? null}::smallint AND r.food IS NOT DISTINCT FROM ${fo ?? null}::smallint
           AND r.billing_discharge IS NOT DISTINCT FROM ${bd ?? null}::smallint
         LIMIT 1`)[0] ?? null
    );
  };

  /** Makes one response on the next source of its pool: the service call, then the planted days. Returns the response id, or null when it could not be made (skipped with its reason). */
  const makeResponse = async (key, spec) => {
    const source = take(spec);
    if (!source) {
      skip(key, "NO_VISIT_IN_THE_SLIP_WINDOW");
      return null;
    }
    const slip = spec.stay ? people.desk : people.front;
    const body = { source: spec.stay ? { kind: "DISCHARGE", admissionId: source.id } : { kind: "OPD_VISIT", encounterId: source.id } };
    const answers = { overall: spec.overall, aspects: spec.aspects, comment: spec.comment ?? null, wantsContact: spec.wantsContact === true, complaint: spec.complaint === true, complaintText: spec.complaintText ?? null };
    let linkId = null;
    try {
      if (spec.channel === "ONLINE") {
        const { link } = await makeLink({ prisma, ctx: slip.ctx, caller: slip.caller, idem: idemOf(LINK_SCOPE, body), body: linkRequest.parse(body), config: { PATIENT_PUBLIC_URL: publicUrl } });
        linkId = link.linkId;
        await submitOnline(onlineUrl, tokenOf(link.url), answers);
      } else {
        const paper = paperRequest.parse({ ...body, answers, receivedOn: dbToday });
        const out = await enterPaper({ prisma, ctx: slip.ctx, caller: slip.caller, idem: idemOf(PAPER_SCOPE, paper), body: paper, now: at });
        if (out.paper.complaintNumber === null && spec.overall <= 2) throw new Error("a low score opened no complaint");
      }
    } catch (err) {
      if (err instanceof HttpProblem) {
        skip(key, err.code ?? "REFUSED");
        return null;
      }
      throw err;
    }
    const [row] = spec.stay
      ? await prisma.$queryRaw`SELECT r.id::text AS id, r.service_date::text AS "serviceDate" FROM qa_feedback_response r WHERE r.admission_id = ${source.id}::uuid`
      : await prisma.$queryRaw`SELECT r.id::text AS id, r.service_date::text AS "serviceDate" FROM qa_feedback_response r WHERE r.encounter_id = ${source.id}::uuid`;
    return { id: row.id, linkId, serviceDate: row.serviceDate };
  };

  /** Plants the response's day (and its link's, and its complaint's received and due dates): never before a stay's own date. */
  const plant = async (made1, spec) => {
    let day = addDays(dbToday, -spec.days);
    if (spec.stay && day < made1.serviceDate) day = made1.serviceDate;
    const filed = spec.filedUnder ? departments.get(spec.filedUnder) : null;
    await planted(env, {
      triggers: [
        { table: "qa_feedback_response", trigger: "qa_feedback_response_guard" },
        { table: "qa_feedback_link", trigger: "qa_feedback_link_guard" },
        { table: "qa_complaint", trigger: "qa_complaint_guard" },
      ],
      run: async (c) => {
        const stamp = noonOf(day);
        await c.query(
          `UPDATE qa_feedback_response SET received_on = $2::date, created_at = $3, department_id = COALESCE($4::uuid, department_id), service_date = CASE WHEN kind = 'OPD_VISIT' THEN $2::date ELSE service_date END WHERE id = $1::uuid`,
          [made1.id, day, stamp, filed],
        );
        if (made1.linkId) await c.query("UPDATE qa_feedback_link SET made_at = $2, used_at = $2, expires_on = $3::date, service_date = CASE WHEN kind = 'OPD_VISIT' THEN $4::date ELSE service_date END WHERE id = $1::uuid", [made1.linkId, stamp, addDays(day, 14), day]);
        // A complaint of the response is received that day and due seven days later (a complaint of a score the same day is left as it is).
        await c.query("UPDATE qa_complaint SET received_on = $2::date, reply_due_on = $2::date + 7, created_at = $3 WHERE response_id = $1::uuid", [made1.id, day, stamp]);
      },
    });
  };

  // ---- Intake job's handler: raises the alert of every patient-page complaint that has none, at the clock given
  const intake = (clock) => {
    const job = complaintIntakeJob();
    return job.handler({ date: dbToday, logger: QUIET, prisma, now: () => clock, checkpoint: async () => {}, withTx: (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn, { timeoutMs: 60_000 }) });
  };

  // ================= Responses =================
  const preparedFor = (spec) => {
    if (!canPlant) return "NO_OWNER_CONNECTION";
    if (spec.channel === "ONLINE" && !onlineUrl) return "NO_PATIENT_CONNECTION";
    if (spec.filedUnder && !departments.get(spec.filedUnder)) return `NO_DEPARTMENT_${spec.filedUnder}`;
    return null;
  };
  for (const spec of RESPONSES) {
    if (await findResponse(spec)) continue;
    const missing = preparedFor(spec);
    if (missing) {
      skip(spec.key, missing);
      continue;
    }
    const done = await makeResponse(spec.key, spec);
    if (done) {
      await plant(done, spec);
      made.add(spec.key);
    }
  }

  // ================= Complaints from a response =================
  const complaintOfResponse = async (spec) => {
    const found = await findResponse(spec);
    if (!found) return null;
    return (await prisma.$queryRaw`SELECT c.id::text AS id, c.status, c.version FROM qa_complaint c WHERE c.response_id = ${found.id}::uuid`)[0] ?? null;
  };
  for (const key of ["CP-A", "CP-B", "CP-E"]) {
    const spec = { ...COMPLAINT_RESPONSES[key], key };
    if (!(await findResponse(spec))) {
      // CP-E is a paper form: it needs no connection and no planted day (it is received today); the online cases need both.
      const missing = key === "CP-E" ? null : preparedFor(spec);
      if (missing) skip(key, missing);
      else {
        const done = await makeResponse(key, spec);
        if (done) {
          if (spec.days > 0) await plant(done, spec);
          made.add(key);
          if (spec.channel === "ONLINE") {
            // Alert of the patient-page complaint: the job's own handler, at the complaint's day (an instant in the past).
            const clock = spec.days > 0 ? noonOf(addDays(dbToday, -spec.days)) : at;
            await intake(clock);
          }
        }
      }
    }
  }
  // CP-E: the head of Medicine closes it without a reply (the patient did not want one).
  {
    const c = await complaintOfResponse({ ...COMPLAINT_RESPONSES["CP-E"], key: "CP-E" });
    if (c && c.status === "OPEN") {
      const body = closeRequest.parse({ version: c.version, outcome: "NOT_UPHELD", note: CLOSE_E });
      await closeComplaint({ prisma, ctx: people.headMedicine.ctx, caller: people.headMedicine.caller, id: c.id, body, now: at });
      made.add("CP-E");
    }
  }

  // ================= Recorded complaints =================
  const recordedRow = async (spec) =>
    (await prisma.$queryRaw`SELECT c.id::text AS id, c.status, c.version FROM qa_complaint c WHERE c.source = 'RECORDED' AND c.text = ${spec.text} AND c.category = ${spec.category}`)[0] ?? null;
  for (const [key, spec] of Object.entries(RECORDED)) {
    let row = await recordedRow(spec);
    const departmentId = departments.get(spec.department);
    if (!row) {
      if (!departmentId) {
        skip(key, `NO_DEPARTMENT_${spec.department}`);
        continue;
      }
      const body = recordRequest.parse({
        departmentId,
        uhid: spec.patient === null ? null : (uhids[spec.patient] ?? null),
        source: null,
        category: spec.category,
        receivedVia: spec.receivedVia,
        receivedOn: null,
        text: spec.text,
        wantsContact: spec.wantsContact,
        contactNumber: null,
      });
      const who = people[spec.by];
      await recordComplaint({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(RECORD_SCOPE, body), body, now: at });
      made.add(key);
      row = await recordedRow(spec);
    }
    const step = async (actor, fn, body, extra = {}) => {
      await fn({ prisma, ctx: actor.ctx, caller: actor.caller, id: row.id, body, now: at, ...extra });
      made.add(key);
      row = await recordedRow(spec);
    };
    if (key === "CP-C" && row.status === "OPEN") await step(people.headEmergency, replyToComplaint, replyRequest.parse({ version: row.version, method: "PHONE", text: REPLY_C }));
    if (key === "CP-D") {
      if (row.status === "OPEN") await step(people.headMedicine, replyToComplaint, replyRequest.parse({ version: row.version, method: "PHONE", text: REPLY_D }));
      if (row.status === "REPLIED") await step(people.headMedicine, closeComplaint, closeRequest.parse({ version: row.version, outcome: "UPHELD", note: CLOSE_D }));
    }
    if (key === "CP-F" && (row.status === "OPEN" || row.status === "REPLIED")) await step(people.quality, withdrawComplaint, withdrawRequest.parse({ version: row.version, reason: WITHDRAW_F }));
  }

  // ================= The open slip =================
  let openSlipUrl = null;
  {
    const [open] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM qa_feedback_link WHERE status = 'OPEN' AND expires_on >= hospital_today()`;
    if (open.n === 0) {
      const source = pools.anil.shift() ?? pools.priya.shift() ?? null;
      if (!source) skip("OPEN-SLIP", "NO_VISIT_IN_THE_SLIP_WINDOW");
      else {
        const body = linkRequest.parse({ source: { kind: "OPD_VISIT", encounterId: source.id } });
        try {
          const { link } = await makeLink({ prisma, ctx: people.front.ctx, caller: people.front.caller, idem: idemOf(LINK_SCOPE, body), body, config: { PATIENT_PUBLIC_URL: publicUrl } });
          openSlipUrl = link.url;
          made.add("OPEN-SLIP");
        } catch (err) {
          if (!(err instanceof HttpProblem)) throw err;
          skip("OPEN-SLIP", err.code ?? "REFUSED");
        }
      }
    }
  }

  // Any patient-page complaint left without its alert (a run stopped half-way) gets it now.
  await intake(at);

  const cases = {};
  for (const key of FEEDBACK_CASES) cases[key] = skipped.has(key) ? `skipped: ${skipped.get(key)}` : made.has(key) ? "created" : "kept";
  return { skipped: false, cases, onlineAs, openSlipUrl };
}
