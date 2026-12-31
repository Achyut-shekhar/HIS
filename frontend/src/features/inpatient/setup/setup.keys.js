// TanStack Query keys of the bed setup and room class screens. Fixed words only. They sit under ["inpatient"], so every
// inpatient write and the end of the session empty them with the rest of the feature.
const ALL = Object.freeze(["inpatient", "setup"]);

export const setupKeys = Object.freeze({
  all: ALL,
  /** GET /inpatient/setup/wards */
  wards: Object.freeze([...ALL, "wards"]),
  /** GET /inpatient/setup/money */
  money: Object.freeze([...ALL, "money"]),
});

export const setupMutationKeys = Object.freeze({
  proposeBed: Object.freeze([...ALL, "propose-bed"]),
  proposeMoney: Object.freeze([...ALL, "propose-money"]),
});
