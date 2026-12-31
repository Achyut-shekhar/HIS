// POST /mis/numbers/search (slice 36, E8): the frozen values of a date range (at most 92 days) with the derived figures and the restatements. A restated value shows both the frozen value and the latest new one.
import { MEASURES, MEASURE_CODES, DERIVED, DERIVED_CODES, deriveAll } from "@his/shared/mis-rules";
import { addDays, daysBetween } from "@his/shared/dates";
import * as repo from "./snapshots.repo.js";

export const restatementView = (r) => ({ date: r.date, code: r.code, label: MEASURES[r.code]?.label ?? r.code, unit: MEASURES[r.code]?.unit ?? "COUNT", frozenValue: r.frozenValue, newValue: r.newValue, foundOn: r.foundOn });

export async function search({ prisma, body }) {
  const { from, to } = body;
  const [frozen, restatements] = await Promise.all([repo.frozenBetween(prisma, from, to), repo.restatementsOfDates(prisma, from, to)]);
  // The latest restatement of each date and measure (the list is oldest found first).
  const latest = new Map();
  for (const r of restatements) latest.set(`${r.date}|${r.code}`, r);
  const byDate = new Map();
  for (const f of frozen) {
    if (!byDate.has(f.date)) byDate.set(f.date, new Map());
    byDate.get(f.date).set(f.code, f.value);
  }
  const days = [];
  for (let i = 0, n = daysBetween(from, to); i <= n; i += 1) {
    const date = addDays(from, i);
    const got = byDate.get(date) ?? new Map();
    const values = MEASURE_CODES.map((code) => {
      const r = latest.get(`${date}|${code}`);
      return { code, value: got.has(code) ? got.get(code) : null, restated: r ? { newValue: r.newValue, foundOn: r.foundOn } : null };
    });
    const derived = deriveAll(Object.fromEntries(values.map((v) => [v.code, v.value])));
    days.push({ date, frozen: byDate.has(date), values, derived: DERIVED_CODES.map((code) => ({ code, label: DERIVED[code].label, tenthsPercent: derived[code] })) });
  }
  return {
    from,
    to,
    measures: MEASURE_CODES.map((code) => ({ code, label: MEASURES[code].label, unit: MEASURES[code].unit })),
    days,
    restatements: restatements.map(restatementView),
  };
}
