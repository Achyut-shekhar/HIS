// The lab test setup reads (slice 13): every Laboratory investigation with its state, and one test's definition with its current
// set. Searches are POSTs; the service id goes in the path (a service that is not set up has no definition id yet).
import { LAB_TEST_SETUP_CHANGE } from "@his/shared/contracts/masters";
import { decodeOffset, MASTERS_PAGE, pageOf, pendingByTarget, pendingOf } from "#platform/masters/master-change.js";
import { problems } from "#platform/http/problem.js";
import * as repo from "./setup.repo.js";

const toSetup = (r, pending) => ({
  serviceId: r.serviceId,
  code: r.code,
  name: r.name,
  state: r.state,
  container: r.container ?? null,
  needsPathologist: r.needsPathologist ?? null,
  version: r.version ?? null,
  status: r.status ?? null,
  parameterCount: r.parameterCount ?? null,
  pending,
});

/** The Pending marks of each row, by service id: a create waits under the service id, a change to a set-up test under its definition id. */
async function pendingFor(db, rows) {
  const serviceIds = rows.map((r) => r.serviceId);
  const defs = await repo.definitionIdsOfServices(db, serviceIds);
  const byTarget = await pendingByTarget(db, LAB_TEST_SETUP_CHANGE, { targetIds: [...serviceIds, ...defs.values()] });
  return new Map(
    serviceIds.map((id) => [id, [...pendingOf(byTarget, id), ...pendingOf(byTarget, defs.get(id) ?? "")].sort((x, y) => (x.proposedAt < y.proposedAt ? -1 : 1))]),
  );
}

/** POST /lab/masters/tests/search: { tests, nextCursor }. */
export async function searchTests(db, { q = null, state, modality, cursor }) {
  if (modality !== undefined) throw problems.validation([{ field: "modality", message: "Modality is for imaging studies" }]);
  const offset = decodeOffset(cursor);
  const { rows, nextCursor } = pageOf(await repo.searchSetups(db, { q: q ?? null, state: state ?? null, offset, limit: MASTERS_PAGE + 1 }), offset);
  const pending = await pendingFor(db, rows);
  return { tests: rows.map((r) => toSetup(r, pending.get(r.serviceId))), nextCursor };
}

/** GET /lab/masters/tests/:serviceId: { test, definition } (definition null while not set up); 404 for a service that is not a Laboratory investigation. */
export async function getTest(db, serviceId) {
  const row = await repo.setupOfService(db, serviceId);
  if (!row) throw problems.notFound();
  const test = toSetup(row, (await pendingFor(db, [row])).get(row.serviceId));
  const definitionId = await repo.definitionIdOfService(db, serviceId);
  if (!definitionId) return { test, definition: null };
  const d = await repo.definitionById(db, definitionId);
  const versions = await repo.versionsOf(db, definitionId);
  const current = versions[0];
  return {
    test,
    definition: {
      id: d.id,
      serviceId: d.serviceId,
      container: d.container,
      needsPathologist: d.needsPathologist,
      parameters: (await repo.parametersOf(db, d.id)).map((p) => ({ code: p.code, name: p.name, unit: p.unit, kind: p.kind, decimals: p.decimals, position: p.position })),
      currentSet: { version: current.version, status: current.status, effectiveFrom: current.effectiveFrom, note: current.note ?? null, ...(await repo.contentOfSet(db, current.id)) },
      versions: versions.map((v) => ({ version: v.version, status: v.status, effectiveFrom: v.effectiveFrom })),
    },
  };
}
