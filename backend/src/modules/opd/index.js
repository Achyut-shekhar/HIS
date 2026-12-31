// The opd module: OPD visits (the encounter spine, type OPD for now), their
// fee at the cashier, the token and the doctors' queues (Phase 1 slice 3,
// docs/decisions/0006-opd-visit-fee-token-queue.md). It depends on billing (prices,
// charges, receipts) and hr (who may work as a doctor) through their index.js
// files; neither depends on opd. Other code reaches it only through this file.
import { LOOKUP_LIMITS } from "#modules/patients/index.js";
import { opdRouter } from "./opd.router.js";
import { consultationsMonthly, consultationsNewMonthly, waitMedianMonthly } from "./features/visits/visits.monthly.js";
import { opdVisitsMeasure, visitsLeftOpenSignal } from "./features/visits/visits.signals.js";

/**
 * The module as createApp mounts it. `lookupLimits` sizes the per-user patient lookup limit the appointment search draws on (the
 * patients module's own limits by default; tests lower them).
 */
export function createOpdModule({ lookupLimits = LOOKUP_LIMITS } = {}) {
  return { path: "/opd", router: (deps) => opdRouter({ ...deps, lookupLimits }), signals: [visitsLeftOpenSignal()], measures: [opdVisitsMeasure()], monthly: [consultationsMonthly(), consultationsNewMonthly(), waitMedianMonthly()] }; // slices 36, 37: a red flag, a daily number, monthly numbers
}
// For emergency (slice 14): an emergency case is an encounter of type EMERGENCY; its disposition raises an OPD referral; its triage records vitals.
export { createEmergencyEncounter, departmentOptions, listDepartments } from "./features/visits/visits.service.js";
export { reviewAllergies, saveDraft, signNote } from "./features/consultation/consultation.service.js";
export { placeOrders } from "./features/orders/orders.service.js";
// For the inpatient chart (slice 19), handed to the inpatient module by modules/index.js (inpatient never imports opd: opd already imports it):
// the allergy review and the order creation and cancellation OPD and emergency use, as one function each.
export { assertAllergiesReviewed, reviewAllergiesIn } from "./features/consultation/consultation.service.js";
export { cancelItemIn, ORDER_ITEM_SOURCE, placeOrderItemsIn } from "./features/orders/orders.service.js";
export { signPrescription } from "./features/prescriptions/prescriptions.service.js";
// For the queue, follow-up and referral lists (slice 18): the appointments of a day, and the live appointment of a follow-up or a referral.
export { appointmentCountsForDay, cancelFutureAppointmentsOf, liveAppointmentFor, liveAppointmentOfReferral } from "./features/appointments/appointments.service.js";
export { createReferral } from "./features/referrals/referrals.service.js";
export { recordVitalsIn } from "./features/vitals/vitals.service.js";
// For demo-seed.js only (his_dev, behind assertDemoDatabase).
export { seedDemoAppointments, plantAppointmentHistory } from "./seed/demo-appointments.js";
export { seedDemoLeftOpen } from "./seed/demo-left-open.js";
export { seedDemoMoney } from "./seed/demo-money.js";
export { seedDemoOrders } from "./seed/demo-orders.js";
export { seedDemoOutcomes } from "./seed/demo-outcomes.js";
export { seedDemoAdmissionRequests } from "./seed/demo-admission-requests.js";
export { seedDemoPrescriptions } from "./seed/demo-prescriptions.js";
export { seedDemoDispenses } from "./seed/demo-dispenses.js";
export { seedDemoVisits } from "./seed/demo-visits.js";
// For the demo seeds of other modules that need real visits (the lab's), and the demo tidy-up (his_dev, behind assertDemoDatabase).
export { demoClinic, seedDemoTidy } from "./seed/demo-clinic.js";
