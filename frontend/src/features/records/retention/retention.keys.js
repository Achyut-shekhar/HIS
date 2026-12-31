// TanStack Query keys of the Retention page. Fixed words only. They sit under ["records"].
const ALL = Object.freeze(["records", "retention"]);

export const retentionKeys = Object.freeze({
  all: ALL,
  /** GET /records/retention-rules. */
  rules: Object.freeze([...ALL, "rules"]),
});
