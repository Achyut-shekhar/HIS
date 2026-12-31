// The permissions of the medical record and who they cover (slice 26, E1, E2). The officer's and the medical superintendent's grants are hospital-wide
// (the routes demand it); the record of a stay that has not ended is a 404 for everyone (charts.repo.stayRow reads ENDED stays only).
export const READ = "records.chart.read";
export const CODE = "records.chart.code";
export const CLOSE = "records.chart.close";
export const REOPEN_PROPOSE = "records.chart.reopen.propose";
export const REOPEN_APPROVE = "records.chart.reopen.approve";
export const DEFICIENCY_READ = "records.deficiency.read";

export const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });
