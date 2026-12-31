// What a prescription screen shows, and the checks of a prescription's lines
// (the pure rules are in @his/shared/prescription-rules; this file joins them
// to the rows the repositories read).
import { ageOn } from "@his/shared/dates";
import { ADULT_AGE_YEARS } from "@his/shared/patient-rules";
import { allergyMatches, checkDose, lineProblems } from "@his/shared/prescription-rules";

const iso = (d) => (d ? d.toISOString() : null);

/** Whether a patient born on `birthDate` is 18 or over on `today` (false when the date is missing: no rule applies). */
export function isAdult(birthDate, today) {
  if (!birthDate) return false;
  return ageOn(birthDate, today).years >= ADULT_AGE_YEARS;
}

/**
 * The check of every line: `lines` are the request lines in order, `items` a
 * Map id -> item row (with genericId, name, allergyTerms), `rules` a Map from
 * doseRulesFor, `allergies` the active allergies, `earlier` a Map genericId ->
 * name of the visit's signed prescriptions. Returns the answer lines of
 * POST .../check, each with the rule id the stored line needs.
 */
export function checkLines({ lines, items, rules, allergies, earlier, adult }) {
  const counts = new Map();
  for (const l of lines) {
    const g = items.get(l.itemId).genericId;
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return lines.map((l, index) => {
    const item = items.get(l.itemId);
    const substances = allergyMatches({ name: item.name, allergyTerms: item.allergyTerms }, allergies);
    const rule = rules.get(`${item.genericId}|${l.route}|${l.doseUnit}`) ?? null;
    const dose = checkDose({ dose: l.dose, frequency: l.frequency, rule, adult });
    let duplicate = null;
    if (counts.get(item.genericId) > 1) duplicate = { generic: item.name, where: "THIS_PRESCRIPTION" };
    else if (earlier.has(item.genericId)) duplicate = { generic: item.name, where: "EARLIER_PRESCRIPTION" };
    const used = dose.result === "NO_RULE" ? null : rule;
    return {
      index,
      allergy: { match: substances.length > 0, substances },
      dose: {
        result: dose.result,
        rule: used ? { minSingle: Number(used.minSingle), maxSingle: Number(used.maxSingle), maxDaily: Number(used.maxDaily), unit: used.unit } : null,
        dailyDose: dose.dailyDose,
      },
      duplicate,
      ruleId: used?.id ?? null,
    };
  });
}

/** [{ index, problems: [code] }] for the lines the checks leave unsignable (see lineProblems). */
export function signProblems(checks, lines) {
  const out = [];
  checks.forEach((c, i) => {
    const problems = lineProblems(c, lines[i]).map((p) => p.code);
    if (problems.length > 0) out.push({ index: i, problems });
  });
  return out;
}

/** The prescription row, its lines and the view. */
export function toPrescriptionView(r, lineRows) {
  return {
    id: r.id,
    version: r.version,
    status: r.status,
    signedAt: iso(r.signedAt),
    doctor: { fullName: r.doctorName },
    cancelledAt: iso(r.cancelledAt),
    cancelReason: r.cancelReason,
    lines: lineRows.map((l) => ({
      item: { code: l.code, name: l.genericName, genericName: l.genericName, strength: l.strength, form: l.form },
      dose: Number(l.dose),
      doseUnit: l.doseUnit,
      route: l.route,
      frequency: l.frequency,
      durationDays: l.durationDays,
      instructions: l.instructions,
      allergyCheck: l.allergyCheck,
      allergyOverrideReason: l.allergyOverrideReason,
      doseCheck: l.doseCheck,
      doseOverrideReason: l.doseOverrideReason,
    })),
  };
}
