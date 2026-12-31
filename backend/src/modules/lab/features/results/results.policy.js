// Result rules and views that need no database (pure; results.policy.test.js beside).
import { daysBetween } from "@his/shared/dates";
import { deltaCheck, flagFor, fromScaled, selectRange, toScaled, CRITICAL_FLAGS } from "@his/shared/lab-rules";
import { valueFitsKind } from "@his/shared/contracts/lab";
import { decimal, iso, person, rangeView } from "../../internal/lab-common.js";

const decimalPlaces = (value) => (value.includes(".") ? value.split(".")[1].length : 0);

/**
 * Checks typed values against a test's definition and computes what the server decides about each (spec L5):
 * the flag (critical limits, then NO_RANGE or LOW, HIGH, NORMAL), the delta against the patient's last released
 * value of the same parameter, and the range used.
 *   definition: as masters.repo loadDefinition; entered: [{ parameter, value }] (codes upper-case);
 *   sex, ageDays: the patient's at collection; previous: Map parameterId -> { value, on: "YYYY-MM-DD" } (released earlier);
 *   today: the hospital date the delta window is counted to (a save: today; an amendment: the date its sample was collected).
 * Returns { invalid: [codes], rows: [{ parameterId, code, valueText, valueNum, flag, delta, previousValue, previousAt, rangeLow, rangeHigh }] }
 * (rows in the order entered). A code the test does not have, a text where a number is expected, or more decimals than the
 * parameter takes, is invalid.
 */
export function evaluateValues({ definition, entered, sex, ageDays, previous, today }) {
  const byCode = new Map(definition.parameters.map((p) => [p.code, p]));
  const invalid = [];
  const rows = [];
  for (const e of entered) {
    const p = byCode.get(e.parameter);
    if (!p || !valueFitsKind(p.kind, e.value) || (p.kind === "NUMERIC" && decimalPlaces(e.value) > p.decimals)) {
      invalid.push(e.parameter);
      continue;
    }
    if (p.kind === "TEXT") {
      rows.push({ parameterId: p.id, code: p.code, valueText: e.value, valueNum: null, flag: null, delta: false, previousValue: null, previousAt: null, rangeLow: null, rangeHigh: null });
      continue;
    }
    const range = selectRange(definition.ranges.get(p.id) ?? [], sex, ageDays);
    const rule = definition.rules.get(p.id) ?? null;
    const prev = previous.get(p.id) ?? null;
    const checked = deltaCheck(e.value, prev?.value ?? null, rule?.delta ?? null, prev ? daysBetween(prev.on, today) : 0);
    rows.push({
      parameterId: p.id,
      code: p.code,
      valueText: e.value,
      valueNum: fromScaled(toScaled(e.value)),
      flag: flagFor(e.value, range, rule?.critical ?? null),
      delta: checked.delta,
      previousValue: prev?.value ?? null,
      previousAt: prev?.on ?? null,
      rangeLow: range?.low ?? null,
      rangeHigh: range?.high ?? null,
    });
  }
  return { invalid, rows };
}

/** The codes of the definition's parameters that have no value among `valueRows` (rows with a parameterId), in display order. */
export const missingParameters = (definition, valueRows) => {
  const have = new Set(valueRows.map((v) => v.parameterId));
  return definition.parameters.filter((p) => !have.has(p.id)).map((p) => p.code);
};

/** The first critical value (display order) among rows { parameterId, flag, valueText }, as { parameterId, code, name, flag, valueText }, or null. */
export function firstCritical(definition, valueRows) {
  const byId = new Map(definition.parameters.map((p) => [p.id, p]));
  const critical = valueRows.filter((v) => CRITICAL_FLAGS.includes(v.flag)).sort((a, b) => byId.get(a.parameterId).position - byId.get(b.parameterId).position);
  if (critical.length === 0) return null;
  const v = critical[0];
  const p = byId.get(v.parameterId);
  return { parameterId: v.parameterId, code: p.code, name: p.name, flag: v.flag, valueText: v.valueText };
}

/** A test's status for the lab screens: the result's, else the sample's (COLLECTED or RECEIVED). */
export const testStatus = (sample, result) => (result ? result.status : sample.status);

/**
 * The doctor's word for an ordered lab test (spec L8), from the item's status and its newest sample (any status) and result:
 * item { status, ready }, sample { status, rejectReason } | null (the newest by creation), result { status, reportVersion } | null.
 */
export function statusWord(item, sample, result) {
  if (item.status !== "ORDERED") return "CANCELLED";
  if (!sample) return item.ready ? "WAITING_FOR_COLLECTION" : "WAITING_FOR_PAYMENT";
  if (sample.status === "AWAITING_COLLECTION" || sample.status === "REJECTED") return "SAMPLE_REJECTED";
  if (sample.status === "COLLECTED") return "COLLECTED";
  if (result?.status === "RELEASED") return result.reportVersion > 1 ? "AMENDED" : "RESULT_READY";
  return "IN_THE_LAB";
}

/** A parameter row as the test page and report show it, from a definition parameter and the patient's range. */
function parameterView(p, value, range, rule) {
  return {
    code: p.code,
    name: p.name,
    unit: p.unit ?? null,
    kind: p.kind,
    decimals: p.decimals,
    order: p.position,
    range: rangeView(range),
    critical: rule?.critical ? { low: rule.critical.low, high: rule.critical.high } : null,
    value: value?.valueText ?? null,
    flag: value?.flag ?? null,
    delta: value?.delta === true,
    previousValue: value?.previousValue ?? null,
    previousAt: value?.previousAt ?? null,
    change: value?.valueNum !== undefined && value?.previousValue ? changeOf(value) : null,
  };
}

const changeOf = (v) => {
  const cur = toScaled(v.valueText);
  const prev = toScaled(v.previousValue);
  return cur === null || prev === null ? null : fromScaled(cur - prev);
};

/**
 * GET /lab/tests/:orderItemId's { test } from what the service read:
 * item { id, serviceName, priority }, definition, sample { id, sampleNo, container, collectedAt, receivedAt, ageDays, sex },
 * result (or null) with its people, values (rows by parameterId: the result's own, or the newest report's once released),
 * versions [{ versionNo, releasedAt, reason }], patient (a patientBrief).
 */
export function toTestView({ item, definition, sample, result, values, versions, patient }) {
  const byParam = new Map(values.map((v) => [v.parameterId, v]));
  return {
    orderItemId: item.id,
    version: result?.version ?? 0,
    name: item.serviceName,
    status: testStatus(sample, result),
    needsPathologist: definition.needsPathologist,
    priority: item.priority,
    sample: { id: sample.id, sampleNo: sample.sampleNo, container: sample.container, collectedAt: iso(sample.collectedAt), receivedAt: iso(sample.receivedAt) },
    patient,
    rangeSetVersion: definition.set.version,
    provisional: definition.set.status === "PROVISIONAL",
    parameters: definition.parameters.map((p) => parameterView(p, byParam.get(p.id), selectRange(definition.ranges.get(p.id) ?? [], sample.sex, sample.ageDays), definition.rules.get(p.id) ?? null)),
    enteredBy: result ? person(result.enteredByStaffId, result.enteredByName) : null,
    verifiedBy: result ? person(result.verifiedByStaffId, result.verifiedByName) : null,
    releasedBy: result ? person(result.releasedByStaffId, result.releasedByName) : null,
    versions: versions.map((v) => ({ versionNo: v.versionNo, releasedAt: iso(v.releasedAt), amendReason: v.reason ?? null })),
  };
}

/**
 * ReportView (spec L8) of one released version: item, definition (the report's own set), sample, patient, the version
 * { versionNo, releasedAt, reason, entered/verified/released people }, its values, the latest version number, all versions.
 */
export function toReportView({ item, definition, sample, patient, version, values, latestVersionNo, versions, hospitalName, provisionalLine }) {
  const byParam = new Map(values.map((v) => [v.parameterId, v]));
  return {
    versionNo: version.versionNo,
    latestVersionNo,
    amended: latestVersionNo > 1,
    amendReason: version.reason ?? null,
    releasedAt: iso(version.releasedAt),
    hospitalName,
    patient,
    sampleNo: sample.sampleNo,
    collectedAt: iso(sample.collectedAt),
    receivedAt: iso(sample.receivedAt),
    testName: item.serviceName,
    rangeSetVersion: definition.set.version,
    provisional: definition.set.status === "PROVISIONAL",
    provisionalLine: definition.set.status === "PROVISIONAL" ? provisionalLine : null,
    parameters: definition.parameters.map((p) => {
      const v = byParam.get(p.id);
      return {
        name: p.name,
        unit: p.unit ?? null,
        value: v?.valueText ?? null,
        flag: v?.flag ?? null,
        range: v ? rangeView({ low: v.rangeLow, high: v.rangeHigh }) : null,
        delta: v?.delta === true,
        previousValue: v?.previousValue ?? null,
        previousAt: v?.previousAt ?? null,
      };
    }),
    enteredBy: person(version.enteredByStaffId, version.enteredByName),
    verifiedBy: person(version.verifiedByStaffId, version.verifiedByName),
    releasedBy: person(version.releasedByStaffId, version.releasedByName),
    versions: versions.map((v) => ({ versionNo: v.versionNo, releasedAt: iso(v.releasedAt), amendReason: v.reason ?? null })),
  };
}

/** A value row from the database (numerics as text) as the policy's: ranges and previous values as decimal strings. */
export const valueRow = (r) => ({
  parameterId: r.parameterId,
  valueText: r.valueText,
  valueNum: decimal(r.valueNum),
  flag: r.flag,
  delta: r.delta,
  previousValue: r.previousValue,
  previousAt: r.previousAt,
  rangeLow: decimal(r.rangeLow),
  rangeHigh: decimal(r.rangeHigh),
});
