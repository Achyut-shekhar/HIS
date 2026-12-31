// Vitals policy (Phase 1 slice 4, C2/C3): natural-unit conversion, age
// calculation, range lookup, and clinical flag calculation through @his/shared.
import { storedToReading } from "@his/shared/contracts/clinical";
import { ageOn, isDateOnly } from "@his/shared/dates";
import { fromScaled, isOutOfRange, MEASURE_SCALE, rangesForAge, vitalFlags } from "@his/shared/vitals";

export function completedAgeYears(birthDate, today) {
  if (!isDateOnly(birthDate) || !isDateOnly(today) || birthDate > today) return null;
  return ageOn(birthDate, today).years;
}

export function toRangeSummary(setRow, { includeEffectiveFrom = false } = {}) {
  if (!setRow) return null;
  const out = { id: setRow.id, version: setRow.version, status: setRow.status };
  if (includeEffectiveFrom) out.effectiveFrom = setRow.effectiveFrom;
  return out;
}

export function toNaturalRangeRows(rangeRows) {
  return (rangeRows ?? []).map((r) => ({
    measure: r.measure,
    ageMinYears: r.ageMinYears,
    ageMaxYears: r.ageMaxYears ?? null,
    low: fromScaled(r.lowScaled, MEASURE_SCALE[r.measure]),
    high: fromScaled(r.highScaled, MEASURE_SCALE[r.measure]),
  }));
}

export function rangesMapForAge(rangeRows, ageYears) {
  return rangesForAge(toNaturalRangeRows(rangeRows), ageYears);
}

export function flagsForStored(stored, ageYears, rangeRows) {
  const reading = storedToReading(stored);
  const byMeasure = rangesMapForAge(rangeRows, ageYears);
  return vitalFlags(reading, byMeasure);
}

export function toVitalsSetView(row) {
  const reading = storedToReading({
    heightMm: row.heightMm,
    weightG: row.weightG,
    bmiTenths: row.bmiTenths,
    systolic: row.systolic,
    diastolic: row.diastolic,
    pulse: row.pulse,
    temperatureCTenths: row.temperatureCTenths,
    spo2: row.spo2,
  });
  return {
    id: row.id,
    visitId: row.encounterId,
    recordedAt: row.recordedAt.toISOString(),
    recordedBy: row.recordedByName ? { displayName: row.recordedByName } : null,
    ...reading,
    ageYears: row.ageYears ?? null,
    rangeSet: row.rangeSetId ? { id: row.rangeSetId, version: row.rangeSetVersion, status: row.rangeSetStatus } : null,
    flags: row.flags ?? {},
    status: row.status,
    errorReason: row.errorReason ?? null,
    version: row.version,
  };
}

export const vitalsOutOfRange = isOutOfRange;

/** Whether any value of a vitals set has no reference range (a child under the set's lowest age, a gap): flags NO_RANGE. */
export const vitalsNoRange = (flags) => Object.values(flags ?? {}).includes("NO_RANGE");
