// The monthly discounts report (slice 28, E4), through TanStack Query. Both reads are GETs with a month or dates only in the address (no patient
// data). Opening the report and downloading it each write an access event on the server. Answers are read through the shared schema, so a
// shape the screen does not expect fails here, not as a blank cell.
//
// GET /billing/discounts/report?month=YYYY-MM (or ?from=&to=) -> DiscountReportAnswer (shared/contracts/billing-controls.js)
// GET /billing/discounts/report.csv with the same query -> text/csv
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { discountReportAnswer } from "@his/shared/contracts/billing-controls";
import { api } from "../../../shared/api.js";
import { reportKeys, reportMutationKeys } from "./reports.keys.js";

/** The address query of a period: `{ month }` or `{ from, to }`. */
export const periodQuery = (period) => (period.month ? `month=${encodeURIComponent(period.month)}` : `from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`);

/** One period's report; `period` is { month } or { from, to }; pass enabled: false while the input is not valid. */
export function useDiscountReport(period, { enabled = true } = {}) {
  return useQuery({
    queryKey: reportKeys.report(period),
    queryFn: enabled ? ({ signal }) => api(`/billing/discounts/report?${periodQuery(period)}`, { signal }).then((body) => discountReportAnswer.parse(body)) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** GET /billing/discounts/report.csv: mutate(period) -> the CSV text; the screen saves it (nothing is kept in the browser). */
export function useDiscountReportDownload() {
  return useMutation({
    mutationKey: reportMutationKeys.download,
    mutationFn: (period) => api(`/billing/discounts/report.csv?${periodQuery(period)}`, { as: "text" }),
  });
}
