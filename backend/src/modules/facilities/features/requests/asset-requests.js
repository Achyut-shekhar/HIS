// The requests part of the asset page (spec E2c): the asset's latest 25 requests and how many were raised on it in the last 30 days (cancelled ones not counted). Only the requests the caller may read are listed (FC-P1: the radiology desk reads an asset's page, not its requests); the count is a plain number. Registered once, at import.
import { REPEAT_FAULT_DAYS } from "@his/shared/facilities-rules";
import { mayReadRequest } from "../../internal/requests-scope.js";
import { registerAssetDetailExtra } from "../assets/asset-hooks.js";
import * as repo from "./requests.repo.js";
import { summaryOf } from "./requests.service.js";

registerAssetDetailExtra(async (db, { row, now, caller }) => {
  const at = now();
  const since = new Date(at.getTime() - REPEAT_FAULT_DAYS * 24 * 60 * 60 * 1000);
  const [rows, last30] = await Promise.all([repo.requestsOfAsset(db, row.id, 25), repo.requestsOfAssetSince(db, row.id, since)]);
  return { requests: rows.filter((r) => mayReadRequest(caller, r)).map((r) => summaryOf(r, at)), requestsLast30Days: last30 };
});
