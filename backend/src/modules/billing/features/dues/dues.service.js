// GET /billing/dues (slice 25, E8): { now, rows: [DuesRow], nextCursor }. A work list of ended admissions that still owe money or have no final bill; it names
// patients (UHID and name) so billing can follow them up, so, like the charge exceptions list, it has no per-row access log.
import { hospitalDate } from "@his/shared/dates";
import { daysSinceEnd } from "@his/shared/stay-end-rules";
import { problems } from "#platform/http/problem.js";
import { decodeCursor, encodeCursor } from "../../internal/cursor.js";
import * as repo from "./dues.repo.js";

export const DUES_PAGE = 50;

/** `query`: { endKind?, state, cursor? } (duesQuery); `mayOpenBill`: whether the caller holds billing.ip_bill.read. */
export async function listDues({ prisma, query, now, mayOpenBill }) {
  let after = null;
  if (query.cursor !== undefined) {
    after = decodeCursor(query.cursor);
    if (!after) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  }
  const rows = await repo.duesRows(prisma, { endKind: query.endKind, state: query.state, after, limit: DUES_PAGE + 1 });
  const shown = rows.slice(0, DUES_PAGE);
  const today = hospitalDate(now);
  return {
    now: now.toISOString(),
    rows: shown.map(({ endedAt, endedText: _text, ...r }) => ({ ...r, endedAt: endedAt.toISOString(), daysSinceEnd: daysSinceEnd(endedAt, today), youCan: { openBill: mayOpenBill } })),
    nextCursor: rows.length > DUES_PAGE ? encodeCursor(shown.at(-1).endedText, shown.at(-1).admissionId) : null,
  };
}
