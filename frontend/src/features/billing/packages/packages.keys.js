// TanStack Query keys of the packages and payer screens (slice 27). They sit under ["billing"], so a decision that empties
// billingKeys.all (the approvals wiring) reads them again too. Keys hold fixed words and random ids, never patient data.
import { billingKeys } from "../billing.keys.js";

export const packageKeys = Object.freeze({
  /** GET /billing/payers: the active price lists to choose as payer. */
  payers: Object.freeze([...billingKeys.all, "payers"]),
  /** GET /billing/packages?status=: the package list. */
  list: (status = null) => Object.freeze([...billingKeys.all, "packages", Object.freeze({ status })]),
  /** GET /billing/packages/:id: one package with versions and prices. */
  one: (id) => Object.freeze([...billingKeys.all, "package", id]),
});
