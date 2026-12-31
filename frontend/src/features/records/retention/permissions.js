// The retention permissions the screens check (the server checks the same on every request).
// - read: the Retention page (rules in force and their history).
// - propose: Propose change. approve: decide a proposal at Approvals (the medical superintendent; never the one who proposed it).
export const RETENTION_PERMISSIONS = Object.freeze({
  read: "records.retention.read",
  propose: "records.retention.propose",
  approve: "records.retention.approve",
});
