// What an approval's Review receives for the three masters kinds (GET /approvals/:id's `detail`):
// the request's `note` and `change` (exactly what the proposer sent), and the kind's annotation
// { subject: { label, code }, stale, existsNow, before }. The annotation may sit beside them or under
// `annotation`; this reads both, so a Review never depends on which. Pure.
export function readDetail(detail) {
  const d = detail ?? {};
  const a = d.annotation && typeof d.annotation === "object" ? d.annotation : d;
  const change = d.change ?? d.payload?.change ?? null;
  return {
    note: d.note ?? d.payload?.note ?? null,
    change,
    op: change?.op ?? null,
    subject: a.subject ?? null,
    stale: a.stale === true,
    existsNow: a.existsNow === true,
    before: a.before ?? null,
  };
}
