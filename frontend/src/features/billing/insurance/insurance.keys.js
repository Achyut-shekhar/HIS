// TanStack Query keys of the insurance desk (slice 27). All sit under ["billing"], so every billing write that refreshes billingKeys.all refreshes
// them too. Keys hold fixed words, ids (random UUIDs) and a month: never a policy number, an ID or typed patient text (the typed search text stays out
// of the key; a search counter is in it).
const ALL = Object.freeze(["billing", "insurance"]);

export const insuranceKeys = Object.freeze({
  all: ALL,
  /** POST /billing/insurance/cases/search { tab, payerId }: the case list, page by page. */
  cases: ({ tab, payerId, searchNo }) => Object.freeze([...ALL, "cases", Object.freeze({ tab, payerId, searchNo })]),
  /** GET /billing/insurance/cases/:id: one case. */
  case: (id) => Object.freeze([...ALL, "case", id]),
  /** GET /billing/admissions/:id/insurance: the admission's case block. */
  admission: (admissionId) => Object.freeze([...ALL, "admission", admissionId]),
  /** GET /billing/insurance/cases/:id/preauth-form: print data (fetched when Print is pressed). */
  preauth: (id) => Object.freeze([...ALL, "preauth", id]),
  /** GET /billing/insurance/outstanding. */
  outstanding: Object.freeze([...ALL, "outstanding"]),
  /** GET /billing/insurance/deductions?month=. */
  deductions: (month) => Object.freeze([...ALL, "deductions", month]),
  /** GET /billing/insurance/deduction-reasons. */
  deductionReasons: Object.freeze([...ALL, "deduction-reasons"]),
  /** GET /billing/insurance/payer-rules. */
  payerRules: Object.freeze([...ALL, "payer-rules"]),
});
