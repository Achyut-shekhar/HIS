// The inpatient module: for now only the admission request an OPD doctor raises
// at the end of a visit and the admission desk handles on the current process
// (Phase 1 slice 7, docs/decisions/0010-visit-outcome.md). Beds,
// admissions and the IP number come with Phase 2. opd depends on this module
// (never the reverse); other code reaches it only through this file.
import { censusJob } from "./features/census/census.job.js";
import { expireHoldsJob } from "./features/holds/holds.job.js";
import { depositWaiverKind } from "./features/deposit-waivers/deposit-waiver.kind.js";
import { deathVoidKind } from "./features/stay-ends/death.kind.js";
import { bedSetupKind } from "./features/setup/bed-setup.kind.js";
import { moneySetupKind } from "./features/setup/money-setup.kind.js";
import { inpatientRouter } from "./inpatient.router.js";
import { otRouter } from "./ot.router.js";
import { admissionsFromOpdMeasure, admissionsMeasure, deathsMeasure, dischargesMeasure, lamaMeasure } from "./features/admissions/admissions.measures.js";
import { bedsInServiceMeasure, bedsOccupiedMeasure } from "./features/census/census.measures.js";
import { otSurgeriesMeasure } from "./features/ot-case/ot-case.measures.js";
import { admissionsMonthly, readmissionsMonthly, staysEndedDeathMonthly, staysEndedLamaMonthly, staysEndedMonthly, stayDaysTenthsMonthly } from "./features/admissions/admissions.monthly.js";
import { bookingsCancelledMonthly, bookingsDueMonthly } from "./features/ot-booking/ot-booking.monthly.js";
import { casesClosedMonthly } from "./features/ot-case/ot-case.monthly.js";

/** The operation theatre module (slice 22) as createApp mounts it, under /api/v1/ot: part of the inpatient care code (bookings and cases belong to admissions). */
export function createOtModule() {
  return {
    path: "/ot",
    router: (deps) => otRouter(deps),
    measures: [otSurgeriesMeasure()], // slice 36: a daily number
    monthly: [bookingsDueMonthly(), bookingsCancelledMonthly(), casesClosedMonthly()], // slice 37: monthly measures
  };
}

/** The module as createApp mounts it. */
export function createInpatientModule({ approvals, opd, dischargeExtras = null } = {}) {
  if (!approvals || typeof approvals.registerKind !== "function" || typeof approvals.requestApproval !== "function") {
    throw new TypeError("createInpatientModule needs the app's approvals engine: createInpatientModule({ approvals })");
  }
  // The order and allergy-review functions of opd (slice 19, the chart): opd already depends on this module, so modules/index.js hands them in.
  for (const fn of ["assertAllergiesReviewed", "reviewAllergiesIn", "placeOrderItemsIn", "cancelItemIn", "cancelFutureAppointmentsOf"]) {
    if (!opd || typeof opd[fn] !== "function") throw new TypeError(`createInpatientModule needs opd.${fn}: createInpatientModule({ approvals, opd })`);
  }
  approvals.registerKind(depositWaiverKind); // inpatient.deposit_waiver, before approvals.module() freezes the registry
  approvals.registerKind(bedSetupKind); // inpatient.bed_setup (slice 17)
  approvals.registerKind(moneySetupKind); // inpatient.money_setup (slice 17)
  approvals.registerKind(deathVoidKind); // inpatient.death_void (slice 25)
  return {
    path: "/inpatient",
    router: (deps) => inpatientRouter({ ...deps, approvals, opd, dischargeExtras }),
    jobs: [censusJob(), expireHoldsJob()], // the worker registers the jobs (slice 17)
    measures: [admissionsMeasure(), admissionsFromOpdMeasure(), dischargesMeasure(), deathsMeasure(), lamaMeasure(), bedsOccupiedMeasure(), bedsInServiceMeasure()], // slice 36: daily numbers
    monthly: [staysEndedMonthly(), staysEndedDeathMonthly(), staysEndedLamaMonthly(), stayDaysTenthsMonthly(), admissionsMonthly(), readmissionsMonthly()], // slice 37: monthly measures
  };
}

// For opd's visit outcome: raising, replacing and reading the request that belongs to an outcome.
export {
  cancelRequest, // for the demo seed (the desk's cancel)
  markAdmitted, // for the demo seed (the desk's Admitted)
  cancelForOutcomeChange,
  createAdmissionRequest,
  loadRequestForOutcome,
  summariesOfRequests,
} from "./features/admission-requests/admission-requests.service.js";

// For the demo seed and the test fixtures: bed classes with their provisional deposit rules, and the beds of a ward.
export { BED_CLASS_SEED, ensureBeds, seedInpatientReference } from "./seed/seed-reference.js";
// For billing's deposit features (slice 16, billing part): the admission's deposit status, read through one place.
export { depositStateOf, planningRule } from "./internal/deposit-state.js";
// For the demo seed: the wards, the admissions, and the requests the OPD seed raises for them.
export { DEMO_ADMISSION_REQUESTS, DEMO_DISCHARGE_REQUESTS, DEMO_CONTROL_REQUESTS, DEMO_INSURANCE_REQUESTS, DEMO_RECORD_REQUESTS, DEMO_STAY_END_REQUESTS } from "./seed/demo-requests.js";
export { seedDemoCensus } from "./seed/demo-census.js";
export { DEMO_WARD_UNITS, seedDemoInpatient, seedDemoWards, seedDemoWardUnits } from "./seed/demo-inpatient.js";
// For the demo seed: the two setup proposals (slice 17), left waiting for the medical superintendent and the billing head.
export { seedDemoSetupProposals } from "./seed/demo-setup.js";
// For the demo seed (slice 19, W13): the ward-care cases (notes, observations, intake and output, reassessments, orders), which take opd's functions as `opd`.
export { seedDemoWardCare } from "./seed/demo-ward-care.js";
// For the demo seed (slice 20, M12): the medication cases (orders, verification, dispensing, charted doses, returns), which take opd's functions as `opd`.
export { seedDemoMedication } from "./seed/demo-medication.js";
export { seedDemoHandover } from "./seed/demo-handover.js";
export { seedDemoIcu } from "./seed/demo-icu.js"; // slice 23: the ICU cases (ICU-A to ICU-D), devices through the service as the nurses and the ICU doctor, the past hourly entries planted as the owner
export { seedDemoOt } from "./seed/demo-ot.js"; // slice 22: the OT cases (OT-A to OT-E), through the services as the surgeons, the anaesthetist and the OT nurse
export { plantOtPast } from "./features/ot-case/ot.plant.js";
export { plantHandover } from "./features/handover/handover.plant.js";
export { plantDiet } from "./features/diet/diet.plant.js";
export { plantMedication } from "./features/medication/medication.plant.js";
export { plantNursing } from "./features/nursing/nursing.plant.js";
export { loadScale as loadEarlyWarningScale } from "./features/nursing/scale.js";
export { wardFlags } from "./features/nursing/flags.js";

// For the nursing part of ward care and the demo seed (slice 19): the ward-care permissions and scope, the seen-today flags of a set of
// admissions, and the doctor's services (round notes, orders, the allergy review) which take opd's functions as `opd`.
export { CARE, careRow, careRowOr404, careVisible, lockedCare, seenFlags } from "./internal/ward-care.js";
export { plantRoundNote } from "./features/rounds/rounds.plant.js";
export { amendRound, reviewAllergies as reviewAdmissionAllergies, writeRound, ROUND_SCOPE, ALLERGY_REVIEW_SCOPE } from "./features/rounds/rounds.service.js";
export { cancelItem as cancelInpatientOrderItem, placeOrders as placeInpatientOrders, PLACE_ORDERS_SCOPE as PLACE_INPATIENT_ORDERS_SCOPE } from "./features/ip-orders/ip-orders.service.js";

// For planned discharge (slice 24): the facts and reasons of the final bill's readiness check (pending orders, returns, charge exceptions, missing census dates), read from the
// inpatient, lab, radiology, OT, pharmacy-return and census tables. Billing receives them through modules/index.js (billing never imports inpatient).
export { finalBillFacts, finalBillReadiness, gatePassReadiness, missingCensusDatesOf, NO_BILL_FACTS } from "./features/discharge/discharge.readiness.js";
// The discharge permission codes (for the parts that add the gate pass, final bill and departure).
export { DISCHARGE as DISCHARGE_PERMISSIONS } from "./features/discharge/discharge.scope.js";
// For billing's bill account and final bill (slice 24): the readiness reasons and clinical facts as one object, handed to createBillingModule as `dischargeFacts`.
export { dischargeFactsForBilling } from "./features/discharge/discharge.billing-facts.js";
export { seedDemoStayEnds } from "./seed/demo-stay-ends.js"; // slice 25: the stay-end cases SE-A to SE-G (LAMA, death, referral, absconding and their reviews), through the real services (the arrivals planted as the owner)
export { seedDemoDischarge } from "./seed/demo-discharge.js"; // slice 24: the planned-discharge cases DC-A to DC-F, through the real services (the past of one planted as the owner)
export { seedDemoRecordStays } from "./seed/demo-record-stays.js"; // slice 26: the ended stays of the medical records cases MR-A to MR-G (discharges, a death, three LAMAs), through the real services (the past planted as the owner)
export { seedDemoBillingControls } from "./seed/demo-billing-controls.js"; // slice 28: the cases CN-A to CN-D, IB-A, NB-A and LIM-A
export { seedDemoBillingInsurance } from "./seed/demo-billing-insurance.js"; // slice 27: the cases PK-A, PK-B, INS-A to INS-G and PAY-A, through the real services (the past planted as the owner)
