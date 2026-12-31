// Demo patient merges for his_dev (slice 15, PM11). Only the demo seed (src/demo-seed.js) calls this, after the emergency cases and the
// people. Everything goes through the real services as the named people: the proposer is the front office (Kavita Rawat) or the emergency
// desk (Himani Pokhriyal), the second person is the medical records officer (Sarika Pundir), through a private approvals engine's decide().
// The merged pairs are the registers' planted near-duplicates (the same person registered twice), taken among patients with no visit today.
//
//   1  an unknown woman (emergency case M, her existing UHID noted on the case): the desk proposes the merge from the case; it waits for the officer
//   2  two registrations of one person, one holding an old hospital number and an allergy: merged, the rows moved to the survivor
//   3  two registrations of one person, proposed and approved, then reversed (the officer approves the reversal)
//   4  two registrations of one person proposed and rejected by the officer
//   5  a pair proposed by the front office and still waiting for the officer
//   6  the unknown man of emergency case A (the 108 ambulance; an MLC) identified as a man already registered: his allergy is recorded, the desk
//      proposes the merge, the officer approves it: the survivor's page then shows the emergency case and its MLC, with the allergy moved
// Re-runs add nothing: nothing is added when any merge proposal exists.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { addAllergy } from "../features/allergies/allergies.service.js";
import { findClashes } from "../features/merge/merge.clashes.js";
import { mergeKind, unmergeKind } from "../features/merge/merge.kinds.js";
import { lockPatientRows } from "../features/merge/merge.repo.js";
import { MERGE_SCOPE, UNMERGE_SCOPE, proposeMerge, proposeReversal } from "../features/merge/merge.service.js";
import { WARNING_CLASH_CODES } from "@his/shared/contracts/patient-merge";

/** The allergies of the merge cases (see SAMPLE_ALLERGIES in demo-patients.js: none may match a medicine the seeds order without a reason). */
export const MERGE_ALLERGIES = Object.freeze([
  Object.freeze({ substance: "Sulfonamides", reaction: "Rash", severity: "MODERATE" }),
  Object.freeze({ substance: "Penicillin", reaction: "Hives", severity: "SEVERE" }),
]);

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** Seeds them. Returns { skipped: true } or { skipped: false, merges: [{ key, state }] }. */
export async function seedDemoMerges(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM patient_merge_proposal`;
  if (n > 0) return { skipped: true };

  const approvals = createApprovals();
  approvals.registerKind(mergeKind);
  approvals.registerKind(unmergeKind);
  approvals.module();

  const person = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
    return { ctx: { userId: u.id, sessionId: null, requestId: null }, actor: actorFromAuth({ userId: u.id, sessionId: null, permissions, reauthAt: at, authenticatedAt: at }) };
  };
  const [front, desk, officer] = [await person("kavita.rawat"), await person("himani.pokhriyal"), await person("sarika.pundir")];

  const versionOf = async (id) => (await prisma.$queryRaw`SELECT version FROM patient WHERE id = ${id}::uuid`)[0].version;
  const propose = async (who, survivorId, mergedId, reason) => {
    // Every warning shown is ticked, as a proposer who looked at the two records would.
    const clashes = await prisma.$transaction(async (tx) => {
      const rows = await lockPatientRows(tx, [survivorId, mergedId]);
      return findClashes(tx, { survivor: rows.get(survivorId), merged: rows.get(mergedId) });
    });
    if (clashes.some((c) => c.blocking)) return null;
    const body = {
      survivorId, mergedId, survivorVersion: await versionOf(survivorId), mergedVersion: await versionOf(mergedId), reason,
      acknowledgedWarnings: WARNING_CLASH_CODES.filter((code) => clashes.some((c) => c.code === code)),
    };
    const out = await proposeMerge({ prisma, ctx: who.ctx, idem: idem(MERGE_SCOPE, body), approvals, body });
    return out.requestId;
  };
  const hashOf = async (id) => (await prisma.approvalRequest.findUniqueOrThrow({ where: { id }, select: { payloadHash: true } })).payloadHash;
  const approve = async (id) => approvals.decide({ prisma, actor: officer.actor, id, action: "approve", expectedPayloadHash: await hashOf(id), now: at });

  // Pairs: the same person registered twice, neither with a visit today, and nothing blocking. Neither may carry an allergy
  // already: the merges below plant their own, and a random patient's planted allergy (SAMPLE_ALLERGIES) would otherwise be moved
  // too on the draws where the name match pairs that patient, so the demo would differ from run to run.
  const pairs = await prisma.$queryRaw`
    SELECT a.id::text AS a, b.id::text AS b FROM patient a JOIN patient b ON b.id > a.id AND b.sex = a.sex AND abs(b.birth_date - a.birth_date) < 365 AND a.name_key % b.name_key
     WHERE a.status = 'ACTIVE' AND b.status = 'ACTIVE' AND NOT a.is_unknown AND NOT b.is_unknown
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id IN (a.id, b.id) AND e.service_date = ${today}::date)
       AND NOT EXISTS (SELECT 1 FROM patient_allergy x WHERE x.patient_id IN (a.id, b.id))
       AND NOT EXISTS (SELECT 1 FROM patient_identifier i JOIN patient_identifier j ON j.kind = i.kind AND j.value <> i.value AND j.revoked_at IS NULL
                        WHERE i.patient_id = a.id AND j.patient_id = b.id AND i.revoked_at IS NULL)
     ORDER BY a.uhid LIMIT 60`;
  const used = new Set();
  const nextPair = () => {
    const i = pairs.findIndex((p) => !used.has(p.a) && !used.has(p.b));
    if (i < 0) return null;
    const [p] = pairs.splice(i, 1);
    used.add(p.a).add(p.b);
    return p;
  };

  const merges = [];
  // 1. The unknown woman of emergency case M: her noted UHID's record is the survivor.
  const [noted] = await prisma.$queryRaw`
    SELECT c.patient_id::text AS unknown, s.id::text AS survivor FROM ed_case c JOIN patient p ON p.id = c.patient_id JOIN patient s ON s.uhid = c.noted_existing_uhid
     WHERE p.is_unknown AND p.status = 'ACTIVE' AND s.status = 'ACTIVE' AND NOT s.is_unknown ORDER BY c.arrived_at DESC LIMIT 1`;
  if (noted) {
    used.add(noted.survivor).add(noted.unknown);
    const id = await propose(desk, noted.survivor, noted.unknown, "Her UHID was found at the desk; this is the same woman as the unknown arrival");
    // Left waiting: the desk proposed it from the case, the officer has not decided yet.
    if (id) merges.push({ key: "noted", state: "waiting" });
  }

  // 2. Merged, with an old hospital number and an allergy moved to the survivor.
  const two = nextPair();
  if (two) {
    const allergy = MERGE_ALLERGIES[0];
    await addAllergy({ prisma, ctx: desk.ctx, idem: idem("patients.allergy_add", { id: two.b, ...allergy }), patientId: two.b, body: allergy });
    const id = await propose(front, two.a, two.b, "Registered twice at two counters; the same person");
    if (id) {
      await approve(id);
      merges.push({ key: "merged", state: "merged" });
    }
  }
  // 3. Merged, then reversed.
  const three = nextPair();
  if (three) {
    const id = await propose(front, three.a, three.b, "Looked like one person; the same name and birth date");
    if (id) {
      await approve(id);
      const [m] = await prisma.$queryRaw`SELECT id::text AS id FROM patient_merge WHERE merged_id = ${three.b}::uuid AND reversed_at IS NULL`;
      const body = { reason: "They are two different people: a mother and daughter with one name" };
      const rev = await proposeReversal({ prisma, ctx: front.ctx, idem: idem(UNMERGE_SCOPE, { mergeId: m.id, ...body }), approvals, mergeId: m.id, body });
      await approve(rev.requestId);
      merges.push({ key: "reversed", state: "reversed" });
    }
  }
  // 4. Rejected.
  const four = nextPair();
  if (four) {
    const id = await propose(front, four.a, four.b, "Possibly the same person");
    if (id) {
      await approvals.decide({ prisma, actor: officer.actor, id, action: "reject", note: "The dates of birth differ in the old register: check the card first", now: at });
      merges.push({ key: "rejected", state: "rejected" });
    }
  }
  // 5. Waiting for the officer.
  const five = nextPair();
  if (five) {
    const id = await propose(front, five.a, five.b, "Same person, registered again after losing the card");
    if (id) merges.push({ key: "waiting", state: "waiting" });
  }
  // 6. The unknown man of emergency case A, merged into a man registered earlier (the case stays open and now belongs to his record).
  const [man] = await prisma.$queryRaw`
    SELECT c.patient_id::text AS unknown FROM ed_case c JOIN patient p ON p.id = c.patient_id
     WHERE p.is_unknown AND p.status = 'ACTIVE' AND p.sex = 'MALE' AND p.id <> ALL(${[...used]}::uuid[]) ORDER BY c.arrived_at LIMIT 1`;
  if (man) {
    const [known] = await prisma.$queryRaw`
      SELECT s.id::text AS id FROM patient s
       WHERE s.status = 'ACTIVE' AND NOT s.is_unknown AND s.sex = 'MALE' AND s.id <> ALL(${[...used]}::uuid[])
         AND s.birth_date BETWEEN ${today}::date - interval '50 years' AND ${today}::date - interval '25 years'
         AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = s.id)
         AND NOT EXISTS (SELECT 1 FROM patient_allergy a WHERE a.patient_id = s.id)
       ORDER BY s.uhid LIMIT 1`;
    if (known) {
      const allergy = MERGE_ALLERGIES[1];
      await addAllergy({ prisma, ctx: desk.ctx, idem: idem("patients.allergy_add", { id: man.unknown, ...allergy }), patientId: man.unknown, body: allergy });
      const id = await propose(desk, known.id, man.unknown, "The man brought by the 108 ambulance was identified by his family: he is already registered here");
      if (id) {
        await approve(id);
        merges.push({ key: "emergency", state: "merged" });
      }
    }
  }
  return { skipped: false, merges };
}
