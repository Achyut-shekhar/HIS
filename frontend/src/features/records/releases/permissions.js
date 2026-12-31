// The release-of-copies permissions the screens check (the server checks the same on every request).
// - read: the Releases page, the log and the release slip.
// - request: New request and Cancel (before the decision).
// - record: Record release (the copies were given) and Print release slip.
// - approve: decide a request at Approvals (another officer, or the medical superintendent; the server decides who may decide which request).
export const RELEASE_PERMISSIONS = Object.freeze({
  read: "records.release.read",
  request: "records.release.request",
  record: "records.release.record",
  approve: "records.release.approve",
});
