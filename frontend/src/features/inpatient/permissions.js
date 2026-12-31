// The inpatient permissions the screens check (the server checks the same on
// every request).
// Hospital-wide (the admission desk, slice 7 and 16):
// - admissionRequestRead / admissionRequestHandle: the desk's request list; Admitted or Cancel on a request.
// - admissionManage: start an admission, estimate, consent, reserve, allot, wristband, cancel, hold a bed for a transfer.
// - operationsRead: the bed operations board.
// For any unit (the server narrows what each user sees to their wards or department):
// - admissionRead: an admission and the admissions list (ward nurses: their unit's; doctors: their department's).
// - bedRead: the bed board. wardCare: receive a patient or transfer, block and unblock a bed.
// - transferRequest: a doctor asks for a transfer and cancels it. housekeepingWork: start cleaning, mark a bed ready.
// - depositWaiverPropose: Ask for a deposit waiver.
// - censusRead (hospital-wide): the midnight census list and a day's page. censusRerun: Run again (billing head).
// - bedSetupPropose / bedSetupApprove (hospital-wide): bed setup, the admission desk asks and the medical superintendent decides.
// - moneySetupPropose / moneySetupApprove (hospital-wide): room classes and deposits, the billing executive asks and the billing head decides.
// Ward care (slice 19), for any unit or department (the server narrows): chartRead opens an inpatient's chart; roundWrite writes and
// amends your own round notes; orderPlace places and cancels lab and imaging orders; observationRecord records observations,
// intake and output and risk reassessments; ewsReview records a doctor's review of a high early-warning score; roundsOversee
// opens Ward rounds (head of department for a department, medical superintendent for all).
// Medication loop (slice 20): medicationOrder orders, changes and stops medicines for a department (doctors); medicationAdminister
// charts doses and returns medicines for a ward (ward nurses).
export const INPATIENT_PERMISSIONS = Object.freeze({
  admissionRequestRead: "inpatient.admission_request.read",
  admissionRequestHandle: "inpatient.admission_request.handle",
  admissionRead: "inpatient.admission.read",
  admissionManage: "inpatient.admission.manage",
  bedRead: "inpatient.bed.read",
  wardCare: "inpatient.ward.care",
  transferRequest: "inpatient.transfer.request",
  housekeepingWork: "inpatient.housekeeping.work",
  operationsRead: "inpatient.operations.read",
  depositWaiverPropose: "inpatient.deposit_waiver.propose",
  depositWaiverApprove: "inpatient.deposit_waiver.approve",
  deathVoidPropose: "inpatient.death.void.propose",
  deathVoidApprove: "inpatient.death.void.approve",
  stayEndRead: "inpatient.stay_end.read",
  deathRegistrar: "inpatient.death.registrar",
  censusRead: "inpatient.census.read",
  censusRerun: "inpatient.census.rerun",
  bedSetupPropose: "inpatient.bed_setup.propose",
  bedSetupApprove: "inpatient.bed_setup.approve",
  moneySetupPropose: "inpatient.money_setup.propose",
  moneySetupApprove: "inpatient.money_setup.approve",
  chartRead: "inpatient.chart.read",
  roundWrite: "inpatient.round.write",
  orderPlace: "inpatient.order.place",
  observationRecord: "inpatient.observation.record",
  ewsReview: "inpatient.ews.review",
  roundsOversee: "inpatient.rounds.oversee",
  medicationOrder: "inpatient.medication.order",
  medicationAdminister: "inpatient.medication.administer",
  // Handover, diet and kitchen (slice 21). handoverWrite writes, hands over and accepts a ward's nursing handover (for a unit: ward
  // nurses); handoverOversee opens the Handovers page and closes a handover with a reason (hospital-wide: nursing superintendent);
  // dietOrder orders and changes a diet (ward nurses for their unit, dieticians hospital-wide); kitchenList opens the kitchen list.
  handoverWrite: "inpatient.handover.write",
  handoverOversee: "inpatient.handover.oversee",
  dietOrder: "inpatient.diet.order",
  kitchenList: "inpatient.kitchen.list",
});
