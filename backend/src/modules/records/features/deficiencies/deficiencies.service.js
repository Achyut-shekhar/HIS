// Records to complete (slice 26, E4, MR19): the ENDED stays that are not CLOSED with the missing items their clinicians or ward can still fix. A doctor or a head of
// department sees the doctor and OT items of the stays of their own department; an ICU doctor (a unit grant) those of the stays whose last bed was in a granted unit; the
// nursing superintendent the nursing items of every stay. A reader of any other kind sees nothing. A work list: no ACCESS row.
import { hospitalDate } from "@his/shared/dates";
import { deficiencyAudience, chartOverdue, daysSinceEnd, itemResolved } from "@his/shared/records-rules";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { PROBLEM } from "@his/shared/problems";
import { completenessOf } from "../charts/completeness.js";
import { DEFICIENCY_READ } from "../charts/charts.scope.js";
import { decodeCursor, deficiencyReads as repo, encodeCursor } from "../charts/charts.service.js";

export const PAGE = 30;
/** Candidates scanned per request: stays without a missing item for the caller are skipped, so a page may cost several scans (bounded). */
const SCAN = 100;
const MAX_SCANS = 5;

const held = (caller, code) => caller.perms?.get(code) ?? null;
/** A head of department or a doctor: holds the discharge-advice permission (the department's doctors') and cannot approve a death void (the medical superintendent's). */
const isDoctor = (caller) => caller.perms?.has("inpatient.discharge.advise") === true && !caller.perms?.has("inpatient.death.void.approve");
/** The nursing superintendent: oversees the handovers of every ward. */
const isNursingSuperintendent = (caller) => caller.perms?.has("inpatient.handover.oversee") === true;

/** Which audiences (DOCTOR, NURSING) the caller reads for a stay of `departmentId` whose last bed was in `unitId`. */
function audiencesFor(caller, scope, { departmentId, unitId }, callerDepartmentId) {
  const out = new Set();
  if (scope.all && isDoctor(caller) && callerDepartmentId !== null && callerDepartmentId === departmentId) out.add("DOCTOR");
  if (unitId && scope.units.has(unitId)) out.add("DOCTOR");
  if (scope.all && isNursingSuperintendent(caller)) out.add("NURSING");
  return out;
}

/** GET /records/deficiencies?cursor= -> DeficienciesAnswer. */
export async function listDeficiencies({ prisma, caller, query, now }) {
  const scope = held(caller, DEFICIENCY_READ);
  if (!scope) throw problems.forbidden();
  const today = hospitalDate(now);
  const callerDepartmentId = scope.all && isDoctor(caller) ? await repo.departmentOfStaff(prisma, caller.staffId) : null;
  let after = decodeCursor(query.cursor);
  const rows = [];
  let exhausted = false;
  let scans = 0;
  let lastScanned = null;
  while (rows.length < PAGE && !exhausted && scans < MAX_SCANS) {
    scans += 1;
    const batch = await repo.openStays(prisma, { after, limit: SCAN });
    if (batch.length < SCAN) exhausted = true;
    if (batch.length === 0) break;
    const mine = batch.map((s) => ({ s, audiences: audiencesFor(caller, scope, s, callerDepartmentId) })).filter((x) => x.audiences.size > 0);
    const facts = new Map((await repo.factsOf(prisma, mine.map((x) => x.s.admissionId))).map((f) => [f.id, f]));
    const exceptions = await repo.exceptionsOf(prisma, mine.map((x) => x.s.chartId).filter(Boolean));
    for (const { s, audiences } of mine) {
      const chart = s.chartId ? { fileReceivedOn: s.fileReceivedOn, paperPagesFiled: s.paperPagesFiled } : null;
      const c = completenessOf(facts.get(s.admissionId), chart, exceptions.filter((x) => x.chartId === s.chartId));
      const items = c.items
        .filter((i) => !itemResolved(i) && audiences.has(deficiencyAudience(i.owner)))
        .map((i) => ({ id: i.id, label: i.label, owner: i.owner, fixAt: i.fixAt }));
      if (items.length === 0) continue;
      rows.push({
        admissionId: s.admissionId,
        ipNo: s.ipNo,
        patient: { id: s.patientId, uhid: s.uhid, fullName: s.patientName },
        department: { id: s.departmentId, name: s.departmentName },
        endedAt: new Date(s.endedAt).toISOString(),
        daysSinceEnd: daysSinceEnd(s.endedOn, today),
        overdue: chartOverdue({ endedAt: s.endedOn, today, closed: false }),
        items,
        key: s.endedKey,
        id: s.admissionId,
      });
      if (rows.length >= PAGE) break;
    }
    const last = batch.at(-1);
    lastScanned = { key: last.endedKey, id: last.admissionId };
    // When the page filled in the middle of a batch, continue after the last row shown (the rest of the batch is rescanned next time).
    if (rows.length >= PAGE) lastScanned = { key: rows.at(-1).key, id: rows.at(-1).id };
    after = lastScanned;
  }
  const more = rows.length >= PAGE || !exhausted;
  return {
    now: now.toISOString(),
    rows: rows.map(({ key: _key, id: _id, ...r }) => r),
    nextCursor: more && lastScanned ? encodeCursor(lastScanned.key, lastScanned.id) : null,
  };
}

void HttpProblem;
void PROBLEM;
