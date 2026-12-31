// The words for the line codes a stale approval names. Its own module: the
// app shell needs it (app/approval-kinds.js), so it is loaded up front, and
// the rest of words.js stays in the lazy billing screens.

/** The line codes a stale approval names (409 tariff_change_stale, catalogue_change_stale), in words. */
export const LINE_CODE_WORDS = Object.freeze({
  // tariff lines
  unknown_price_list: "the price list no longer exists",
  unknown_service: "the service no longer exists",
  service_pending: "the service is still waiting for approval",
  unknown_doctor: "the staff member no longer exists",
  price_list_inactive: "the price list has been deactivated",
  service_inactive: "the service has been deactivated",
  doctor_not_eligible: "the doctor can no longer have their own price",
  doctor_price_not_allowed: "the service no longer takes doctor-specific prices",
  changed_since_proposed: "it has changed since this was proposed",
  no_change: "the price is already this amount",
  nothing_to_end: "there is no price to end",
  price_in_force_today: "a price started today",
  later_change_exists: "a later change is already approved",
  // catalogue lines
  code_taken: "the code is now taken",
  cash_list: "the cash list is never deactivated",
  unknown_department: "the department is no longer active",
  doctor_prices_exist: "doctor-specific prices exist",
  prices_in_force: "it now has prices in force",
});
