// Fills the asset page and the asset list with what this part owns (PM and calibration history, the open breakdown and the breakdown history) through the hooks of the asset register.
// Registered once, at import (facilities.router.js imports this file).
import * as breakdowns from "../breakdowns/breakdowns.service.js";
import { registerAssetDetailExtra, setUpkeepDatesSource, setUpkeepFlagSql } from "../assets/asset-hooks.js";
import { calibrationView, pmView, HISTORY_LIMIT } from "./upkeep.service.js";
import * as repo from "./upkeep.repo.js";

setUpkeepDatesSource(repo.upkeepDates);
setUpkeepFlagSql(repo.dueFlagSql);

registerAssetDetailExtra(async (db, { row, now, caller }) => {
  // One after another: the queries share one transaction connection.
  const dates = await repo.upkeepDates(db, [row.id]);
  const pm = await repo.pmOfAsset(db, row.id, HISTORY_LIMIT);
  const calibrations = await repo.calibrationsOfAsset(db, row.id, HISTORY_LIMIT);
  const open = await breakdowns.openBreakdownOfAsset(db, row.id);
  const history = await breakdowns.breakdownsOfAsset(db, row.id, HISTORY_LIMIT);
  const own = dates.get(row.id) ?? {};
  return {
    lastPmOn: own.lastPmOn ?? null,
    calibrationValidUntil: own.latestValidUntil ?? null,
    pmHistory: pm.map(pmView),
    calibrations: calibrations.map(calibrationView),
    openBreakdown: open ? breakdowns.breakdownView(open, caller, now) : null,
    breakdowns: history.map((r) => breakdowns.breakdownView(r, caller, now)),
  };
});
