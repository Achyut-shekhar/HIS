// The governance permissions the screens check (the server checks the same on every request; slice 36).
// - digestRead: Today's digest and Past digests (the medical superintendent sees every digest, the president only live ones: the server narrows).
// - redflagRead: Red flags now and Red-flag rules (read only).
// - redflagManage: Change on Red-flag rules, and Digest audience.
// - numbersRead: Daily numbers.
// Slice 37: kpiRead the KPI dictionary; kpiPropose proposals (the screen also hides the button unless the server says youCan.propose); kpiSign deciding a definition (in the
// approvals inbox); monthlyRead released packs; monthlyManage every pack, Release now, the scorecard queries and Monthly audience; scorecardOwn My scorecard and raising a
// query; scorecardDepartment and scorecardAll the Scorecards screen (the server narrows to the caller's scope).
export const MIS_PERMISSIONS = Object.freeze({
  digestRead: "mis.digest.read",
  redflagRead: "mis.redflag.read",
  redflagManage: "mis.redflag.manage",
  numbersRead: "mis.numbers.read",
  // The monthly MIS (slice 37).
  kpiRead: "mis.kpi.read",
  kpiPropose: "mis.kpi.propose",
  kpiSign: "mis.kpi.sign",
  monthlyRead: "mis.monthly.read",
  monthlyManage: "mis.monthly.manage",
  scorecardOwn: "mis.scorecard.own",
  scorecardDepartment: "mis.scorecard.department",
  scorecardAll: "mis.scorecard.all",
});
