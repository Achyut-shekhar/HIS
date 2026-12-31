// TanStack Query keys of the laboratory. Fixed words, ids (random UUIDs) and
// list names only: never a patient's name, a UHID, a sample number typed in or
// a value (the answers carry them in their data, never in a key).
//
// Everything under ["lab"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["lab"]);

export const labKeys = Object.freeze({
  all: ALL,
  /** POST /lab/collection/search. */
  collection: Object.freeze([...ALL, "collection"]),
  /** GET /lab/samples/:id/label. */
  label: (sampleId) => Object.freeze([...ALL, "label", sampleId]),
  /** POST /lab/samples/receive's recent answers are kept by the screen, not here. */
  worklistAll: Object.freeze([...ALL, "worklist"]),
  /** POST /lab/worklist/search for one tab. */
  worklist: (tab) => Object.freeze([...ALL, "worklist", tab]),
  /** GET /lab/tests/:orderItemId. */
  test: (orderItemId) => Object.freeze([...ALL, "test", orderItemId]),
  /** GET /lab/tests/:orderItemId/report?version=. */
  report: (orderItemId, version = "latest") => Object.freeze([...ALL, "report", orderItemId, version]),
  /** GET /lab/visits/:encounterId/results: the doctor's card. */
  visitResults: (encounterId) => Object.freeze([...ALL, "visit-results", encounterId]),
  /** POST /lab/critical/search for one list. */
  criticalAll: Object.freeze([...ALL, "critical"]),
  critical: (status) => Object.freeze([...ALL, "critical", status]),
  /** The menu's overdue count (the first page of the open list). */
  overdueCount: Object.freeze([...ALL, "overdue-count"]),
  /** POST /lab/masters/tests/search, with the state and the words typed (test names). */
  testSetupList: (state, q) => Object.freeze([...ALL, "masters", "tests", state, q]),
  /** GET /lab/masters/tests/:serviceId. */
  testSetup: (serviceId) => Object.freeze([...ALL, "masters", "test", serviceId]),
});

export const labMutationKeys = Object.freeze({
  checkMasterChange: Object.freeze([...ALL, "master-check"]),
  proposeMasterChange: Object.freeze([...ALL, "master-propose"]),
  collect: (encounterId) => Object.freeze([...ALL, "collect", encounterId]),
  receive: Object.freeze([...ALL, "receive"]),
  reject: (sampleId) => Object.freeze([...ALL, "reject", sampleId]),
  saveResult: (orderItemId) => Object.freeze([...ALL, "save-result", orderItemId]),
  verify: (orderItemId) => Object.freeze([...ALL, "verify", orderItemId]),
  release: (orderItemId) => Object.freeze([...ALL, "release", orderItemId]),
  amend: (orderItemId) => Object.freeze([...ALL, "amend", orderItemId]),
  communication: (id) => Object.freeze([...ALL, "communication", id]),
  acknowledge: (id) => Object.freeze([...ALL, "acknowledge", id]),
});
