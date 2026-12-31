// The Stay ends page (slice 25, E11): every LAMA, death, referral and absconding of the last 30 days and every one with an open step, scoped as each reader's other
// lists are (doctors their department, ICU doctors and ward nurses their units, hospital-wide readers all: see stay-end.scope.js). It is a work list that polls every 60
// seconds; each admission it lists writes an ACCESS row (once per session, patient and 15 minutes, as the Discharges board does). Each row is built from the same end record view the chart reads, so a tick here is the tick there.
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { hospitalDate } from "@his/shared/dates";
import { STAY_END_RECENT_DAYS, STAY_END_REFRESH_SECONDS, stayEndListed } from "@his/shared/stay-end-rules";
import { holds } from "../../internal/common.js";
import { endRecordView } from "./end-view.js";
import * as repo from "./stay-end.repo.js";
import { END, endRow } from "./stay-end.scope.js";

export const LIST_LIMIT = 500;

/** GET /stay-ends?view=&kind=&unitId=&departmentId= -> StayEndsAnswer. `db` is the client (reads only). */
export async function listStayEnds({ prisma, ctx, caller, query, now }) {
  // The list is built outside a transaction (a large backlog would pass withTx's 5 s limit); only the access log is written in one, short.
  const out = await listIn(prisma, { caller, query, now });
  await withTx(prisma, ctx, async (tx) => {
    for (const r of out.rows) await recordAccess(tx, "admission", r.admissionId);
  });
  return out;
}

async function listIn(prisma, { caller, query, now }) {
  const today = hospitalDate(now);
  const candidates = await repo.listableRecords(prisma, { days: STAY_END_RECENT_DAYS + 1, limit: LIST_LIMIT });
  const mayOpenChart = holds(caller, "inpatient.chart.read");
  const rows = [];
  for (const c of candidates) {
    const visible = await endRow(prisma, c.admissionId, caller, [END.READ]);
    if (!visible) continue;
    const joined = await repo.endRow(prisma, c.id);
    const v = await endRecordView(prisma, { ...joined, bedId: visible.bedId, bedCode: visible.bedCode, bedUnitId: visible.bedUnitId, bedUnitName: visible.bedUnitName }, { caller, today, now });
    const done = Object.fromEntries(v.steps.map((s) => [s.code, s.done]));
    rows.push({ v, done });
  }
  const units = new Map();
  const departments = new Map();
  for (const { v } of rows) {
    if (v.ward) units.set(v.ward.id, v.ward);
    departments.set(v.department.id, v.department);
  }
  const byName = (m) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const shown = rows
    .filter(({ v, done }) => {
      if (query.kind && v.kind !== query.kind) return false;
      if (query.unitId && v.ward?.id !== query.unitId) return false;
      if (query.departmentId && v.department.id !== query.departmentId) return false;
      return query.view === "OPEN" ? v.openSteps.length > 0 : stayEndListed({ recordedAt: v.recordedAt, kind: v.kind, status: v.status, done, today });
    })
    .map(({ v }) => {
      const reg = v.steps.find((s) => s.code === "REGISTRAR_REPORTED");
      return {
        endRecordId: v.id,
        admissionId: v.admissionId,
        ipNo: v.ipNo,
        kind: v.kind,
        status: v.status,
        patient: v.patient,
        department: v.department,
        ward: v.ward,
        bed: v.bed,
        eventAt: v.eventAt,
        recordedAt: v.recordedAt,
        endedAt: v.endedAt,
        medicoLegal: v.death?.medicoLegal === true,
        steps: v.steps,
        openSteps: v.openSteps,
        acknowledged: v.kind === "ABSCONDED" ? (v.abscond?.acknowledgement ?? null) !== null : null,
        registrarDueDate: reg?.dueDate ?? null,
        registrarState: v.death?.registrarState ?? null,
        youCan: { openChart: mayOpenChart, openRecord: true, acknowledge: v.youCan.acknowledge === true },
      };
    });
  return { now: now.toISOString(), refreshSeconds: STAY_END_REFRESH_SECONDS, view: query.view, units: byName(units), departments: byName(departments), rows: shown };
}
