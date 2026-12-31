// The imaging study setup reads (slice 13): every Radiology investigation with its state, and one study's definition with its
// current version. Searches are POSTs; the service id goes in the path (a study that is not set up has no definition id yet).
import { RADIOLOGY_STUDY_SETUP_CHANGE } from "@his/shared/contracts/masters";
import { decodeOffset, MASTERS_PAGE, pageOf, pendingByTarget, pendingOf } from "#platform/masters/master-change.js";
import { problems } from "#platform/http/problem.js";
import * as repo from "./setup.repo.js";

const toSetup = (r, pending) => ({
  serviceId: r.serviceId,
  code: r.code,
  name: r.name,
  state: r.state,
  modality: r.modality ?? null,
  version: r.version ?? null,
  status: r.status ?? null,
  slotMinutes: r.slotMinutes ?? null,
  usesContrast: r.usesContrast ?? null,
  pending,
});

/** The Pending marks of each row, by service id: a create waits under the service id, a change to a set-up study under its definition id. */
async function pendingFor(db, rows) {
  const serviceIds = rows.map((r) => r.serviceId);
  const defs = await repo.definitionIdsOfServices(db, serviceIds);
  const byTarget = await pendingByTarget(db, RADIOLOGY_STUDY_SETUP_CHANGE, { targetIds: [...serviceIds, ...defs.values()] });
  return new Map(
    serviceIds.map((id) => [id, [...pendingOf(byTarget, id), ...pendingOf(byTarget, defs.get(id) ?? "")].sort((x, y) => (x.proposedAt < y.proposedAt ? -1 : 1))]),
  );
}

/** POST /radiology/masters/studies/search: { studies, nextCursor }. */
export async function searchStudies(db, { q = null, state, modality, cursor }) {
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.searchSetups(db, { q: q ?? null, state: state ?? null, modality: modality ?? null, offset, limit: MASTERS_PAGE + 1 }), offset);
  const pending = await pendingFor(db, rows);
  return { studies: rows.map((r) => toSetup(r, pending.get(r.serviceId))), nextCursor };
}

/** GET /radiology/masters/studies/:serviceId: { study, definition } (definition null while not set up); 404 for a service that is not a Radiology investigation. */
export async function getStudy(db, serviceId) {
  const row = await repo.setupOfService(db, serviceId);
  if (!row) throw problems.notFound();
  const study = toSetup(row, (await pendingFor(db, [row])).get(row.serviceId));
  const definitionId = await repo.definitionIdOfService(db, serviceId);
  if (!definitionId) return { study, definition: null };
  const d = await repo.definitionById(db, definitionId);
  const versions = await repo.versionsOf(db, definitionId);
  const { id: _id, ...current } = versions[0];
  return {
    study,
    definition: {
      id: d.id,
      serviceId: d.serviceId,
      modality: d.modality,
      currentVersion: {
        version: current.version,
        status: current.status,
        effectiveFrom: current.effectiveFrom,
        slotMinutes: current.slotMinutes,
        usesContrast: current.usesContrast,
        preparation: current.preparation ?? null,
        templateTechnique: current.templateTechnique,
        templateFindings: current.templateFindings,
        templateImpression: current.templateImpression,
        note: current.note ?? null,
      },
      versions: versions.map((v) => ({ version: v.version, status: v.status, effectiveFrom: v.effectiveFrom })),
    },
  };
}
