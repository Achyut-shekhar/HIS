// The demo seed, as a function the script (scripts/seed-demo.js) calls and a
// test can check. Order matters: DEMO_PASSWORD, when set, is checked first
// (before any query). The guard runs next, on the same client that writes, so
// nothing is written anywhere but his_dev (as his_app, outside production).
// Then: the platform reference data and roles (so a re-run gives
// an older his_dev the billing roles and the cashier's billing.tariff.read,
// and marks doctor and pharmacist as clinical), the demo logins with every
// role but the clinical ones, the professional registrations of the demo
// doctor and pharmacist (entered by pooja.bhatt, verified by meenakshi.dobhal), the
// clinical roles (the database refuses them without a current registration),
// the demo patients, and the demo billing data (catalogue, prices, two
// waiting requests and the OPD consultations, all through maker-checker; a
// doctor's price needs the doctor role, so billing comes last).
import { hospitalDate } from "@his/shared/dates";
import { seedDemoLab, seedDemoLabSetups, seedDemoWardLab, seedDemoWardLabAmend } from "#modules/lab/index.js";
import { seedDemoRecords, seedDemoRecordsMasters } from "#modules/records/index.js";
import { seedDemoCompliance, seedDemoFacilities } from "#modules/facilities/index.js";
import { seedDemoFeedback, seedDemoIncidents } from "#modules/quality/index.js";
import { createModules } from "#modules/index.js";
import { seedDemoMis, seedDemoMisStaff, seedDemoMonthly } from "#modules/mis/index.js";
import { seedDemoRadiology, seedDemoRadiologySetups, seedDemoWardRadiology } from "#modules/radiology/index.js";
import { seedDemoBilling, seedDemoBillingExtras, seedDemoInsurerProcedurePrices, seedDemoPackages, seedDemoCashierDay, seedDemoDayClose, seedDemoEmergencyConsultation, seedDemoLatePrice, seedDemoOtServices, seedDemoRoomServices } from "#modules/billing/index.js";
import { seedDemoEmergencyStaff, seedDemoExtraStaff, seedDemoHandoverStaff, seedDemoIcuStaff, seedDemoInpatientStaff, seedDemoOpdCoordinatorStaff, seedDemoOtStaff, seedDemoPharmacyStaff, seedDemoRecordsStaff, seedDemoRegistrations, seedDemoStoresStaff, seedDemoWardCareStaff, seedDemoComplianceStaff, seedDemoFacilitiesStaff, seedDemoLifecycle, seedDemoLifecycleStaff, seedDemoWorkforce, seedDemoWorkforceStaff } from "#modules/hr/index.js";
import { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn, seedDemoAdmissionRequests, seedDemoAppointments, seedDemoDispenses, seedDemoLeftOpen, seedDemoMoney, seedDemoTidy, seedDemoOrders, seedDemoOutcomes, seedDemoPrescriptions, seedDemoVisits } from "#modules/opd/index.js";
import { DEMO_MLC_RECORDS_CASE, DEMO_MLC_REQUEST_NOTE, seedDemoEmergency, seedDemoMlcAdmission } from "#modules/emergency/index.js";
import { DEMO_CONTROL_REQUESTS, DEMO_DISCHARGE_REQUESTS, DEMO_INSURANCE_REQUESTS, DEMO_RECORD_REQUESTS, DEMO_STAY_END_REQUESTS, seedDemoBillingControls, seedDemoBillingInsurance, seedDemoRecordStays, seedDemoStayEnds, seedDemoCensus, seedDemoDischarge, seedDemoHandover, seedDemoIcu, seedDemoInpatient, seedDemoMedication, seedDemoOt, seedDemoSetupProposals, seedDemoWardCare, seedDemoWards, seedDemoWardUnits } from "#modules/inpatient/index.js";
import { seedDemoFormularyMasters, seedDemoOtStock, seedDemoStock, seedDemoStores, seedPharmacy } from "#modules/pharmacy/index.js";
import { seedDemoMerges, seedDemoPatients } from "#modules/patients/index.js";
import { assertUtcSessions } from "#platform/db/client.js";
import { assertDemoDatabase } from "#platform/seed/demo-guard.js";
import { DEMO_PASSWORD_ENV, demoPasswordFrom, grantDemoClinicalRoles, seedDemoStaff } from "#platform/seed/demo-staff.js";
import { seedPlatform } from "#platform/seed/platform-seed.js";

/**
 * Seeds his_dev for a demo. Returns { database, users, registrations,
 * clinicalGrants, patients, billing }: users as seedDemoStaff reports them
 * (with one-time random passwords, or sharedPassword: true when
 * env.DEMO_PASSWORD gave the password), the rest as seedDemoRegistrations,
 * grantDemoClinicalRoles, seedDemoPatients and seedDemoBilling report them.
 */
export async function runDemoSeed({ prisma, env, resetPasswords = false, now = () => new Date(), skipRecords = false, skipBillingInsurance = false, skipBillingControls = false, skipStores = false, skipWorkforce = false, skipLifecycle = false, skipFacilities = false, skipCompliance = false, skipIncidents = false, skipFeedback = false, skipMis = false, skipMonthly = false }) {
  const password = demoPasswordFrom(env);
  const database = await assertDemoDatabase(prisma, env);
  await assertUtcSessions(prisma);
  await seedPlatform(prisma);
  await seedPharmacy(prisma);
  const users = await seedDemoStaff(prisma, { resetPasswords, password, now });
  const registrations = await seedDemoRegistrations(prisma, { now });
  const clinicalGrants = await grantDemoClinicalRoles(prisma, { now });
  // More staff for the Hospital HR cases and two more doctors (the e2e suite seeds only the 11 logins above).
  const extraStaff = await seedDemoExtraStaff(prisma, { now, resetPasswords, password });
  const patients = await seedDemoPatients(prisma, { today: hospitalDate(now()) });
  const billing = await seedDemoBilling(prisma, { now });
  // A his_dev seeded before slice 14 holds the emergency consultation under MEDICINE: moved to the emergency department (maker-checker).
  const emergencyConsultation = await seedDemoEmergencyConsultation(prisma, { now });
  // The other two panel types, Orthopaedics and the catalogue cases of Billing 1 (a doctor's price needs the doctor role: after the staff).
  const billingExtras = await seedDemoBillingExtras(prisma, { now });
  // Yesterday's cashier session (Rohit Bisht) is closed before his session for today opens in the later seeds.
  const dayClose = await seedDemoDayClose(prisma, { now });
  // A his_dev seeded on an earlier day: his session of that day is still open, and every payment below would be refused in it
  // (session_stale). He closes it, the cash counted as expected, and opens today's.
  const cashierDay = await seedDemoCashierDay(prisma, { now });
  // Slice 13: a Laboratory or Radiology service with no definition cannot be ordered, so the definitions come first: the demo
  // tests and studies (PROVISIONAL) and the setup cases (a special stain approved, a Ferritin definition waiting, an approved range
  // set, a rejected one; X-ray chest with a new version, Ultrasound abdomen's waiting), proposed and approved as the lab and radiology staff.
  const setups = { lab: await seedDemoLabSetups(prisma, { now }), radiology: await seedDemoRadiologySetups(prisma, { now }) };
  const orders = await seedDemoOrders(prisma, { now });
  const prescriptions = await seedDemoPrescriptions(prisma, { now });
  const stock = await seedDemoStock(prisma, { now });
  const dispenses = await seedDemoDispenses(prisma, { now });
  const outcomes = await seedDemoOutcomes(prisma, { now });
  const leftOpen = await seedDemoLeftOpen(prisma, { now });
  const money = await seedDemoMoney(prisma, { now });
  // Today's OPD across three doctors in two departments (Front office and OPD 3-4).
  const visits = await seedDemoVisits(prisma, { now });
  // Slice 10b: the evening consultation's price arrives late (so the exceptions its visits made can be priced), and an
  // earlier business day is closed.
  const latePrice = await seedDemoLatePrice(prisma, { now });
  // Slice 11: the laboratory's cases for today (the lab staff, the test definitions, every state of a test), then the tidy-up:
  // no doctor is left with more than one patient "in consultation".
  const lab = await seedDemoLab(prisma, { now });
  const radiology = await seedDemoRadiology(prisma, { now });
  const tidy = await seedDemoTidy(prisma, { now });
  // Slice 13: the formulary masters (a waiting new medicine and vendor, an approved brand change, dose rules version 2, a vendor
  // deactivated). After the prescriptions and dispenses, so those keep the rule set and vendor they were made with.
  const formulary = await seedDemoFormularyMasters(prisma, { now });
  // Slice 14: the emergency department's people (the desk, two nurses, two doctors, the head of department, the quality team),
  // then its cases, through the real services as those people. Last: the cases use the lab, pharmacy and billing set-ups above.
  const emergencyStaff = await seedDemoEmergencyStaff(prisma, { now, resetPasswords, password });
  const emergency = await seedDemoEmergency(prisma, { now });
  // Slice 15: the medical records officer, then the patient merges (proposed by the front office and the emergency desk, decided by the officer).
  const recordsStaff = await seedDemoRecordsStaff(prisma, { now, resetPasswords, password });
  const merges = await seedDemoMerges(prisma, { now });
  // Slice 18: the OPD coordinator, then the doctors' weekly sessions and the appointments of every case (yesterday's need the owner connection).
  const opdCoordinatorStaff = await seedDemoOpdCoordinatorStaff(prisma, { now, resetPasswords, password });
  const appointments = await seedDemoAppointments(prisma, { now, env });
  // Slice 16: the room rates (billing), the wards with their beds and deposit rules, the ward nurses and the housekeeping supervisor, the
  // admission requests the wards need, then the admissions in every state, through the real services as those people.
  const roomServices = await seedDemoRoomServices(prisma, { now });
  const wardUnits = await seedDemoWardUnits(prisma);
  const inpatientStaff = await seedDemoInpatientStaff(prisma, { now, resetPasswords, password });
  // Slice 19: the head of the Medicine department (a login for Ward rounds and the chart).
  const wardCareStaff = await seedDemoWardCareStaff(prisma, { now, resetPasswords, password });
  // Slice 21: the nursing superintendent, the incoming ward nurse of the medical ward, the dietician and the kitchen supervisor (after the wards exist).
  const handoverStaff = await seedDemoHandoverStaff(prisma, { now, resetPasswords, password });
  const wards = await seedDemoWards(prisma);
  const admissionRequests = await seedDemoAdmissionRequests(prisma, { now });
  const inpatient = await seedDemoInpatient(prisma, { now });
  // Slice 17: back-dated stays and the midnight censuses on them (needs the owner connection; skipped without it).
  const census = await seedDemoCensus(prisma, { now, env, admissions: inpatient.admissions ?? [] });
  // Slice 17: a bed setup proposal and a money setup proposal, both left waiting (W13).
  const setupProposals = await seedDemoSetupProposals(prisma, { now });
  // Slice 19: ward care on the demo admissions in the ward: round notes, observations with their early-warning scores, intake and output,
  // reassessments (planted in the past: needs the owner connection), and the inpatient orders through the real services, collected and released
  // by the lab and booked by radiology.
  const wardCare = await seedDemoWardCare(prisma, { now, env, opd: { assertAllergiesReviewed, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn } });
  const wardLab = await seedDemoWardLab(prisma, { now, items: wardCare.orders });
  const wardRadiology = await seedDemoWardRadiology(prisma, { now, items: wardCare.orders });
  // Slice 20: the second pharmacist (the high-alert second check needs a different one), then the medicines: orders, verification, dispensing to the
  // ward, charted doses, returns and their credit, through the real services as the doctors, the pharmacists and the ward nurse.
  const pharmacyStaff = await seedDemoPharmacyStaff(prisma, { now, resetPasswords, password });
  const medication = await seedDemoMedication(prisma, { now, env, opd: { assertAllergiesReviewed, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn } });
  // Slice 21: nursing handover (HO1 to HO3) and diet (DT-A to DT-D, the kitchen's acknowledgement) on the ward admissions, after the medicines.
  const handover = await seedDemoHandover(prisma, { now, env });
  // Slice 22: the OT anaesthetist and nurse, the OT services with their prices (maker and checker), the consumables and implants with the stock in the OT store, then the
  // cases OT-A to OT-E through the real services as the surgeons, the anaesthetist and the OT nurse (the past of two of them is planted as the database owner).
  const otStaff = await seedDemoOtStaff(prisma, { now, resetPasswords, password });
  const otServices = await seedDemoOtServices(prisma, { now });
  const otStock = await seedDemoOtStock(prisma, { now });
  const ot = await seedDemoOt(prisma, { now, env });
  // Slice 23: the ICU doctor (icu_doctor for the HDU and the ICU), then the cases ICU-A to ICU-D: the devices through the real service as the ICU nurse, the ICU doctor and
  // the ward nurse, the past hourly entries planted as the database owner (skipped without it).
  const icuStaff = await seedDemoIcuStaff(prisma, { now, resetPasswords, password });
  const icu = await seedDemoIcu(prisma, { now, env });
  // Slice 24: six more admission requests through OPD (skipped when there are not enough patients), then the discharge cases DC-A to DC-F through the real services.
  const dischargeRequests = await seedDemoAdmissionRequests(prisma, { now, requests: DEMO_DISCHARGE_REQUESTS, soft: true });
  const discharge = await seedDemoDischarge(prisma, { now, opd: { assertAllergiesReviewed, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn }, wardLab: seedDemoWardLab });
  // Slice 25: the stay-end cases SE-A to SE-G (LAMA, death, referral, absconding and their reviews). They need the owner connection (the arrivals are planted in the past), so
  // nothing of them is made without it. SE-D comes from a new emergency case marked MLC, the other six requests through OPD; then the cases through the real services.
  const ownerConnection = Boolean(env?.MIGRATION_DATABASE_URL);
  const mlcAdmission = ownerConnection ? await seedDemoMlcAdmission(prisma, { now }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const stayEndRequests = ownerConnection ? await seedDemoAdmissionRequests(prisma, { now, requests: DEMO_STAY_END_REQUESTS, soft: true }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const stayEnds = await seedDemoStayEnds(prisma, { now, env, opd: { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn }, wardLab: seedDemoWardLab, mlcRequestNote: DEMO_MLC_REQUEST_NOTE });
  // Slice 26: the medical records cases MR-A to MR-G. The ICD-10 codes (injuries, road traffic causes, causes of death) and the local procedure list first (the requests' diagnosis
  // codes are foreign keys), then six requests through OPD and a second emergency case marked MLC (MR-D), the stays admitted and ended through the real services (the past planted
  // as the owner: skipped without the owner connection), then the officer's work on them and the releases of copies.
  const notSeeded = { skipped: true, reason: "NOT_REQUESTED" }; // skipRecords: the seed as a his_dev older than slice 26 had it (the upgrade test)
  const recordsMasters = skipRecords ? notSeeded : await seedDemoRecordsMasters(prisma);
  const recordRequests = skipRecords ? notSeeded : ownerConnection ? await seedDemoAdmissionRequests(prisma, { now, requests: DEMO_RECORD_REQUESTS, soft: true }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const recordsMlcAdmission = skipRecords ? notSeeded : ownerConnection ? await seedDemoMlcAdmission(prisma, { now, spec: DEMO_MLC_RECORDS_CASE }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const recordStays = skipRecords ? notSeeded : await seedDemoRecordStays(prisma, { now, env, opd: { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn }, wardLab: seedDemoWardLab, mlcRequestNote: DEMO_MLC_RECORDS_CASE.note });
  const records = skipRecords ? notSeeded : await seedDemoRecords(prisma, { now, env, requests: [...DEMO_RECORD_REQUESTS.map(({ key, note }) => ({ key, note })), { key: "MR-D", note: DEMO_MLC_RECORDS_CASE.note }], labAmend: seedDemoWardLabAmend });
  // Slice 27: the packages with their prices (maker and checker, a later version and one change left waiting), then the cases PK-A, PK-B, INS-A to INS-G and PAY-A: ten requests through OPD
  // (skipped when there are not enough patients), the stays admitted and moved through the billing and insurance services (the past planted as the owner: skipped without the owner connection).
  const skippedBillingInsurance = { skipped: true, reason: "NOT_REQUESTED" }; // skipBillingInsurance: the seed as a his_dev older than slice 27 had it (the upgrade test)
  const insurerPrices = skipBillingInsurance ? skippedBillingInsurance : await seedDemoInsurerProcedurePrices(prisma, { now });
  const packages = skipBillingInsurance ? skippedBillingInsurance : await seedDemoPackages(prisma, { now });
  const insuranceRequests = skipBillingInsurance ? skippedBillingInsurance : ownerConnection ? await seedDemoAdmissionRequests(prisma, { now, requests: DEMO_INSURANCE_REQUESTS, soft: true }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const billingInsurance = skipBillingInsurance ? skippedBillingInsurance : await seedDemoBillingInsurance(prisma, { now, env, opd: { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn }, wardLab: seedDemoWardLab });
  const skippedControls = { skipped: true, reason: "NOT_REQUESTED" }; // skipBillingControls: the seed as a his_dev older than slice 28 had it (the upgrade test)
  const controlRequests = skipBillingControls || skipBillingInsurance ? skippedControls : ownerConnection ? await seedDemoAdmissionRequests(prisma, { now, requests: DEMO_CONTROL_REQUESTS, soft: true }) : { skipped: true, reason: "NO_OWNER_CONNECTION" };
  const billingControls = skipBillingControls || skipBillingInsurance ? skippedControls : await seedDemoBillingControls(prisma, { env, opd: { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn }, wardLab: seedDemoWardLab });
  // Slice 29: the store keeper, the purchase officer and the materials manager, then the stores cases (reorder levels, rate contracts, PO-A to PO-D, RC-A, IND-A to IND-C, CNT-A, CNT-B, EXP-A, NF-A, NF-B, LIMP-A) through
  // the real services as them and the pharmacy staff; two parts of the past (the bounces, the expired batch) are planted as the owner and skipped without it.
  const skippedStores = { skipped: true, reason: "NOT_REQUESTED" }; // skipStores: the seed as a his_dev older than slice 29 had it (the upgrade test)
  const storesStaff = skipStores ? skippedStores : await seedDemoStoresStaff(prisma, { now, resetPasswords, password });
  const stores = skipStores ? skippedStores : await seedDemoStores(prisma, { now, env });
  // Slice 30: the nurses and doctors the rosters need, then norms for the units and the Medicine department and the cases RO-A to RO-C, AT-A, AT-B, LV-A to LV-C, SW-A and SW-B,
  // through the real services as the nursing superintendent, the head of Medicine, the HR manager and executive and the nurses themselves (nothing is planted as the owner).
  const skippedWorkforce = { skipped: true, reason: "NOT_REQUESTED" }; // skipWorkforce: the seed as a his_dev older than slice 30 had it (the upgrade test)
  const workforceStaff = skipWorkforce ? skippedWorkforce : await seedDemoWorkforceStaff(prisma, { now, resetPasswords, password });
  const workforce = skipWorkforce ? skippedWorkforce : await seedDemoWorkforce(prisma, { now });
  // Slice 31: the people and the cases TR-A to TR-C (training), RN-A to RN-C (renewals) and EX-A to EX-D (exits), through the real services as HR, the medical superintendent and the clearing
  // functions; a session held yesterday, a registration that has run out and a person who left three days ago are planted (see demo-lifecycle.js; the registrations need the owner connection).
  const skippedLifecycle = { skipped: true, reason: "NOT_REQUESTED" }; // skipLifecycle: the seed as a his_dev older than slice 31 had it (the upgrade test)
  const lifecycleStaff = skipLifecycle ? skippedLifecycle : await seedDemoLifecycleStaff(prisma, { now, resetPasswords, password });
  const lifecycle = skipLifecycle ? skippedLifecycle : await seedDemoLifecycle(prisma, { now, env });
  // Slice 32: the facilities manager, the maintenance technician and the biomedical engineer, then the assets (with contracts, PM and calibrations), the requests MR-A to MR-F and the biomedical cases BM-A to BM-F, through the
  // real services as them, the ward nurses and the engineer; MR-A's past is planted as the owner (skipped without it) and its escalation written by the job's own handler (see facilities/seed/demo-facilities.js).
  const skippedFacilities = { skipped: true, reason: "NOT_REQUESTED" }; // skipFacilities: the seed as a his_dev older than slice 32 had it (the upgrade test)
  const facilitiesStaff = skipFacilities ? skippedFacilities : await seedDemoFacilitiesStaff(prisma, { now, resetPasswords, password });
  const facilities = skipFacilities ? skippedFacilities : await seedDemoFacilities(prisma, { now, env });
  // Slice 33: a housekeeping staff member, the administration head and the biomedical waste in-charge (and the supervisor's second role), then the cases HK-A to HK-D (cleaning rounds), BW-A to BW-E (biomedical waste),
  // LC-A to LC-F (licences) and SD-A to SD-D (statutory duties), through the real services as them; the past is planted as the owner (skipped without it), HK-B's Missed round and the alerts by the jobs' own handlers
  // (see facilities/seed/demo-compliance.js). After slice 32's step: LC-C and SD-B link its CT scanner and generator.
  const skippedCompliance = { skipped: true, reason: "NOT_REQUESTED" }; // skipCompliance (or skipFacilities, whose people and assets the step needs): the seed as a his_dev older than slice 33 had it (the upgrade test)
  const complianceStaff = skipCompliance || skipFacilities ? skippedCompliance : await seedDemoComplianceStaff(prisma, { now, resetPasswords, password });
  const compliance = skipCompliance || skipFacilities ? skippedCompliance : await seedDemoCompliance(prisma, { now, env });
  // Slice 34: the incident cases IN-A to IN-F and the alert cases AL-A to AL-D (critical values and findings through the real services; the escalations by the job's own handler, run at past clocks) and one changed
  // acknowledgement time, after the laboratory and radiology steps whose critical values they use (see quality/seed/demo-incidents.js).
  const skippedIncidents = { skipped: true, reason: "NOT_REQUESTED" }; // skipIncidents: the seed as a his_dev older than slice 34 had it (the upgrade test)
  const incidents = skipIncidents ? skippedIncidents : await seedDemoIncidents(prisma, { now, env });
  // Slice 35: the answers of patients (paper and online, three departments, the last 60 days), the complaint cases CP-A to CP-G and one open feedback slip (see quality/seed/demo-feedback.js). After slice 34: the
  // complaint alerts use the alert engine and its settings, and the completed visits and ended stays are the earlier steps'.
  const skippedFeedback = { skipped: true, reason: "NOT_REQUESTED" }; // skipFeedback: the seed as a his_dev older than slice 35 had it (the upgrade test)
  const feedback = skipFeedback ? skippedFeedback : await seedDemoFeedback(prisma, { now, env });
  // Slice 36: the president's login (EMP-1085), the frozen numbers of the 8 days before today, one restatement (a late emergency arrival), a shadow digest, the audience set LIVE from today, one rule changed by the medical
  // superintendent and today's LIVE digest. Last: the signals read what every earlier step made (see mis/seed/demo-mis.js).
  const skippedMis = { skipped: true, reason: "NOT_REQUESTED" }; // skipMis: the seed as a his_dev older than slice 36 had it (the upgrade test)
  const misStaff = skipMis ? skippedMis : await seedDemoMisStaff(prisma, { now, resetPasswords, password });
  const misRegistries = skipMis ? null : createModules().find((m) => m.path === "/mis").registries;
  // Slice 37: the KPI definitions (proposed by garima.rana, signed by mahesh.dangwal, two left unsigned, one proposal waiting), the audience LIVE from last month, last month's pack by the real builder and two
  // queries on one doctor's scorecard, one answered (see mis/seed/demo-monthly.js). The definitions come before the daily digest, so its derived figures read signed
  // definitions; the pack after the daily numbers, since it freezes and reads them.
  const skippedMonthly = { skipped: true, reason: "NOT_REQUESTED" }; // skipMonthly: the seed as a his_dev older than slice 37 had it (the upgrade test)
  const monthlyDefinitions = skipMis || skipMonthly ? skippedMonthly : await seedDemoMonthly(prisma, { now, registries: misRegistries, part: "definitions" });
  const mis = skipMis ? skippedMis : await seedDemoMis(prisma, { now, registries: misRegistries });
  const monthlyPack = skipMis || skipMonthly || monthlyDefinitions.skipped ? null : await seedDemoMonthly(prisma, { now, registries: misRegistries, part: "pack" });
  const monthly = monthlyPack ? { ...monthlyPack, definitions: monthlyDefinitions.definitions, waiting: monthlyDefinitions.waiting } : monthlyDefinitions;
  return { database, users, registrations, clinicalGrants, extraStaff, patients, billing, emergencyConsultation, billingExtras, orders, prescriptions, stock, dispenses, outcomes, leftOpen, money, visits, latePrice, dayClose, cashierDay, lab, radiology, tidy, setups, formulary, emergencyStaff, emergency, recordsStaff, merges, opdCoordinatorStaff, appointments, roomServices, wardUnits, inpatientStaff, wards, admissionRequests, inpatient, census, setupProposals, wardCareStaff, wardCare, wardLab, wardRadiology, pharmacyStaff, medication, handoverStaff, handover, otStaff, otServices, otStock, ot, icuStaff, icu, dischargeRequests, discharge, mlcAdmission, stayEndRequests, stayEnds, recordsMasters, recordRequests, recordsMlcAdmission, recordStays, records, insurerPrices, packages, insuranceRequests, billingInsurance, controlRequests, billingControls, storesStaff, stores, workforceStaff, workforce, lifecycleStaff, lifecycle, facilitiesStaff, facilities, complianceStaff, compliance, incidents, feedback, misStaff, mis, monthly };
}

/**
 * The logins the summary prints, from runDemoSeed's result: { users, moreLogins }. `users` are the first demo logins;
 * `moreLogins` the staff later slices added (the extra doctors, emergency, medical records, the wards), through IT's real
 * services, without the HR cases nobody has the password of. The login screen's demo list (demo-logins.js) is checked
 * against these in demo-seed.test.js.
 */
export function printedDemoLogins({ users = [], extraStaff = null, emergencyStaff = null, recordsStaff = null, opdCoordinatorStaff = null, inpatientStaff = null, wardCareStaff = null, pharmacyStaff = null, handoverStaff = null, otStaff = null, icuStaff = null, storesStaff = null, workforceStaff = null, lifecycleStaff = null, facilitiesStaff = null, complianceStaff = null, misStaff = null }) {
  const moreLogins = [extraStaff, emergencyStaff, recordsStaff, opdCoordinatorStaff, inpatientStaff, wardCareStaff, pharmacyStaff, handoverStaff, otStaff, icuStaff, storesStaff, workforceStaff, lifecycleStaff, facilitiesStaff, complianceStaff, misStaff].flatMap((r) => r?.logins ?? []);
  return { users, moreLogins };
}

/**
 * What the script prints about a run, as lines. A random password appears
 * once, here; a shared one (DEMO_PASSWORD) never does: the report does not hold it.
 */
export function demoSeedSummary({ database, users, registrations = [], clinicalGrants = [], extraStaff = null, patients, billing, emergencyConsultation = "kept", billingExtras = null, orders, prescriptions, stock, dispenses, outcomes, leftOpen, money, visits = null, latePrice, dayClose, cashierDay = null, lab = null, radiology = null, tidy = null, setups = null, formulary = null, emergencyStaff = null, emergency = null, recordsStaff = null, merges = null, opdCoordinatorStaff = null, appointments = null, inpatientStaff = null, wards = null, admissionRequests = null, inpatient = null, census = null, wardCareStaff = null, wardCare = null, wardLab = null, wardRadiology = null, pharmacyStaff = null, medication = null, handoverStaff = null, handover = null, otStaff = null, otServices = null, otStock = null, ot = null, icuStaff = null, icu = null, discharge = null, stayEnds = null, records = null, storesStaff = null, workforceStaff = null, lifecycleStaff = null, lifecycle = null, facilitiesStaff = null, facilities = null, complianceStaff = null, compliance = null, incidents = null, feedback = null, misStaff = null, mis = null, monthly = null }) {
  const loginLine = (u) => {
    const what = u.password
      ? `password: ${u.password}`
      : u.sharedPassword
        ? `password: set from ${DEMO_PASSWORD_ENV}`
        : "existing password kept (add -- --reset-passwords for a new one)";
    return `  ${u.username.padEnd(18)} ${u.role.padEnd(18)} ${what}`;
  };
  const lines = [`Demo data is in ${database}.`, "", "Demo logins (each role granted hospital-wide):", ...users.map(loginLine)];
  const { moreLogins } = printedDemoLogins({ users, extraStaff, emergencyStaff, recordsStaff, opdCoordinatorStaff, inpatientStaff, wardCareStaff, pharmacyStaff, handoverStaff, otStaff, icuStaff, storesStaff, workforceStaff, lifecycleStaff, facilitiesStaff, complianceStaff, misStaff });
  if (moreLogins.length > 0) {
    lines.push("", "More demo logins (the emergency head of department holds the emergency unit only, surendra.panwar heads Medicine; each ward nurse, two wards):", ...moreLogins.map(loginLine));
  }
  if ([...users, ...moreLogins].some((u) => u.password)) {
    lines.push("", "Passwords are shown only now. Keep them out of chats, tickets and commits; they work only on his_dev.");
  }
  if (extraStaff) {
    const created = extraStaff.staff.filter((s) => s.outcome === "created").map((s) => s.username);
    const hrCases = extraStaff.staff.map((s) => s.username).filter((u) => !(extraStaff.logins ?? []).some((l) => l.username === u));
    const waiting = extraStaff.grants.filter((g) => g.outcome === "waiting").map((g) => `${g.username} (${g.role})`);
    const unverified = extraStaff.registrations.filter((r) => r.outcome === "waiting").map((r) => r.username);
    lines.push(
      "",
      created.length > 0
        ? `More staff: ${created.join(", ")}. The HR cases among them (${hrCases.join(", ")}) have logins nobody has the password of: an IT administrator resets one to use it.`
        : "More staff: already there; none added.",
      `Waiting: a registration for meenakshi.dobhal to verify (${unverified.join(", ") || "none"}); a role for the second IT administrator to approve (${waiting.join(", ") || "none"}). Last working days cannot be set yet (the staff exit is a later slice).`,
    );
  }
  lines.push("");
  const verified = registrations.filter((r) => r.outcome === "verified");
  lines.push(
    verified.length > 0
      ? `Professional registrations: ${verified.map((r) => `${r.username} (${r.profession})`).join(", ")} entered by pooja.bhatt and verified by meenakshi.dobhal.`
      : "Professional registrations: the demo doctor and pharmacist already hold current ones; none added.",
  );
  const granted = clinicalGrants.filter((g) => g.outcome === "granted");
  if (granted.length > 0) lines.push(`Clinical roles granted after verification: ${granted.map((g) => `${g.username} (${g.role})`).join(", ")}.`);
  // Spec R10: grants made before professional registrations existed stop counting until a registration is verified.
  lines.push(
    "A clinical role (doctor, pharmacist) counts only while its holder has a current verified registration: on a his_dev seeded before",
    "registrations existed, other clinical grants give nothing until HR enters a registration and a second person verifies it.",
  );
  lines.push("");
  if (patients.skipped) {
    lines.push("Patients: demo patients are already there; none added.");
  } else {
    lines.push(
      `Patients: ${patients.created} added: ${patients.duplicatePairs} near-duplicate pairs, ` +
        `${patients.families} families sharing a phone (${patients.familyMembers} people), ${patients.singles} others.`,
    );
  }
  lines.push("");
  if (!billing.added) {
    lines.push("Billing: the demo catalogue, prices and waiting requests are already there; none added.");
  } else {
    // Proposed by amit.thapa, approved by sunita.pant (maker-checker), except the waiting ones.
    const parts = [
      billing.servicesCreated + billing.panelsCreated > 0 ? `${billing.servicesCreated} services and ${billing.panelsCreated} panels` : null,
      billing.pricesCreated > 0 ? `${billing.pricesCreated} prices from today` : null,
      billing.pendingCreated > 0 ? `${billing.pendingCreated} requests waiting for sunita.pant` : null,
      billing.renewed > 0 ? `${billing.renewed} left waiting past its date withdrawn and proposed again` : null,
    ].filter(Boolean);
    lines.push(`Billing: ${parts.length > 0 ? parts.join("; ") : "an earlier run's requests approved"}.`);
  }
  if (emergencyConsultation !== "kept") {
    lines.push("Billing: the emergency consultation (CONS-EMERG) moved from Medicine to Emergency Medicine, where the emergency desk prices it (proposed by amit.thapa, approved by sunita.pant).");
  }
  if (billingExtras) {
    lines.push(
      "",
      billingExtras.added
        ? "Billing extras: the insurer and state scheme panels, an Orthopaedics clinic, a price change scheduled for next month, a scheduled price cancelled, a service deactivated and a request amit.thapa made that sunita.pant rejected."
        : "Billing extras: already there; none added.",
    );
  }
  lines.push("");
  lines.push(
    visits?.skipped === false
      ? `Today's OPD: ${visits.visits} visits across ${visits.doctors} doctors (new, follow-up and free visits, a panel visit on each of the four panels, a charge exception, a cancelled visit; waiting, in consultation and finished; cash, card and UPI at the cashier).`
      : "Today's OPD: visits for the second and third doctors are already there; none added.",
  );
  lines.push("");
  lines.push(
    orders?.skipped === false
      ? `OPD orders: ${orders.items} items on ${orders.visits} visits today (orders due, part paid, paid, panel, cancelled, free and unpriced items).`
      : "OPD orders: demo orders are already there; none added.",
  );
  lines.push("");
  lines.push(
    prescriptions?.skipped === false
      ? `E-prescriptions: ${prescriptions.prescriptions} prescriptions (${prescriptions.lines} drugs) on ${prescriptions.visits} visits today (a clean one with a drug that has no dose rule, an allergy override, a dose override, a cancelled one). Dose rules are PROVISIONAL demo values.`
      : "E-prescriptions: demo prescriptions are already there; none added.",
  );
  lines.push("");
  lines.push(
    stock?.skipped === false
      ? `Pharmacy stock: one goods receipt of ${stock.lines} batches (metformin has none: a bounce; paracetamol in two batches; one cetirizine batch near expiry).`
      : "Pharmacy stock: a demo goods receipt is already there; none added.",
  );
  lines.push("");
  lines.push(
    dispenses?.skipped === false
      ? `Dispenses: ${dispenses.dispenses} (one prepared and due with a bounced line, one cancelled, two paid and handed over, one on a panel handed over; the cefixime one is in the H1 register).`
      : "Dispenses: demo dispenses are already there; none added.",
  );
  lines.push("");
  lines.push(
    outcomes?.skipped === false
      ? `Visit outcomes: ${outcomes.visits} finished visits (no follow-up, ${outcomes.followUps} follow-ups tomorrow and in a week, ${outcomes.referrals} referral to Cardiology, ${outcomes.admissionRequests} admission requests: two waiting, one admitted outside the portal, one cancelled by manoj.rautela).`
      : "Visit outcomes: demo outcomes are already there; none added.",
  );
  lines.push("");
  lines.push(
    leftOpen?.skipped === false
      ? `Visits left open: ${leftOpen.leftOpen} waiting visits from yesterday for front office to close as not seen, and ${leftOpen.notSeen} already closed as not seen (a REGISTERED, a paid and an IN_CONSULTATION visit from an earlier day cannot be planted: the database stamps their dates).`
      : "Visits left open: demo visits from yesterday are already there; none added.",
  );
  lines.push("");
  lines.push(
    money?.skipped === false
      ? `Discounts and refunds: ${money.discounts} discounts (one approved and collected, one waiting for sunita.pant) and ${money.refunds} refunds of paid tests (one waiting for sunita.pant, one approved and waiting for the cashier, one paid in cash). A refund of a not-seen visit's fee needs a day to pass after a normal day's visits.`
      : "Discounts and refunds: demo discounts and refunds are already there; none added.",
  );
  lines.push("");
  lines.push(
    latePrice === "kept"
      ? "Charge exceptions: the evening consultation's late price is already there; none added."
      : "Charge exceptions: the evening consultation now has a price, so the exceptions its visits made from yesterday can be priced (Charge exceptions, Price now); the special stain still has none, so its exception cannot be priced yet.",
  );
  lines.push("");
  lines.push(
    lab?.skipped === false
      ? `Laboratory: ${setups?.lab.masters.added ?? lab.masters.added} PROVISIONAL test definitions and ${lab.visits} visits today showing every state of a test (waiting for payment, collection, receiving, a rejected sample, results, verified, released with HIGH, LOW, DELTA and No range flags, an amended report, a cancelled test) and ${lab.criticals.length} critical values (one told and closed, one still open: it turns Overdue 30 minutes after seeding). Reference ranges are demo values, not clinical advice.`
      : "Laboratory: demo lab cases are already there; none added.",
  );
  lines.push(
    radiology?.skipped === false
      ? `Radiology: 4 machines, ${setups?.radiology.masters.added ?? radiology.masters.added} PROVISIONAL study definitions (CT abdomen with contrast added through the catalogue and price approvals) and ${radiology.visits} visits today showing every state of a study (waiting for payment, to be booked with one urgent, booked today and tomorrow, a cancelled booking, downtime on Ultrasound 1, checked in, in progress, finished, a draft, released normal, an amended report, a critical finding told and closed, one still open: it turns Overdue 30 minutes after seeding, a contrast study blocked for lack of creatinine and one with a recent creatinine)${radiology.noShow ? ", a did-not-come booking" : `. Not added: a did-not-come booking (${radiology.reason})`}. Slot lengths and templates are demo values, not clinical advice.`
      : "Radiology: demo radiology cases are already there; none added.",
  );
  const created = (list) => (list ?? []).filter((c) => c.outcome === "created");
  const setupCases = [...(setups?.lab.cases ?? []), ...(setups?.radiology.cases ?? [])];
  lines.push(
    created(setupCases).length + created(formulary).length > 0
      ? `Masters (slice 13): ${created(setups?.lab.cases).length} lab test setups (Special stain approved, Ferritin waiting for shalini.raturi, an approved set of ranges for fasting glucose, a rejected one for glycated haemoglobin), ${created(setups?.radiology.cases).length} study setups (X-ray chest approved, Ultrasound abdomen waiting for ritu.kothiyal) and ${created(formulary).length} formulary changes from neha.negi (a new medicine and a vendor waiting for mahesh.dangwal; a brand name, dose rules version 2 and a deactivated vendor approved). Lab and radiology setup values are demo values, not clinical advice.`
      : "Masters: the demo setup and formulary requests are already there; none added.",
  );
  if (tidy?.finished > 0) lines.push(`Tidy-up: ${tidy.finished} visits left "in consultation" were finished (note signed), so each doctor has at most one patient with them.`);
  lines.push(
    dayClose?.skipped === false
      ? `Day close: ${dayClose.businessDate} is closed (a session with no takings, counted Rs 500 short with its reason: the database stamps every receipt with its own clock, so an earlier day cannot have any). Day close for the day before it, or a real day once one has passed.`
      : "Day close: a closed day is already there; none added.",
  );
  if (cashierDay?.closedDate) {
    lines.push(
      `Cashier: rohit.bisht's session of ${cashierDay.closedDate} was still open: closed with the cash counted as expected, and today's opened at the same counter.`,
    );
  }
  if (emergencyStaff) {
    const made = emergencyStaff.staff.filter((x) => x.outcome === "created").map((x) => x.username);
    lines.push(
      "",
      made.length > 0
        ? `Emergency department people (their logins are in the list above): ${made.join(", ")}.`
        : "Emergency department people: already there; none added.",
    );
  }
  lines.push(
    emergency?.skipped === false
      ? `Emergency: ${emergency.cases.length} cases today (an unknown man from the 108 ambulance as a road-accident MLC with an urgent blood count collected before payment, one yellow case waiting past its target, a green case waiting, one not yet triaged, an admission to the ICU on the admission desk list, a case sent home with medicines given and one not given, a take-home dispense handed over unpaid, an OPD referral, a LAMA case with dues outstanding, a patient brought dead, a case referred out, one that arrived yesterday at 23:40 and is still with the doctor, and a formerly unknown patient who was identified, and an unknown woman whose existing UHID is noted on the case).`
      : "Emergency: demo emergency cases are already there; none added.",
  );
  if (recordsStaff) {
    const made = recordsStaff.staff.filter((x) => x.outcome === "created").map((x) => x.username);
    lines.push(made.length > 0 ? `Medical records officer (the login is in the list above): ${made.join(", ")}.` : "Medical records officer: already there; none added.");
  }
  if (opdCoordinatorStaff) {
    const made = opdCoordinatorStaff.staff.filter((x) => x.outcome === "created").map((x) => x.username);
    lines.push(made.length > 0 ? `OPD coordinator (the login is in the list above): ${made.join(", ")}.` : "OPD coordinator: already there; none added.");
  }
  if (appointments) {
    const history = appointments.history;
    lines.push(
      appointments.skipped === true
        ? "Appointments: already there; none added."
        : `Appointments: the doctors' weekly sessions (one with 2 places a slot, one with an evening session), today's (two checked in, a phone caller not yet registered, a full slot), tomorrow's for reminder calls (one reached, one no answer), a follow-up and a referral booked, one cancelled, a rescheduled pair, a doctor's afternoon off and another's whole day off with ${appointments.appointments?.toRebook ?? 0} appointments to rebook.`,
      history?.skipped === false
        ? "Yesterday's appointments (one checked in, one nobody came for) and the sessions that were replaced were planted through the owner connection."
        : history?.reason === "NO_OWNER_CONNECTION"
          ? "Yesterday's appointments and the replaced sessions need the owner connection (MIGRATION_DATABASE_URL): skipped."
          : "Yesterday's appointments: already there or no visit of yesterday to link; none added.",
    );
  }
  lines.push(
    merges?.skipped === false
      ? `Patient merges: ${merges.merges.length} (${merges.merges.map((m) => m.state).join(", ")}): one waiting from the emergency desk, a merge with an allergy moved, one merged then reversed, one rejected, one waiting from the front office.`
      : "Patient merges: already there; none added.",
    "",
    inpatient?.skipped === false
      ? `Wards: ${wards?.beds.length ?? 0} beds added in six units. Admissions: ${inpatient.admissions.length} (${inpatient.admissions.map((a) => `${a.key} ${a.status}`).join(", ")}): a short deposit, a waiver waiting, a waiver approved and a bed allotted, a deposit met with a room held, a TPA patient allotted, five in the wards (one with a reprinted wristband), an ICU patient and the emergency case in the ICU, one cancelled with its deposit refund waiting; two transfers waiting and one done; a bed blocked, one to clean and one being cleaned. ${admissionRequests?.skipped === false ? `${admissionRequests.requests.length} more admission requests were raised from OPD visits. ` : ""}Ward nurses pushpa.bisht (medical and orthopaedic) and lalita.rawat (HDU and ICU) and housekeeping supervisor dharmendra.negi have their logins in the list above.`
      : "Wards and admissions: already there; none added.",
  );
  if (census) {
    lines.push(
      census.skipped === false
        ? `Midnight censuses: ${census.runs} runs from ${census.firstDate} (three days completed with bed-day charges, a transfer across midnight, one ICU bed-day with no tariff waiting in billing, one day run again by the billing head after a correction, yesterday overdue with a failed job run).`
        : census.reason === "NO_OWNER_CONNECTION"
          ? "Midnight censuses: not seeded (the owner connection, MIGRATION_DATABASE_URL, is needed to back-date the demo stays)."
          : "Midnight censuses: already there or not possible on this data; none added.",
    );
  }
  if (wardCare) {
    if (wardCare.skipped) {
      lines.push("", "Ward care: skipped (the demo admissions N6, N7 and N9 are not all in the ward).");
    } else {
      const planted = wardCare.planted;
      lines.push(
        "",
        planted.skipped
          ? planted.reason === "NO_OWNER_CONNECTION"
            ? "Ward care notes and charts: not seeded (the owner connection, MIGRATION_DATABASE_URL, is needed to plant them in the past)."
            : planted.reason === "ARRIVED_TOO_RECENTLY"
              ? "Ward care notes and charts: not seeded (the demo patients reached the ward too recently to have yesterday's notes; the midnight censuses back-date their stays)."
              : "Ward care notes and charts: already there; none added."
          : `Ward care: round notes (one amended; one patient with none today), ${planted.rows} observations, fluid entries and reassessments (a deteriorating patient whose latest score is High and not reviewed, a Medium reviewed by the doctor, a temperature-only entry, a late entry, one entered in error, observations overdue, intake and output for yesterday and today, a fall reassessment today and a pressure-sore reassessment due). The scale is the PROVISIONAL default.`,
        wardCare.orders.length > 0
          ? `Inpatient orders: ${wardCare.orders.length} items from the round (a blood count ${wardLab?.released ? "collected and released" : "placed"}, a chest X-ray ${wardRadiology?.booked ? "booked" : "placed"}, an urgent test still to collect, one cancelled with a reason).`
          : "Inpatient orders: already there; none added.",
      );
    }
  }
  if (medication) {
    if (medication.skipped) {
      lines.push("", medication.reason === "ALREADY_THERE" ? "Medicines: already there; none added." : `Medicines: not seeded (${medication.reason}).`);
    } else {
      lines.push(
        "",
        `Medicines: ${medication.orders} medicine orders on the three ward patients (ceftriaxone waiting for verification, an allergy override on a rejected diclofenac order, insulin waiting for the second pharmacist rakesh.kimothi, one rejected by the pharmacy, heparin and ibuprofen with a major interaction override, morphine dispensed with its narcotic register row, a when-needed paracetamol dose given), a stopped order with one return waiting for the pharmacy and one checked with its credit.`,
        medication.planted.skipped
          ? medication.planted.reason === "NO_OWNER_CONNECTION"
            ? "Charted doses in the past: not seeded (the owner connection, MIGRATION_DATABASE_URL, is needed to plant them)."
            : "Charted doses in the past: none added."
          : `Charted doses: ${medication.planted.rows - 1} doses of one paracetamol order over two days (given on time and late, with a scan override, held, refused, missed and closed, and one missed dose still open).`,
      );
    }
  }
  if (handover) {
    if (handover.skipped) {
      lines.push("", `Handover and diet: not seeded (${handover.reason}).`);
    } else {
      const h = handover.handover;
      const d = handover.diet;
      const why = (x, done) => (x?.skipped ? (x.reason === "ALREADY_THERE" ? "already there" : `not seeded (${x.reason})`) : done);
      lines.push(
        "",
        `Handover: ${why(h.ho12, "the medical ward's handover of three shifts ago accepted by geeta.juyal with an addendum, and of two shifts ago handed over by pushpa.bisht and not accepted (flagged Not accepted)")}; ${why(h.ho3, "a draft in the ICU by lalita.rawat with a note for the first patient")}. handover_first_date is not set: npm run setting:set -w backend -- handover_first_date <date> shows Not handed over.`,
        `Diet: N6 ${why(d.a, "soft, diabetic, low salt, vegetarian by the ward nurse")}; N7 ${why(d.b, "an earlier normal order replaced by the dietician: normal, high protein, non-vegetarian, with energy and protein targets")}; N9 ${why(d.c, "nil by mouth for surgery that has ended: diet to confirm")}; the ICU's patients have no diet order; the kitchen's acknowledgement ${why(d.ack, "three hours ago, so the orders written after it show New")}.`,
      );
    }
  }
  if (ot) {
    if (ot.skipped) {
      lines.push("", `Operation theatre: not seeded (${ot.reason}).`);
    } else {
      const c = ot.cases;
      const why = (x, done) => (x?.skipped ? (x.reason === "ALREADY_THERE" ? "already there" : `not seeded (${x.reason})`) : done);
      lines.push(
        "",
        `Operation theatre (logins vivek.ghildiyal, the anaesthetist, and rajni.maithani, the OT nurse of the main OT; the surgeons are rajesh.nautiyal, priya.semwal and anil.joshi): OT-A ${why(c.a, "ORIF of the right femur of the orthopaedic ward patient today in OT-1, the check fit and the consent recorded: Confirmed")}; OT-B ${why(c.b, "a wound debridement of the medical ward patient tomorrow, consent recorded, waiting for the pre-anaesthetic check: Booked, in the anaesthetist's list")}; OT-C ${why(c.c, "the left femur of the same orthopaedic patient, closed yesterday with the checklist, both records signed, the consumables and a plate with four screws with their serials, and the three OT charges on the admission's account (dated today)")}; OT-D ${why(c.d, "a wound debridement of the panel patient in progress in OT-2 with the sign-in and the time-out done and the sign-out not: Close case is refused")}; OT-E ${why(c.e, "an implant removal cancelled by the surgeon with its reason")}.`,
        ot.planted.skipped ? `OT-C and OT-D need the owner connection (MIGRATION_DATABASE_URL) to be moved back in time${ot.planted.reason === "NO_OWNER_CONNECTION" ? ": not seeded" : ""}.` : "OT-C and OT-D were made through the services and moved back in time as the database owner.",
      );
    }
  }
  if (icu) {
    if (icu.skipped) {
      lines.push("", `ICU stay: not seeded (${icu.reason}).`);
    } else {
      const c = icu.cases;
      const part = (x, done) => (x?.skipped ? (x.reason === "ALREADY_THERE" ? "already there" : `not seeded (${x.reason})`) : done);
      lines.push(
        "",
        `ICU stay (logins girish.negi, the ICU doctor of the HDU and the ICU, and lalita.rawat, the ICU nurse): ICU-A ${c.a?.skipped ? part(c.a) : `the emergency patient: the ventilator ${part(c.a.devices, "(endotracheal tube, put in in the emergency department), a central line in the right internal jugular by the ICU doctor and a urinary catheter")}; ${part(c.a.entries, "hourly entries for the last six hours, the last one 30 minutes ago")}`}; ICU-B ${c.b?.skipped ? part(c.b) : `the OPD patient: ${part(c.b.devices, "a urinary catheter")}; ${part(c.b.entries, "the last hourly entry 2.5 hours ago: Hourly chart overdue")}`}; ICU-C ${part(c.c, "a central line of the emergency patient taken out yesterday, and one hourly entry entered in error with its reason")}; ICU-D ${part(c.d, "a urinary catheter on the medical ward patient (shows on Devices)")}.`,
        icu.planted.skipped ? `The past hourly entries and removals need the owner connection (MIGRATION_DATABASE_URL)${icu.planted.reason === "NO_OWNER_CONNECTION" ? ": not seeded" : ""}.` : "The past hourly entries and removals were planted as the database owner.",
        "Device days of the censuses already taken are not recomputed: device counts appear from the next midnight census (or a Run again of an older day).",
      );
    }
  }
  if (discharge) {
    lines.push(
      "",
      discharge.skipped
        ? `Planned discharge: not seeded (${discharge.reason}).`
        : `Planned discharge DC-A to DC-F (${discharge.cases.map((c) => `${c.key} ${c.admissionNo} ${c.status}`).join(", ")}): DC-A at the summary draft; DC-B at the final bill with an amount due; DC-C left today; DC-D refused a final bill (a test to collect); DC-E a discharge credit waiting; DC-F a refund waiting. Logins: the doctors, pushpa.bisht (nurse), neha.negi, sunita.pant, amit.thapa, rohit.bisht.`,
    );
  }
  if (stayEnds) {
    lines.push(
      "",
      stayEnds.skipped
        ? `Other ways a stay ends: not seeded (${stayEnds.reason}).`
        : `Other ways a stay ends SE-A to SE-G (${stayEnds.cases.map((c) => (c.skipped ? `${c.key} ${c.reason}` : `${c.key} ${c.admissionNo} ${c.kind}`)).join(", ")}): a LAMA that left with dues; a LAMA waiting to leave; a death with its steps done; a medico-legal death in the mortuary; a referral out; an absconding with its medicines returned; a closed death review with two actions and an overdue LAMA review.`,
    );
  }
  if (records) {
    lines.push(
      "",
      records.skipped
        ? `Medical records: not seeded (${records.reason}).`
        : `Medical records MR-A to MR-G (${records.cases.map((c) => (c.skipped ? `${c.key} ${c.reason}` : `${c.key} ${c.state}`)).join(", ")}) and ${records.releases.length} releases of copies (${records.releases.map((r) => r.status).join(", ")}): sarika.pundir (the officer) has MR-A to code and close, MR-B overdue, MR-C to accept as missing, MR-D to complete, MR-E changed after closure, MR-F with a reopening waiting for mahesh.dangwal, MR-G due for review; rekha.bhandari (the second officer) decides releases; the police requisition waits for mahesh.dangwal.`,
    );
  }
  if (otStock && otStock.receipt !== "skipped") {
    lines.push("", `OT store: ${otStock.items.length} consumable and implant items (proposed by neha.negi, approved by mahesh.dangwal); the goods receipt into the OT store is ${otStock.receipt === "created" ? "added" : "already there"}.`);
  }
  if (lifecycle) {
    lines.push(
      "",
      lifecycle.skipped
        ? `Training, renewals and exits: not seeded (${lifecycle.reason}).`
        : `Training, renewals and exits (${Object.entries(lifecycle.cases).map(([k, v]) => `${k} ${v}`).join(", ")}): a FIRE session held yesterday and a BLS session next week with one seat left; BLS current, expiring and expired; registrations that end in 25 days or have ended, one report waiting for mahesh.dangwal; a nurse serving notice, a last working day today, a person who left and a withdrawn exit.`,
    );
  }
  if (facilities) {
    lines.push(
      "",
      facilities.skipped
        ? `Maintenance and biomedical: not seeded (${facilities.reason}).`
        : `Maintenance and biomedical (${Object.entries(facilities.cases).map(([k, v]) => `${k} ${v}`).join(", ")}): ${facilities.assets.created + facilities.assets.kept} assets with contracts; harish.kandpal (facilities manager) assigns and watches the requests, yashpal.rana (technician) works them, ruchi.dhyani (biomedical engineer) keeps the equipment; MR-A is critical and escalated, MR-C waits for pushpa.bisht's sign-off, MR-E is a repeat fault; the ICU ventilator in bay 2 is broken down, the monitor in bay 3 is overdue for service, the defibrillator's calibration is due, the analyser's contract ends in 40 days and the four radiology machines have assets you can put out of service by hand.`,
    );
  }
  if (compliance) {
    lines.push(
      "",
      compliance.skipped
        ? `Housekeeping, waste and licences: not seeded (${compliance.reason}).`
        : `Housekeeping, waste and licences (${Object.entries(compliance.cases).map(([k, v]) => `${k} ${v}`).join(", ")}): dharmendra.negi (housekeeping supervisor) keeps the cleaning schedules and inspects, sunita.bhatt does the rounds, kamal.semwal (waste in-charge) hands the bags over to the operators, mahesh.joshi (administration head) keeps the licences and statutory duties; the fire safety certificate is due for renewal, the drug licence has expired and the fire drill is overdue.`,
    );
  }
  if (incidents) {
    lines.push(
      "",
      incidents.skipped
        ? `Incidents and alerts: not seeded (${incidents.reason}).`
        : `Incidents and alerts (${Object.entries(incidents.cases).map(([k, v]) => `${k} ${v}`).join(", ")}): pushpa.bisht and lalita.rawat report, garima.rana (quality team) grades, declines and closes, surendra.panwar and ashutosh.nainwal investigate, mahesh.dangwal (medical superintendent) acknowledges alerts and sets acknowledgement times; the ICU medication error is serious and its alert is overdue, one critical value is with the head of Medicine and one finding was with the medical superintendent.`,
    );
  }
  if (feedback) {
    lines.push(
      "",
      feedback.skipped
        ? `Feedback and complaints: not seeded (${feedback.reason}).`
        : `Feedback and complaints (${Object.entries(feedback.cases).map(([k, v]) => `${k} ${v}`).join(", ")}): answers of patients on completed visits and ended stays (online ones through the patient page's own login: ${feedback.onlineAs ?? "none"}); kavita.rawat, sarita.uniyal and manoj.rautela record, surendra.panwar and ashutosh.nainwal (heads of department) reply and close, garima.rana (quality team) withdraws; the Orthopaedics complaint has no head of department, so its alert is with the medical superintendent.`,
    );
    if (feedback.openSlipUrl) lines.push("", "One open feedback slip for the patient page (shown only now, and never saved; open it in a browser and answer it):", `  ${feedback.openSlipUrl}`);
  }
  if (mis) {
    lines.push(
      "",
      mis.skipped
        ? `The president's red flags and digest: not seeded (${mis.reason}).`
        : `The president's red flags and digest (slice 36): sudhir.gairola (the president, EMP-1085) reads the LIVE digest of today; the medical superintendent mahesh.dangwal also sees the SHADOW one of yesterday. ${mis.frozen} frozen numbers, ${mis.restatement?.restated ?? 0} restated; signals fired today: ${(mis.fired ?? []).join(", ") || "none"}.`,
    );
  }
  if (monthly) {
    lines.push(
      "",
      monthly.skipped
        ? `The monthly MIS: not seeded (${monthly.reason}).`
        : `The monthly MIS (slice 37): garima.rana (quality team) proposed and mahesh.dangwal (medical superintendent) signed ${monthly.definitions.signed} KPI definitions; lab and radiology turnaround are left Not signed and a reworded OPD visits definition waits for the signature (${monthly.waiting?.skipped ? monthly.waiting.reason : monthly.waiting ? "waiting" : "already there"}). The pack of ${monthly.pack?.month ?? "last month"} is built (${monthly.pack?.audience ?? "already there"}); ${monthly.queries.skipped ? `no queries (${monthly.queries.reason})` : `${monthly.queries.raised} queries raised on one doctor's scorecard, ${monthly.queries.answered} answered`}.`,
    );
  }
  if (otServices) lines.push("", `OT services: the procedures, the anaesthesia by type and OT-TIME-30 with cash and panel prices (${otServices.join(", ")}).`);
  return lines;
}
