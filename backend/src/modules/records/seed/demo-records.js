// The medical records cases MR-A to MR-G and the releases of copies for his_dev (slice 26, E13). Only the demo seed (src/demo-seed.js) calls this, after the stays are
// ended (inpatient/seed/demo-record-stays.js made them through the real services; this finds them by their request note). Everything here goes through the real records
// services as the people the workflow names: the officer receives the file, ticks the paper, accepts what cannot be fixed as missing, codes and closes; the second
// officer or the medical superintendent decides a release. Without the owner connection nothing of the stays exists, so this skips with a reason. Re-runs add nothing:
// each case is found by the state of its record, each release by its purpose.
//
//   MR-A  complete once the file is in; nothing coded (the officer to code and close).
//   MR-B  the doctor's round note and the file are missing; ended 9 days ago, so overdue.
//   MR-C  a death whose summary was never signed (to accept as missing); an underlying cause of death to code.
//   MR-D  an injury admitted from an emergency case marked MLC, discharged; the coding is saved as a draft with no external cause yet; a police requisition waits for the MS.
//   MR-E  closed (coded with a procedure, retention set) with a blood count amended after the closure (Changed after closure).
//   MR-F  closed, and a reopening proposal waits for the medical superintendent.
//   MR-G  closed, and past its retention date (Due for review).
//   Releases: the patient's own copy waiting (MR-A), an insurer request approved and waiting to be released (MR-E), one released (MR-F), one refused (MR-G), the police
//   requisition waiting for the medical superintendent (MR-D).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { addDays, hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ACCEPT_SCOPE, REOPEN_SCOPE, acceptMissing, closeChart, getChart, proposeReopen, receiveFile, saveCoding, tickManual } from "../features/charts/charts.service.js";
import { reopenKind } from "../features/charts/reopen.kind.js";
import { releaseKind } from "../features/releases/release.kind.js";
import { RELEASE_SCOPE, createRelease, recordRelease } from "../features/releases/releases.service.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const USERS = { officer: "sarika.pundir", officer2: "rekha.bhandari", ms: "mahesh.dangwal", labUser: "shalini.raturi" };
const CASE_KEYS = ["MR-A", "MR-B", "MR-C", "MR-D", "MR-E", "MR-F", "MR-G"];
const PURPOSES = Object.freeze({
  own: "Own copy of the discharge summary for the family doctor",
  insurer: "Claim processing: the insurer asked for the records of the stay",
  released: "Own copy of the full file to take to another hospital",
  refused: "A relative asked for the lab reports of the stay",
  police: "Investigation of a road accident: the police asked for the medical records",
});
const now = () => new Date();

/**
 * requests: [{ key, note }] (MR-A to MR-G, the notes of their admission requests). labAmend: the lab seed's amendment of a released ward report.
 * Returns { skipped: true, reason } or { skipped: false, cases: [{ key, skipped, reason?, state }], releases: [{ purpose, status }] }.
 */
export async function seedDemoRecords(prisma, { now: clock = () => new Date(), env = {}, requests, labAmend = null } = {}) {
  if (!Array.isArray(requests)) throw new TypeError("seedDemoRecords needs the requests: seedDemoRecords(prisma, { requests })");
  try {
    return await run(prisma, { clock, env, requests, labAmend });
  } catch (err) {
    if (err?.code && err?.extra) throw new Error(`seedDemoRecords stopped: ${err.status} ${err.code} ${err.title} ${JSON.stringify(err.extra.errors ?? err.extra.blockers ?? err.extra.problems ?? [])}`, { cause: err });
    throw err;
  }
}

/** Moves a closed record's retention end into the past (MR-G), as the database owner: the live rules give a date ten years on. Only the date moves. */
async function plantRetention(url, chartId, retainUntil) {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await owner.query("ALTER TABLE mrd_chart DISABLE TRIGGER mrd_chart_guard");
    await owner.query("UPDATE mrd_chart SET retain_until = $2::date WHERE id = $1::uuid", [chartId, retainUntil]);
    await owner.query("SET CONSTRAINTS ALL IMMEDIATE");
    await owner.query("ALTER TABLE mrd_chart ENABLE TRIGGER mrd_chart_guard");
    await owner.query("COMMIT");
  } catch (e) {
    await owner.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await owner.end();
  }
}

async function run(prisma, { clock, env, requests, labAmend }) {
  const url = env.MIGRATION_DATABASE_URL ?? null;
  if (!url) return { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const at0 = clock();
  const today = hospitalDate(at0);
  const found = await prisma.$queryRaw`
    SELECT q.note, a.id::text AS id, a.patient_id::text AS "patientId", a.encounter_id::text AS "encounterId", a.status::text AS status, p.full_name AS "patientName"
      FROM admission a JOIN admission_request q ON q.id = a.admission_request_id JOIN patient p ON p.id = a.patient_id WHERE q.note = ANY(${requests.map((r) => r.note)}::text[])`;
  const stayOf = new Map(requests.map((r) => [r.key, found.find((f) => f.note === r.note) ?? null]));
  if (CASE_KEYS.some((k) => !stayOf.get(k) || stayOf.get(k).status !== "ENDED")) return { skipped: true, reason: "NO_ENDED_STAYS" };

  const people = {};
  for (const [key, username] of Object.entries(USERS)) {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) return { skipped: true, reason: "NO_DEMO_USER" };
    const perms = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at0));
    people[key] = { userId: u.id, staffId: u.staffId, ctx: { userId: u.id, sessionId: null, requestId: null }, caller: { userId: u.id, staffId: u.staffId, perms }, permissions: perms };
  }
  const [{ n: codes }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM icd10_code WHERE code IN ('S06.0', 'J18.9', 'A09.9', 'A97.0') AND active`;
  const [{ n: procs }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM procedure_code WHERE code = 'LOC-NEBULISE' AND active`;
  if (codes < 4 || procs < 1) return { skipped: true, reason: "NO_CODE_LISTS" };

  const approvals = createApprovals();
  approvals.registerKind(reopenKind);
  approvals.registerKind(releaseKind);
  const actorOf = (who) => actorFromAuth({ userId: who.userId, sessionId: null, permissions: who.permissions, reauthAt: at0, authenticatedAt: at0 });
  const as = (who) => ({ prisma, ctx: who.ctx, caller: who.caller, now: now() });
  const O = people.officer;

  const chartOf = async (admissionId) => (await getChart({ ...as(O), admissionId })).chart;
  /** The file received today, the paper ticked, every item that can no longer be fixed accepted as missing (what `accept` lists). */
  const intake = async (admissionId, { accept = false } = {}) => {
    let c = await chartOf(admissionId);
    if (!c.chart.fileReceivedOn) c = (await receiveFile({ ...as(O), admissionId, body: { receivedOn: today, version: c.chart.version } })).chart;
    if (c.completeness.items.some((i) => i.id === "PAPER_FILED" && i.status === "missing")) c = (await tickManual({ ...as(O), admissionId, body: { paperPagesFiled: true, version: c.chart.version } })).chart;
    if (accept) {
      for (const item of c.completeness.items.filter((i) => i.status === "missing" && !i.accepted)) {
        const body = { itemId: item.id, reason: "Accepted as missing: it cannot be written now that the stay has ended", version: c.chart.version };
        c = (await acceptMissing({ ...as(O), idem: idem(ACCEPT_SCOPE, { admissionId, ...body }), admissionId, body })).chart;
      }
    }
    return c;
  };
  const code = async (admissionId, c, coding) => (await saveCoding({ ...as(O), admissionId, body: { principal: null, secondary: [], externalCause: null, underlyingCause: null, procedures: [], ...coding, version: c.chart.version } })).chart;
  const closed = async (admissionId, coding) => {
    let c = await intake(admissionId, { accept: true });
    c = await code(admissionId, c, coding);
    return (await closeChart({ ...as(O), admissionId, body: { version: c.chart.version } })).chart;
  };

  const cases = [];
  const done = (key, skipped, extra) => cases.push({ key, skipped, ...extra });
  const has = async (key) => (await prisma.$queryRaw`SELECT 1 AS one FROM mrd_chart WHERE admission_id = ${stayOf.get(key).id}::uuid`).length > 0;
  const idOf = (key) => stayOf.get(key).id;

  // MR-A: the file in and the paper filed, nothing coded.
  if (await has("MR-A")) done("MR-A", true, { reason: "ALREADY_THERE" });
  else {
    await intake(idOf("MR-A"));
    done("MR-A", false, { state: "OPEN" });
  }
  // MR-B: nothing done: the round note and the file are missing, and the stay is overdue.
  done("MR-B", true, { reason: "LEFT_TO_DO" });
  // MR-C: the file in and the paper filed; the death summary is still missing.
  if (await has("MR-C")) done("MR-C", true, { reason: "ALREADY_THERE" });
  else {
    await intake(idOf("MR-C"));
    done("MR-C", false, { state: "OPEN" });
  }
  // MR-D: the file in; a draft coding with the head injury but no external cause yet.
  if (await has("MR-D")) done("MR-D", true, { reason: "ALREADY_THERE" });
  else {
    const c = await intake(idOf("MR-D"));
    await code(idOf("MR-D"), c, { principal: "S06.0" });
    done("MR-D", false, { state: "OPEN" });
  }
  // MR-E: closed with a procedure, then the blood count amended (the pathologist).
  if (await has("MR-E")) done("MR-E", true, { reason: "ALREADY_THERE" });
  else {
    await closed(idOf("MR-E"), { principal: "J18.9", procedures: [{ code: "LOC-NEBULISE", doneOn: today, otCaseId: null }] });
    const [item] = await prisma.$queryRaw`SELECT r.order_item_id::text AS id FROM lab_result r JOIN clinical_order_item i ON i.id = r.order_item_id WHERE i.encounter_id = ${stayOf.get("MR-E").encounterId}::uuid AND r.status = 'RELEASED' LIMIT 1`;
    if (labAmend && item) await labAmend(prisma, { now: () => now(), itemId: item.id });
    done("MR-E", false, { state: "CLOSED" });
  }
  // MR-F: closed, then a reopening proposal for the medical superintendent.
  if (await has("MR-F")) done("MR-F", true, { reason: "ALREADY_THERE" });
  else {
    const c = await closed(idOf("MR-F"), { principal: "A97.0" });
    const body = { reason: "The discharge diagnosis was coded from an early note; the final summary names a different cause", version: c.chart.version };
    await proposeReopen({ ...as(O), idem: idem(REOPEN_SCOPE, { admissionId: idOf("MR-F"), ...body }), admissionId: idOf("MR-F"), body, approvals });
    done("MR-F", false, { state: "CLOSED" });
  }
  // MR-G: closed, then its retention end moved into the past (the live rules give ten years on).
  if (await has("MR-G")) done("MR-G", true, { reason: "ALREADY_THERE" });
  else {
    await closed(idOf("MR-G"), { principal: "A09.9" });
    const [chart] = await prisma.$queryRaw`SELECT id::text AS id FROM mrd_chart WHERE admission_id = ${idOf("MR-G")}::uuid`;
    await plantRetention(url, chart.id, addDays(today, -20));
    done("MR-G", false, { state: "CLOSED" });
  }

  // ---- The releases of copies
  const releases = [];
  const decided = async (purpose, who, action, note) => {
    const [r] = await prisma.$queryRaw`SELECT id::text AS id, approval_request_id::text AS "approvalId", version FROM record_release WHERE purpose = ${purpose}`;
    const [q] = await prisma.$queryRaw`SELECT payload_hash AS hash FROM approval_request WHERE id = ${r.approvalId}::uuid`;
    await approvals.decide({ prisma, actor: actorOf(who), id: r.approvalId, action, note, expectedPayloadHash: q.hash, now: now() });
  };
  const request = async (purpose, key, body) => {
    const [have] = await prisma.$queryRaw`SELECT status FROM record_release WHERE purpose = ${purpose}`;
    if (have) {
      releases.push({ purpose, skipped: true, status: have.status });
      return false;
    }
    const stay = stayOf.get(key);
    const evidence = { reference: null, date: null, authority: null, officer: null, ...body.evidence };
    const full = { patientId: stay.patientId, items: [{ admissionId: stay.id, documents: body.documents }], requesterKind: body.requesterKind, requesterName: body.requesterName ?? stay.patientName, relation: body.relation ?? null, idProof: body.idProof ?? null, purpose, legalBasis: body.legalBasis, evidence };
    await createRelease({ ...as(O), idem: idem(RELEASE_SCOPE, full), body: full, approvals });
    return true;
  };
  const statusOf = async (purpose) => (await prisma.$queryRaw`SELECT status FROM record_release WHERE purpose = ${purpose}`)[0]?.status ?? null;
  const aadhaar = (last4) => ({ type: "AADHAAR", last4 });

  // the patient's own copy, waiting for approval
  await request(PURPOSES.own, "MR-A", { requesterKind: "PATIENT", legalBasis: "PATIENT_REQUEST", idProof: aadhaar("4821"), documents: ["DISCHARGE_SUMMARY"] });
  // an insurer's request, approved by the second officer and waiting to be released
  if (await request(PURPOSES.insurer, "MR-E", { requesterKind: "INSURER", requesterName: "Alaknanda Health Insurance, claims desk", legalBasis: "PATIENT_CONSENT", evidence: { reference: "Consent form CL-2291", date: today }, documents: ["DISCHARGE_SUMMARY", "LAB_REPORTS"] })) {
    await decided(PURPOSES.insurer, people.officer2, "approve");
  }
  // a patient's own copy: approved, then released in person against the same ID proof
  if (await request(PURPOSES.released, "MR-F", { requesterKind: "PATIENT", legalBasis: "PATIENT_REQUEST", idProof: aadhaar("7712"), documents: ["FULL_FILE"] })) {
    await decided(PURPOSES.released, people.officer2, "approve");
    const [r] = await prisma.$queryRaw`SELECT id::text AS id, version FROM record_release WHERE purpose = ${PURPOSES.released}`;
    await recordRelease({ ...as(O), id: r.id, body: { mode: "IN_PERSON", copies: 1, receivedBy: stayOf.get("MR-F").patientName, receivedIdProof: aadhaar("7712"), version: r.version } });
  }
  // a relative's request refused for want of the patient's consent
  if (await request(PURPOSES.refused, "MR-G", { requesterKind: "RELATIVE", requesterName: "Rajendra Singh Negi", relation: "BROTHER", legalBasis: "PATIENT_CONSENT", idProof: aadhaar("5530"), evidence: { reference: "Consent letter without a signature", date: addDays(today, -3) }, documents: ["LAB_REPORTS"] })) {
    await decided(PURPOSES.refused, people.officer2, "reject", "The patient's signed consent is not attached; ask the patient to sign it");
  }
  // the police requisition for a medico-legal stay waits for the medical superintendent
  await request(PURPOSES.police, "MR-D", {
    requesterKind: "POLICE",
    requesterName: "Sub-Inspector Anita Rana",
    legalBasis: "POLICE_REQUISITION",
    evidence: { reference: "REQ-118", date: addDays(today, -1), authority: "Thana Patel Nagar, Dehradun", officer: "Sub-Inspector Anita Rana" },
    documents: ["DISCHARGE_SUMMARY", "LAB_REPORTS"],
  });
  for (const purpose of Object.values(PURPOSES)) {
    const status = await statusOf(purpose);
    if (!releases.some((r) => r.purpose === purpose)) releases.push({ purpose, skipped: false, status });
  }
  return { skipped: false, cases, releases };
}
