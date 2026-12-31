// One inclusion of a package version in words: "Zqlab blood count, up to 3", "Medicines and OT items, up to ₹12,000.00", "Bed days, 3 days".
// The numbers are the server's; money goes through the shared rupee formatter.
import { Fragment } from "react";
import { INCLUSION_KIND_LABELS } from "@his/shared/package-rules";
import { formatRupees } from "../../../shared/Money.jsx";
import { categoryLabel } from "../words.js";

/** `i` is an InclusionView (limit) or one the proposer listed (quantityLimit or limitPaise). */
export function inclusionWords(i) {
  const limit = i.limit ?? i.quantityLimit ?? i.limitPaise ?? null;
  const what =
    i.kind === "SERVICE" ? (i.serviceName ? `${i.serviceName} (${i.serviceCode})` : i.serviceCode) : i.kind === "CATEGORY" ? `All ${categoryLabel(i.category).toLowerCase()} services` : INCLUSION_KIND_LABELS[i.kind];
  if (limit === null) return `${what}, no limit`;
  if (i.kind === "SERVICE") return `${what}, up to ${limit}`;
  if (i.kind === "BED_DAYS") return `${what}, ${limit} ${limit === 1 ? "day" : "days"}`;
  return `${what}, up to ${formatRupees(limit)}`;
}

export function InclusionText({ inclusion }) {
  return <Fragment>{inclusionWords(inclusion)}</Fragment>;
}
