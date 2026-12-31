// The signals and measures the modules register with the mis module (slice 36, E1). A signal is a red-flag rule defined in code by the module that owns the data; a measure is one daily count defined
// the same way. The shared catalogues (shared/src/red-flag-rules.js, mis-rules.js) hold codes, labels and defaults. These checks run when the app starts: a definition with a code that is not in the
// catalogue, or one defined twice, is a startup error. A catalogue code with no definition is NOT an error here (the modules are built by different people in the same slice): the evaluation skips
// it and logs it as "not registered", and backend/test/mis-catalogue.test.js proves every code has a definition.
import { isMeasureCode, MEASURE_CODES } from "@his/shared/mis-rules";
import { isRedFlagCode, RED_FLAG_CODES } from "@his/shared/red-flag-rules";
import { isMonthlyMeasureCode, MONTHLY_MEASURE_CODES } from "@his/shared/kpi-rules";

/** code -> definition from a list of { code, evaluate(db, { today, now, threshold }) }. Throws on an unknown code, a duplicate or a definition without a function. */
export function buildSignalRegistry(list) {
  const registry = new Map();
  for (const def of list) {
    if (!def || typeof def !== "object" || typeof def.code !== "string") throw new TypeError("a signal is { code, evaluate }");
    if (!isRedFlagCode(def.code)) throw new Error(`signal ${def.code} is not in the catalogue: add it to RED_FLAG_SIGNALS in shared/src/red-flag-rules.js`);
    if (typeof def.evaluate !== "function") throw new TypeError(`signal ${def.code} needs an evaluate function`);
    if (registry.has(def.code)) throw new Error(`signal ${def.code} is defined twice`);
    registry.set(def.code, def);
  }
  return registry;
}

/** code -> definition from a list of { code, count(db, { date }) }. Same checks against MEASURES. */
export function buildMeasureRegistry(list) {
  const registry = new Map();
  for (const def of list) {
    if (!def || typeof def !== "object" || typeof def.code !== "string") throw new TypeError("a measure is { code, count }");
    if (!isMeasureCode(def.code)) throw new Error(`measure ${def.code} is not in the catalogue: add it to MEASURES in shared/src/mis-rules.js`);
    if (typeof def.count !== "function") throw new TypeError(`measure ${def.code} needs a count function`);
    if (registry.has(def.code)) throw new Error(`measure ${def.code} is defined twice`);
    registry.set(def.code, def);
  }
  return registry;
}

/** The catalogue codes that have no definition yet (for the logs and the completeness test). */
export const missingSignals = (registry) => RED_FLAG_CODES.filter((c) => !registry.has(c));
export const missingMeasures = (registry) => MEASURE_CODES.filter((c) => !registry.has(c));

/**
 * code -> definition from a list of { code, hospital(db, { from, to }) => integer | null, byDoctor?(db, { from, to }) => Map<staffId, integer> } (slice 37, M3). Same checks against MONTHLY_MEASURES. `from` and `to`
 * are the month's first and last hospital dates. A byDoctor map holds only the staff with a value above 0. The catalogue's `module` field is for the people who read it: codes are all that is checked here.
 */
export function buildMonthlyRegistry(list) {
  const registry = new Map();
  for (const def of list) {
    if (!def || typeof def !== "object" || typeof def.code !== "string") throw new TypeError("a monthly measure is { code, hospital }");
    if (!isMonthlyMeasureCode(def.code)) throw new Error(`monthly measure ${def.code} is not in the catalogue: add it to MONTHLY_MEASURES in shared/src/kpi-rules.js`);
    if (typeof def.hospital !== "function") throw new TypeError(`monthly measure ${def.code} needs a hospital function`);
    if (def.byDoctor !== undefined && typeof def.byDoctor !== "function") throw new TypeError(`monthly measure ${def.code}: byDoctor, when given, is a function`);
    if (registry.has(def.code)) throw new Error(`monthly measure ${def.code} is defined twice`);
    registry.set(def.code, def);
  }
  return registry;
}
export const missingMonthly = (registry) => MONTHLY_MEASURE_CODES.filter((c) => !registry.has(c));
