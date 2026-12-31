// Platform reference data: roles with their permissions, the IT and HR
// departments, the designations and the roles each one suggests (the grant
// screen lists those first). Idempotent; runs as the system user.
import { PROFESSIONS } from "@his/shared/contracts/hr";
import { DEFAULT_TRIAGE_SCALE } from "@his/shared/emergency-rules";
import { DEFAULT_PRIORITY_LIMITS, PRIORITIES } from "@his/shared/facilities-rules";
import { DEFAULT_EWS_SCALE } from "@his/shared/ews-rules";
import { ALERT_SETTING_SLOTS } from "@his/shared/alert-rules";
import { defaultRuleVersions } from "@his/shared/red-flag-rules";
import { isPermission } from "@his/shared/permissions";
import { OT_UNIT_CODE } from "@his/shared/ot-rules";
import { withTx, SYSTEM_USER_ID } from "../db/tx.js";

// System roles shipped with the code (isSystem: true). Seeding only adds:
// it never removes a permission a role already holds. Patient and billing
// permissions are granted hospital-wide (routes check them with
// { hospitalWide: true }); IT and HR roles hold none, so neither can look up a
// patient or see a price. requiresTwoFactor: holders must use two-step login;
// grantNeedsApproval: granting the role (or resetting a holder's password or
// two-step login) needs a second IT administrator's approval. Seeding only
// ever turns either flag on, never off. requiredProfession: the role is
// clinical, and a grant of it needs (and counts only with) a current verified
// professional registration of that profession (R1, R9, R10 of
// docs/decisions/0005-professional-registration.md); seeding sets it only
// where none is set, and only the owner (a migration) may clear or change it.
export const SEED_ROLES = Object.freeze(
  [
    // Slice 29: the stores roles. Non-clinical: no registration. The store keeper receives against orders, issues to the units, counts; the purchase officer proposes contracts and raises
    // purchase orders; the materials manager heads both (approves contracts, orders and adjustments within a limit, proposes a change of a limit).
    {
      code: "store_keeper",
      name: "Store keeper",
      permissions: [
        "pharmacy.stock.read",
        "pharmacy.receipt.create",
        "pharmacy.reorder.set",
        "pharmacy.rate_contract.read",
        "pharmacy.purchase.read",
        "pharmacy.indent.read",
        "pharmacy.issue",
        "pharmacy.count.do",
        "hr.exit.clear", // slice 31: clears the Stores item of an exit
      ],
    },
    {
      code: "purchase_officer",
      name: "Purchase officer",
      permissions: [
        "pharmacy.stock.read",
        "pharmacy.rate_contract.read",
        "pharmacy.rate_contract.propose",
        "pharmacy.purchase.read",
        "pharmacy.purchase.create",
        "pharmacy.approval_limit.read",
      ],
    },
    {
      code: "materials_manager",
      name: "Materials manager",
      permissions: [
        "pharmacy.stock.read",
        "pharmacy.reorder.set",
        "pharmacy.rate_contract.read",
        "pharmacy.rate_contract.approve",
        "pharmacy.purchase.read",
        "pharmacy.purchase.approve",
        "pharmacy.indent.read",
        "pharmacy.adjustment.approve",
        "pharmacy.approval_limit.read",
        "pharmacy.approval_limit.change.propose",
        "hr.exit.clear", // slice 31: clears the Stores item of an exit
      ],
    },
    // The unit's own stores work: an indent to the main store, the issues made to the unit, counting the unit's store. Granted PER UNIT (PHARMACY, LAB, RADIOLOGY, ED): the roles that
    // must be granted hospital-wide for their own work (pharmacist, lab technician, radiographer, emergency nurse) do not carry these, because a hospital-wide grant covers every unit.
    {
      code: "unit_stores",
      name: "Unit stores",
      permissions: ["pharmacy.indent.create", "pharmacy.indent.read", "pharmacy.count.do"],
    },
    {
      code: "it_admin",
      name: "IT administrator",
      requiresTwoFactor: true,
      grantNeedsApproval: true,
      permissions: ["platform.users.read", "platform.users.manage", "platform.roles.manage", "platform.audit.read", "hr.staff.read", "hr.department.manage", "platform.jobs.read", "hr.exit.read", "hr.exit.clear"],
    },
    {
      code: "hr_manager",
      name: "HR manager",
      grantNeedsApproval: true,
      permissions: ["hr.staff.read", "hr.staff.manage", "hr.registration.verify", "platform.users.read", "hr.roster.read", "hr.attendance.read", "hr.attendance.import", "hr.attendance.mark", "hr.leave.record", "hr.leave.approve", "hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.exit.manage", "hr.exit.read", "hr.exit.clear"],
    },
    { code: "hr_executive", name: "HR executive", grantNeedsApproval: true, permissions: ["hr.staff.read", "hr.staff.manage", "hr.attendance.import", "hr.leave.record", "hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.exit.manage", "hr.exit.read", "hr.exit.clear"] },
    {
      code: "front_office",
      name: "Front office (registration)",
      // OPD (slice 3): start, open and cancel visits (before payment), and see every queue; never a price.
      permissions: [
        "patients.patient.read",
        "patients.patient.register",
        "patients.patient.update",
        "opd.visit.read",
        "opd.visit.create",
        "opd.visit.cancel",
        "opd.visit.close",
        "opd.queue.read",
        // Visit outcome (slice 7): the kind, follow-up date and referral department; never a reason or a diagnosis.
        "opd.outcome.read",
        "opd.followup.read",
        "opd.referral.read",
        // Emergency (slice 14): identify an unknown patient.
        "ed.patient.identify",
        // Patient merge (slice 15): propose a merge of two records, or its reversal; a medical records officer decides.
        "patients.merge.propose",
        "patients.merge.read",
        // Appointments (slice 18): book, cancel, check in and see schedules; the coordinator, not the front office, shapes a doctor's day.
        "opd.schedule.read",
        "opd.appointment.read",
        "opd.appointment.book",
        "opd.appointment.cancel",
        "opd.appointment.checkin",
        "quality.feedback.slip",
        "quality.complaint.record",
      ],
    },
    // The OPD coordinator (slice 18): keeps the doctors' weekly sessions and unavailability, and may book and cancel appointments. Not clinical.
    {
      code: "opd_coordinator",
      name: "OPD coordinator",
      permissions: [
        "opd.schedule.read",
        "opd.schedule.manage",
        "opd.appointment.read",
        "opd.appointment.book",
        "opd.appointment.cancel",
        "opd.queue.read",
        // To find the registered patient a booking is for (decision: the coordinator books callers and patients).
        "patients.patient.read",
        // No quality.feedback.slip: the slip and the paper form live on the visit page (opd.visit.read), which the coordinator does not have (FC-A3, least privilege).
        "quality.complaint.record",
      ],
    },
    // The admission desk (slice 7): sees admission requests and records that the patient was admitted on the
    // current process, or cancels the request. Non-clinical: no registration needed.
    {
      code: "admission_desk",
      name: "Admission desk",
      permissions: [
        "inpatient.admission_request.read",
        "inpatient.admission_request.handle",
        // Admission, beds and deposits (slice 16): starts admissions, estimates, consent, bed allotment, wristbands, transfers' beds, the bed board and
        // operations board; asks for a deposit waiver (the billing head approves). Hospital-wide.
        "inpatient.admission.read",
        "inpatient.admission.manage",
        "inpatient.bed.read",
        "inpatient.operations.read",
        "inpatient.deposit_waiver.propose",
        // Slice 17: reads the census; proposes ward and bed changes (the medical superintendent approves).
        "inpatient.census.read",
        "inpatient.bed_setup.propose",
        // Slice 24: the Discharges board.
        "inpatient.discharge.read",
        // Slice 27: the active payers to choose on the admission form.
        "billing.payer.read",
        "quality.feedback.slip",
        "quality.complaint.record",
      ],
    },
    // The ward nurse (slice 16): granted per ward or ICU unit, so every ward route sees only the unit's beds and patients. A clinical role (nursing registration).
    {
      code: "ward_nurse",
      name: "Ward nurse",
      requiredProfession: "NURSING",
      permissions: [
        "facilities.request.sign_off",
        // Slice 33: records the biomedical waste of the unit the grant covers and asks for an extra cleaning of its areas.
        "facilities.waste.record",
        "facilities.cleaning.request",
        // Slice 30: the published roster of the unit the grant covers and its Staff this shift card.
        "hr.roster.read",
        // Slice 29: raises an indent for the unit the grant covers and acknowledges what the unit receives.
        "pharmacy.indent.create",
        "pharmacy.indent.read",
        "inpatient.admission.read",
        "inpatient.bed.read",
        "inpatient.ward.care",
        // Slice 19: the chart of the unit's patients, observations, intake and output, reassessments (per ward).
        "inpatient.chart.read",
        "inpatient.observation.record",
        // Slice 20: chart the doses of the ward's patients and return unused medicines (per ward).
        "inpatient.medication.administer",
        // Slice 21: write, hand over and accept the unit's nursing handover; order the diet of the unit's patients (per ward).
        "inpatient.handover.write",
        "inpatient.diet.order",
        // Slice 23: the ICU nurse (this role granted on an ICU or HDU unit): the hourly ICU chart, devices, and the unit's ICU board (per unit).
        "inpatient.icu.chart.record",
        "inpatient.device.record",
        "inpatient.icu.board.read",
        // Slice 24: the nursing clearance and Patient left for the patients of the unit, and the Discharges board (per unit).
        "inpatient.discharge.clearance.nursing",
        "inpatient.departure.record",
        "inpatient.discharge.read",
        // Slice 25: record absconding and read the Stay ends page (per unit).
        "inpatient.abscond.record",
        "inpatient.stay_end.read",
        // Slice 25 (death): relatives informed, the body leaving the ward and the body handover (per unit).
        "inpatient.body.release",
        "quality.feedback.slip",
        "quality.complaint.record",
      ],
    },
    // The nursing superintendent (slice 21): sees every ward's handovers and their flags, closes one that was not accepted or not done, with a
    // reason (hospital-wide). A clinical role (nursing registration).
    {
      code: "nursing_superintendent",
      name: "Nursing superintendent",
      requiredProfession: "NURSING",
      permissions: ["facilities.request.sign_off", "facilities.cleaning.read", "facilities.waste.read", "pharmacy.indent.create", "pharmacy.indent.read", "inpatient.handover.oversee", "inpatient.admission.read", "inpatient.bed.read", "inpatient.icu.board.read", "inpatient.device_days.read", "inpatient.discharge.read", "inpatient.abscond.record", "inpatient.stay_end.read", "inpatient.body.release", "records.deficiency.read", "hr.roster.read", "hr.roster.write", "hr.staffing_norm.set", "hr.attendance.read", "hr.attendance.mark", "hr.leave.approve", "hr.swap.approve", "hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.exit.clear", "quality.complaint.record"],
    },
    // The dietician (slice 21): orders and changes any inpatient's diet and reads the kitchen list. No registration in the system (DT10), and no
    // chart (DT11): the diet page shows the banner, the allergies, the current diet and its history.
    {
      code: "dietician",
      name: "Dietician",
      permissions: ["inpatient.diet.order", "inpatient.kitchen.list", "inpatient.admission.read", "patients.allergy.read"],
    },
    // The kitchen (slice 21): the kitchen list only (initials, bed and diet). Not clinical.
    { code: "kitchen", name: "Kitchen", permissions: ["inpatient.kitchen.list"] },
    // Housekeeping (slice 16): the beds to clean in the units granted (hospital-wide for a supervisor). Not clinical.
    // Slice 33: housekeeping also marks the cleaning rounds of its units done and records the waste of its units (per unit, like its bed grants).
    { code: "housekeeping", name: "Housekeeping", permissions: ["inpatient.bed.read", "inpatient.housekeeping.work", "facilities.cleaning.work", "facilities.waste.record"] },
    // Slice 33 (E1): the housekeeping supervisor sets the area schedules and inspects finished rounds (never one they cleaned), besides the bed work. Hospital-wide.
    {
      code: "housekeeping_supervisor",
      name: "Housekeeping supervisor",
      permissions: ["inpatient.bed.read", "inpatient.housekeeping.work", "facilities.cleaning.read", "facilities.cleaning.manage", "facilities.cleaning.work", "facilities.waste.record"],
    },
    // Slice 33 (E1, FB10): the biomedical waste in-charge. No designation: HR or IT grants the role to the person the hospital names. Hospital-wide.
    { code: "waste_incharge", name: "Biomedical waste in-charge", permissions: ["facilities.waste.read", "facilities.waste.handover", "facilities.waste.record"] },
    // Slice 33 (E1): the administration head keeps the licences and statutory duties and acts on any of them.
    {
      code: "admin_head",
      name: "Administration head",
      permissions: ["facilities.licence.read", "facilities.licence.manage", "facilities.compliance.work", "facilities.waste.read", "facilities.cleaning.read"],
    },
    // The cashier takes OPD fees in their own session (slice 3).
    {
      code: "cashier",
      name: "Cashier",
      permissions: [
        "patients.patient.read",
        "billing.tariff.read",
        "opd.visit.read",
        "billing.payment.collect",
        "billing.refund.read",
        "billing.concession.read", // slice 28: sees the Concession line and the concessions on the bill
        // Slice 16: takes deposits in their own session and reads the deposit and low-balance list and the admission's deposit status.
        "billing.deposit.collect",
        "billing.deposit.read",
        "inpatient.admission.read",
        // Slice 24: reads the inpatient bill, takes the settlement, issues the gate pass, sees the Discharges board.
        "billing.ip_bill.read",
        "billing.settlement.collect",
        "inpatient.gate_pass.issue",
        "inpatient.discharge.read",
        "inpatient.stay_end.read",
        "billing.dues.read", // slice 25: the Dues page
        // Slice 27: the payers, the packages, and the insurance cases (the patient's part on an insured bill).
        "billing.payer.read",
        "billing.package.read",
        "billing.insurance.read",
      ],
    },
    // Billing: no role holds both propose and approve of either kind (the
    // database refuses maker = checker anyway, so a custom role holding both
    // still cannot approve its own work).
    {
      code: "billing_executive",
      name: "Billing executive",
      permissions: [
        "billing.tariff.read",
        "billing.tariff.propose",
        "billing.catalogue.propose",
        "billing.charge.read",
        "billing.discount.propose",
        "billing.discount.read",
        // Slice 28: proposes inpatient concessions, reads the approval limits and Not billed (never decides a concession).
        "billing.concession.read",
        "billing.concession.propose",
        "billing.approval_limit.read",
        "billing.not_billed.read",
        "billing.refund.propose",
        "billing.refund.read",
        "billing.exception.price",
        // Slice 16: the deposit and low-balance list; the admission's deposit status.
        "billing.deposit.read",
        "inpatient.admission.read",
        // Slice 17: reads the census; proposes room classes and deposit rules (the billing head approves).
        "inpatient.census.read",
        "inpatient.money_setup.propose",
        // Slice 24: the inpatient bill (interim and final), the discharge credit proposal, the Discharges board.
        "billing.ip_bill.read",
        "billing.ip_bill.make",
        "billing.discharge_credit.propose",
        "inpatient.discharge.read",
        "inpatient.stay_end.read",
        "billing.dues.read", // slice 25: the Dues page
        // Slice 27: proposes payer changes, package changes and attaching or removing a package, works the insurance desk, proposes a write-off.
        "billing.payer.read",
        "billing.payer.change.propose",
        "billing.package.read",
        "billing.package.change.propose",
        "billing.package.attach.propose",
        "billing.insurance.read",
        "billing.insurance.write",
        "billing.claim.close.propose",
      ],
    },
    {
      code: "billing_head",
      name: "Billing head",
      grantNeedsApproval: true,
      permissions: [
        "billing.tariff.read",
        "billing.tariff.approve",
        "billing.catalogue.approve",
        "billing.charge.read",
        "hr.exit.clear", // slice 31: clears the Accounts item of an exit (TE10)
        "billing.discount.approve",
        "billing.discount.read",
        // Slice 28: decides concessions within the limit, proposes a change of a limit (the medical superintendent approves it), reads Not billed.
        "billing.concession.read",
        "billing.concession.approve",
        "billing.approval_limit.read",
        "billing.approval_limit.change.propose",
        "billing.not_billed.read",
        "billing.refund.approve",
        "billing.refund.read",
        "billing.day_close",
        // Slice 16: the deposit list, the admission's deposit status, and the deposit waiver approval (never the desk that proposes it).
        "billing.deposit.read",
        "inpatient.admission.read",
        "inpatient.deposit_waiver.approve",
        // Slice 17: reads the census, runs it again, approves room classes and deposit rules.
        "inpatient.census.read",
        "inpatient.census.rerun",
        "inpatient.money_setup.approve",
        // Slice 24: the inpatient bill and the approval of a discharge credit (the billing executive proposes it: no role holds both of a kind), the Discharges board.
        "billing.ip_bill.read",
        "billing.ip_bill.make",
        "billing.discharge_credit.approve",
        "inpatient.discharge.read",
        "inpatient.stay_end.read",
        "billing.dues.read", // slice 25: the Dues page
        // Slice 27: approves payer changes, package changes, attaching or removing a package and a write-off; sets claim upload days; reads the insurance desk.
        "billing.payer.read",
        "billing.payer.change.approve",
        "billing.package.read",
        "billing.package.change.approve",
        "billing.package.attach.approve",
        "billing.insurance.read",
        "billing.insurance.rules",
        "billing.claim.close.approve",
      ],
    },
    // Clinical roles: granted only to staff with a current verified
    // registration (HR enters it, a second person verifies it). Their
    // clinical permissions arrive with the clinical modules (Phase 1): the
    // doctor and OPD nurse read/record vitals and allergies and read notes,
    // and only the doctor writes consultation notes on their own visits.
    {
      code: "doctor",
      name: "Doctor (OPD)",
      requiredProfession: "MEDICAL",
      permissions: [
        // Slice 29: asks to use a medicine that is not in the formulary for a patient of the visit.
        "mis.scorecard.own", // slice 37: the doctor's own monthly scorecard, from the day it is built, and queries on it
        "pharmacy.non_formulary.request",
        "patients.patient.read",
        "patients.allergy.read",
        "patients.allergy.record",
        "opd.visit.read",
        "opd.consult.queue",
        "opd.appointment.mine",
        "opd.schedule.read",
        "opd.vitals.read",
        "opd.vitals.record",
        "opd.note.read",
        "opd.consult.note",
        "opd.order.place",
        "opd.order.read",
        "pharmacy.formulary.read",
        "opd.prescription.write",
        "opd.prescription.read",
        "opd.outcome.write",
        "opd.outcome.read",
        "lab.report.read",
        "radiology.report.read",
        "pharmacy.master.read",
        // Slice 16: the inpatients of the doctor's own department (the service narrows by department), the bed board read-only, and asking for a transfer.
        "inpatient.admission.read",
        "inpatient.bed.read",
        "inpatient.transfer.request",
        // Slice 19: the chart, round notes, lab and imaging orders and the review of a high early-warning score, for the admissions of the doctor's own department (the service narrows by department).
        "inpatient.chart.read",
        "inpatient.round.write",
        "inpatient.order.place",
        "inpatient.ews.review",
        // Slice 20: order, stop and change medicines for the admissions of the doctor's own department (the service narrows by department).
        "inpatient.medication.order",
        // Slice 22: book, reschedule and cancel an OT slot, take the procedure consent and write the operation note for the admissions of the doctor's own
        // department (the service narrows by department); read that department's OT schedule.
        "ot.schedule.read",
        "ot.booking.write",
        "ot.operation_note.write",
        // Slice 23: record, remove and correct a device (ventilator, central line, urinary catheter) of the department's admissions.
        "inpatient.device.record",
        // Slice 24 (planned discharge):
        "inpatient.discharge.advise",
        // Slice 25: record a LAMA or a referral out (the treating doctors, ICU doctors per unit); read the Stay ends page.
        "inpatient.lama.record",
        "inpatient.referral_out.record",
        // Slice 25 (death): record the death, sign the certificate of cause of death, propose a correction of a death recorded in error.
        "inpatient.death.record",
        "inpatient.death.certify",
        "inpatient.death.void.propose",
        "inpatient.stay_end.read",
        "inpatient.discharge.summary.write",
        "inpatient.discharge.summary.sign",
        "inpatient.discharge.read",
        // Slice 26: the Records to complete list of the department's ended stays.
        "records.deficiency.read",
      ],
    },
    // The ICU doctor (slice 23): granted per ICU-kind unit (the ICU and the HDU). For patients whose CURRENT bed is in a granted unit the database
    // treats them as a doctor of the admission (ipd_doctor_may's unit branch): chart, round notes, lab and imaging orders, medicines, critical values,
    // the hourly ICU chart and devices. No OT, billing or hospital-wide reads: every grant below is per unit.
    {
      code: "icu_doctor",
      name: "ICU doctor",
      requiredProfession: "MEDICAL",
      permissions: [
        // Slice 29: the same for an admission.
        "mis.scorecard.own", // slice 37: the doctor's own monthly scorecard, from the day it is built, and queries on it
        "pharmacy.non_formulary.request",
        "inpatient.admission.read",
        "inpatient.chart.read",
        "inpatient.round.write",
        "inpatient.order.place",
        "inpatient.ews.review",
        "inpatient.medication.order",
        "inpatient.rounds.oversee",
        "inpatient.icu.chart.record",
        "inpatient.device.record",
        "inpatient.icu.board.read",
        "inpatient.device_days.read",
        // Slice 24: advises discharge and drafts the summary of a patient in the unit; signs nothing.
        "inpatient.discharge.advise",
        // Slice 25: record a LAMA or a referral out (the treating doctors, ICU doctors per unit); read the Stay ends page.
        "inpatient.lama.record",
        "inpatient.referral_out.record",
        "inpatient.death.record",
        "inpatient.death.certify",
        "inpatient.death.void.propose",
        "inpatient.stay_end.read",
        "inpatient.discharge.summary.write",
        "inpatient.discharge.read",
        // Slice 26: the Records to complete list of the unit's ended stays.
        "records.deficiency.read",
        // To order and to see critical values: the order picker, the formulary, the allergy list of the patient in the unit, the lab and imaging reports.
        "opd.order.place",
        "pharmacy.formulary.read",
        "patients.allergy.read",
        "lab.report.read",
        "radiology.report.read",
      ],
    },
    {
      code: "opd_nurse",
      name: "OPD nurse",
      requiredProfession: "NURSING",
      permissions: [
        "facilities.request.sign_off",
        // Slice 30: published rosters of OPD units only (the role is granted hospital-wide).
        "hr.roster.read",
        "patients.patient.read",
        "patients.allergy.read",
        "patients.allergy.record",
        "opd.visit.read",
        "opd.queue.read",
        "opd.vitals.record",
        "opd.vitals.read",
        "opd.note.read",
        "opd.order.read",
        "opd.prescription.read",
        "opd.outcome.read",
        "lab.status.read",
        "radiology.status.read",
        "quality.feedback.slip",
        "quality.complaint.record",
      ],
    },
    {
      code: "pharmacist",
      name: "Pharmacist",
      requiredProfession: "PHARMACY",
      permissions: [
        // Slice 29: reorder levels of the pharmacy and the formulary review. Indents and counts of the pharmacy's own store are the unit_stores role, granted on the PHARMACY unit
        // (a pharmacist is granted hospital-wide, for dispensing, and a hospital-wide grant of a unit permission would reach every unit's indents, issues and stores).
        "pharmacy.reorder.set",
        "pharmacy.formulary_review.read",
        "patients.patient.read",
        "pharmacy.formulary.read",
        "opd.prescription.read",
        "pharmacy.receipt.create",
        "pharmacy.stock.read",
        "pharmacy.dispense",
        "pharmacy.register.read",
        "pharmacy.master.read",
        "pharmacy.master.propose",
        // Slice 20: verify inpatient medicine orders (and the second check of a high-alert one), dispense to the wards, check returns.
        "pharmacy.medication.verify",
        "pharmacy.ward.dispense",
        "pharmacy.return.check",
        // Slice 24: the pharmacy clearance of a discharging patient.
        "inpatient.discharge.clearance.pharmacy",
        "inpatient.discharge.read",
      ],
    },
    // The laboratory (slice 11). Non-clinical roles hold no patient permission: the lab screens carry the name and
    // UHID of the visits they work on. The pathologist is clinical (releases and amends reports).
    { code: "phlebotomist", name: "Phlebotomist", permissions: ["lab.sample.collect", "lab.master.read"] },
    {
      code: "lab_technician",
      name: "Lab technician",
      permissions: [
        "lab.sample.collect",
        "lab.sample.receive",
        "lab.worklist.read",
        "lab.result.enter",
        "lab.result.verify",
        "lab.report.read",
        "lab.critical.record",
        "lab.master.read",
        "lab.master.propose",
      ],
    },
    {
      code: "pathologist",
      name: "Pathologist",
      requiredProfession: "MEDICAL",
      permissions: [
        "lab.worklist.read",
        "lab.report.read",
        "lab.report.release",
        "lab.report.amend",
        "lab.critical.record",
        "lab.critical.oversee",
        "lab.master.read",
        "lab.master.propose",
        "lab.master.approve",
      ],
    },
    // Radiology (slice 12). The desk and the radiographer are not clinical; the radiologist is (a verified medical registration, HIS10).
    // The medical superintendent oversees radiology critical findings with the lab's permission (one page lists both).
    {
      code: "radiology_desk",
      name: "Radiology desk",
      permissions: ["facilities.asset.read", "radiology.booking.manage", "radiology.calendar.read", "radiology.machine.manage", "radiology.master.read", "radiology.master.propose"],
    },
    {
      code: "radiographer",
      name: "Radiographer",
      permissions: ["radiology.study.perform", "radiology.calendar.read", "radiology.report.read", "radiology.master.read", "radiology.master.propose"],
    },
    {
      code: "radiologist",
      name: "Radiologist",
      requiredProfession: "MEDICAL",
      permissions: [
        "radiology.report.write",
        "radiology.report.read",
        "radiology.calendar.read",
        "radiology.critical.record",
        "radiology.master.read",
        "radiology.master.propose",
        "radiology.master.approve",
      ],
    },
    {
      code: "medical_superintendent",
      name: "Medical superintendent",
      permissions: [
        "mis.digest.read", "mis.redflag.read", "mis.redflag.manage", "mis.numbers.read", // slice 36: the digest (shadow and live), the red-flag rules (changes them) and the frozen daily numbers
        "mis.kpi.read", "mis.kpi.sign", "mis.monthly.read", "mis.monthly.manage", "mis.scorecard.all", // slice 37: the KPI dictionary (signs it), the monthly packs (shadow and live, releases early), every scorecard
        "facilities.request.read", "facilities.asset.read",
        "facilities.licence.read", "facilities.waste.read", "facilities.cleaning.read", // slice 33: licences (and so the expired ones), waste and cleaning, read-only
        // Slice 30: every roster and attendance, read-only.
        "hr.roster.read",
        "hr.attendance.read",
        "hr.training.read", // slice 31: training and renewals are read; the expired registrations are acknowledged here (TE14); exits are read
        "hr.renewal.read",
        "hr.renewal.acknowledge",
        "hr.exit.read",
        // Slice 29: contracts, purchase orders and stock adjustments (no limit), non-formulary use, the change of a purchase limit, the formulary review.
        "pharmacy.rate_contract.read",
        "pharmacy.rate_contract.approve",
        "pharmacy.purchase.read",
        "pharmacy.purchase.approve",
        "pharmacy.adjustment.approve",
        "pharmacy.non_formulary.approve",
        "pharmacy.approval_limit.read",
        "pharmacy.approval_limit.change.approve",
        "pharmacy.formulary_review.read",
        // Slice 28: decides what is above the billing head's limit (OPD discounts, inpatient concessions, claim write-offs), approves a change of a limit, reads Not billed.
        "billing.discount.read",
        "billing.discount.approve",
        "billing.claim.close.approve",
        "billing.concession.read",
        "billing.concession.approve",
        "billing.approval_limit.read",
        "billing.approval_limit.change.approve",
        "billing.not_billed.read",
        "lab.critical.oversee",
        "lab.report.read",
        "radiology.report.read",
        "pharmacy.master.read",
        "pharmacy.master.approve",
        "lab.master.read",
        "radiology.master.read",
        // Emergency (slice 14): the board and the register of medico-legal records, hospital-wide.
        "ed.case.read",
        "ed.mlc.read",
        "patients.merge.read",
        // Slice 16: the admissions list, the bed board and the bed operations board.
        "inpatient.admission.read",
        "inpatient.bed.read",
        "inpatient.operations.read",
        // Slice 17: the census, the Background jobs screen, and the approval of ward and bed changes.
        "inpatient.census.read",
        "platform.jobs.read",
        "inpatient.bed_setup.approve",
        // Slice 22: the OT schedule of every theatre (read only).
        "ot.schedule.read",
        // Slice 19: every department's chart and Ward rounds.
        "inpatient.chart.read",
        "inpatient.rounds.oversee",
        // Slice 21: every ward's handovers and their flags.
        "inpatient.handover.oversee",
        // Slice 23: the ICU board of every ICU unit and the device days and ICU occupancy report.
        "inpatient.icu.board.read",
        "inpatient.device_days.read",
        // Slice 24: the Discharges board, an admission's bill, and the approval of a discharge credit.
        "inpatient.discharge.read",
        "billing.ip_bill.read",
        "billing.discharge_credit.approve",
        // Slice 27: reads the packages and the insurance cases.
        "billing.package.read",
        "billing.insurance.read",
        // Slice 25: acknowledge an absconding, read the Stay ends page and review deaths, LAMAs and referrals.
        "inpatient.abscond.acknowledge",
        "inpatient.death.void.approve",
        "inpatient.stay_end.read",
        "quality.review.read",
        "quality.review.write",
        // Slice 34: see every incident and alert, and change the acknowledgement times.
        "quality.incident.read",
        "alerts.read_all",
        "alerts.settings.manage",
        // Slice 26: read any ended stay's chart, approve a reopening, a release of copies and a retention change.
        "records.chart.read",
        "records.chart.reopen.approve",
        "records.release.read",
        "records.release.approve",
        "records.retention.read",
        "records.retention.approve",
        // Appointments (slice 18): read the schedules and the appointments.
        "opd.schedule.read",
        "opd.appointment.read",
        "quality.complaint.read",
        "quality.feedback.read",
      ],
    },
    // The medical records office (slice 15): proposes and decides merges of patient records and their reversals (never its own proposal: the
    // approvals engine refuses maker = checker). Not clinical: no registration needed.
    {
      code: "medical_records",
      name: "Medical records officer",
      permissions: [
        "patients.patient.read", "patients.merge.propose", "patients.merge.approve", "patients.merge.read", "inpatient.stay_end.read", "inpatient.death.registrar",
        // Slice 26: the record of every ended stay: completeness, ICD-10 coding, closing, release of copies and retention.
        "records.chart.read", "records.chart.code", "records.chart.close", "records.chart.reopen.propose",
        "records.release.read", "records.release.request", "records.release.record", "records.release.approve",
        "records.retention.read", "records.retention.propose",
      ],
    },
    // The emergency department (slice 14). The desk is not clinical; the nurse and the doctor are (HIS10). The head of
    // department is granted by IT for one unit (the emergency unit), so reads of medico-legal records stay inside it;
    // no designation suggests it. The quality team reads the register hospital-wide.
    {
      code: "emergency_desk",
      name: "Emergency desk",
      permissions: ["ed.case.register", "ed.case.read", "ed.patient.identify", "patients.patient.read", "patients.merge.propose", "patients.merge.read", "quality.complaint.record"],
    },
    {
      code: "emergency_nurse",
      name: "Emergency nurse",
      requiredProfession: "NURSING",
      permissions: [
        "facilities.request.sign_off",
        // Slice 33: records the biomedical waste of the unit the grant covers and asks for an extra cleaning of its areas.
        "facilities.waste.record",
        "facilities.cleaning.request",
        // Slice 30: the published roster of the unit and its Staff this shift card.
        "hr.roster.read",
        "ed.case.read",
        "ed.triage.record",
        "ed.medication.record",
        "ed.handover.record",
        "patients.patient.read",
        "patients.allergy.read",
        "opd.visit.read",
        "opd.vitals.record",
        "opd.vitals.read",
        "opd.note.read",
        "opd.order.read",
        "opd.prescription.read",
        "lab.status.read",
        "radiology.status.read",
      ],
    },
    {
      code: "emergency_doctor",
      name: "Emergency doctor",
      requiredProfession: "MEDICAL",
      permissions: [
        // Slice 29: the same for an emergency case.
        "mis.scorecard.own", // slice 37: the doctor's own monthly scorecard, from the day it is built, and queries on it
        "pharmacy.non_formulary.request",
        "ed.case.read",
        "ed.treatment.take",
        "ed.disposition.record",
        "ed.mlc.write",
        "patients.patient.read",
        "patients.allergy.read",
        "patients.allergy.record",
        "opd.visit.read",
        "opd.vitals.read",
        "opd.vitals.record",
        "opd.note.read",
        "opd.consult.note",
        "opd.order.place",
        "opd.order.read",
        "pharmacy.formulary.read",
        "opd.prescription.write",
        "opd.prescription.read",
        "lab.report.read",
        "radiology.report.read",
        "pharmacy.master.read",
      ],
    },
    {
      code: "head_of_department",
      name: "Head of department",
      requiredProfession: "MEDICAL",
      // Slice 19: the chart and Ward rounds of the head's own department (the service narrows by the staff record's department).
      // Slice 20: ordering a medicine needs the formulary search (pharmacy.formulary.read), the allergy list the review reads (patients.allergy.read) and
      // the admission read (its encounter, scoped to the head's department like the doctor's), or the Order medicine button would end in a refusal.
      permissions: ["facilities.request.sign_off", "ed.case.read", "ed.mlc.read", "inpatient.chart.read", "inpatient.rounds.oversee", "inpatient.medication.order", "pharmacy.formulary.read", "patients.allergy.read", "inpatient.admission.read", "ot.schedule.read", "inpatient.discharge.advise", "inpatient.discharge.summary.write", "inpatient.discharge.summary.sign", "inpatient.discharge.read", "inpatient.stay_end.read", "inpatient.death.void.propose", "quality.review.read", "quality.review.write", "records.deficiency.read", "hr.roster.read", "hr.roster.write", "hr.staffing_norm.set", "hr.attendance.read", "hr.attendance.mark", "hr.leave.approve", "hr.swap.approve", "hr.training.read", "hr.exit.clear", "quality.complaint.handle", "mis.kpi.read", "mis.monthly.read", "mis.scorecard.department", "mis.scorecard.own"], // slice 37: the dictionary, released packs, the department's released scorecards, and (a head who treats patients) their own
    },
    { code: "quality_team", name: "Quality team", permissions: ["facilities.request.read", "facilities.cleaning.read", "facilities.waste.read", "facilities.licence.read", "ed.case.read", "ed.mlc.read", "inpatient.stay_end.read", "quality.review.read", "quality.review.write", "quality.incident.read", "quality.incident.manage", "alerts.read_all", "quality.complaint.record", "quality.complaint.read", "quality.complaint.manage", "quality.feedback.read", "mis.redflag.read", "mis.kpi.read", "mis.kpi.propose", "mis.monthly.read"] }, // slice 37: reads the dictionary and released packs, proposes definitions
    // The president (slice 36, E7): reads the daily digest (live ones only), the red flags as they stand now, the red-flag rules and the frozen daily numbers; nothing else, no patient permission. The account sees every
    // department's position, so it needs two-step login (an authenticator app at first sign-in). None of these permissions has a unit, so the grant is hospital-wide.
    { code: "president", name: "President", requiresTwoFactor: true, permissions: ["mis.digest.read", "mis.redflag.read", "mis.numbers.read", "mis.kpi.read", "mis.monthly.read", "mis.scorecard.all"] }, // slice 37: the dictionary, released packs and every released scorecard
    // The anaesthetist (slice 22, O1): the pre-anaesthetic check and the anaesthesia record, hospital-wide. A clinical role (medical registration).
    {
      code: "anaesthetist",
      name: "Anaesthetist",
      requiredProfession: "MEDICAL",
      permissions: ["ot.schedule.read", "ot.pac.record", "inpatient.admission.read", "inpatient.chart.read", "patients.allergy.read", "mis.scorecard.own"], // slice 37: own scorecard
    },
    // The OT nurse (slice 22, O1): the theatre day (check in, times, checklist, consumables and implants, close), granted per OT unit. A clinical role (nursing registration).
    {
      code: "ot_nurse",
      name: "OT nurse",
      requiredProfession: "NURSING",
      permissions: ["facilities.request.sign_off", "facilities.waste.record", "facilities.cleaning.request", "pharmacy.indent.create", "pharmacy.indent.read", "pharmacy.count.do", "ot.schedule.read", "ot.case.run", "inpatient.admission.read", "patients.allergy.read", "hr.roster.read"],
    },
    // Facilities (slice 32, E1). The kind of an asset a person may act on (BIOMEDICAL or FACILITY) follows the role, decided by the server: the facilities manager acts on FACILITY assets and
    // on every request but BIOMEDICAL ones to assign; the biomedical engineer on BIOMEDICAL assets and requests. Nobody holds sign_off here: it is held by the nurses and heads (per unit).
    {
      code: "facilities_manager",
      name: "Facilities manager",
      permissions: ["facilities.request.read", "facilities.request.manage", "facilities.asset.read", "facilities.asset.manage", "facilities.maintenance.record", "facilities.limits.manage", "facilities.licence.read", "facilities.compliance.work"],
    },
    { code: "maintenance_technician", name: "Maintenance technician", permissions: ["facilities.request.work"] },
    {
      code: "biomedical_engineer",
      name: "Biomedical engineer",
      permissions: ["facilities.request.read", "facilities.request.manage", "facilities.request.work", "facilities.asset.read", "facilities.asset.manage", "facilities.maintenance.record", "facilities.licence.read", "facilities.compliance.work"],
    },
  ].map((r) => Object.freeze({ ...r, permissions: Object.freeze([...r.permissions]) })),
);

/**
 * Refuses a role list a database must never receive: a permission code that
 * is not registered in shared/src/permissions.js (a typo would grant nothing,
 * silently), or a role or permission listed twice.
 */
export function assertSeedRoles(roles) {
  const codes = new Set();
  for (const r of roles) {
    if (typeof r?.code !== "string" || !/^[a-z][a-z_]{1,63}$/.test(r.code)) throw new Error("Seed role codes are lower-case words");
    if (codes.has(r.code)) throw new Error(`Seed role ${r.code} is listed twice`);
    codes.add(r.code);
    if (!Array.isArray(r.permissions)) throw new Error(`Seed role ${r.code} needs a list of permissions`);
    if (new Set(r.permissions).size !== r.permissions.length) throw new Error(`Seed role ${r.code} lists a permission twice`);
    const unknown = r.permissions.filter((p) => !isPermission(p));
    if (unknown.length > 0) throw new Error(`Seed role ${r.code} holds unregistered permissions: ${unknown.join(", ")}`);
    if (r.requiresTwoFactor !== undefined && typeof r.requiresTwoFactor !== "boolean") {
      throw new Error(`Seed role ${r.code}: requiresTwoFactor is true or false`);
    }
    if (r.grantNeedsApproval !== undefined && typeof r.grantNeedsApproval !== "boolean") {
      throw new Error(`Seed role ${r.code}: grantNeedsApproval is true or false`);
    }
    if (r.requiredProfession !== undefined && r.requiredProfession !== null && !PROFESSIONS.includes(r.requiredProfession)) {
      throw new Error(`Seed role ${r.code}: requiredProfession is one of ${PROFESSIONS.join(", ")}, or null`);
    }
  }
}

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const SEED_DEPARTMENTS = freezeAll([
  { code: "IT", name: "Information Technology" },
  { code: "HR", name: "Human Resources" },
  { code: "ADMIN", name: "Administration" },
  { code: "LABORATORY", name: "Laboratory" },
  { code: "RADIOLOGY", name: "Radiology" },
  { code: "EMERGENCY", name: "Emergency Medicine" },
  { code: "ANAESTHESIOLOGY", name: "Anaesthesiology" }, // slice 22
  { code: "MAINTENANCE", name: "Maintenance and engineering" }, // slice 32
  { code: "BIOMEDICAL", name: "Biomedical engineering" }, // slice 32
]);

/**
 * Units the seed creates (platform_unit_kind): the emergency department's, every emergency case belongs to it (slice 14); the main operation
 * theatre unit (slice 22, O2), which the OT nurse's per-unit grant and the OT store's stock belong to.
 */
export const SEED_UNITS = freezeAll([
  { code: "ED", name: "Emergency department", kind: "EMERGENCY", departmentCode: "EMERGENCY" },
  { code: OT_UNIT_CODE, name: "Main operation theatre", kind: "OT", departmentCode: "ANAESTHESIOLOGY" },
  // Slice 29 (E1): the units that hold stock (the migration made MAIN-STORE and PHARMACY; the upsert leaves them as they are) and the units that consume what they are issued.
  { code: "MAIN-STORE", name: "Main store", kind: "STORE", departmentCode: null },
  { code: "PHARMACY", name: "Pharmacy", kind: "PHARMACY", departmentCode: null },
  { code: "LAB", name: "Laboratory", kind: "LAB", departmentCode: "LABORATORY" },
  { code: "RADIOLOGY", name: "Radiology", kind: "RADIOLOGY", departmentCode: "RADIOLOGY" },
  // Slice 32 (E1): where the maintenance and biomedical staff sit; an asset in a workshop or a store room has a unit to be placed in.
  { code: "MAINT-OFFICE", name: "Maintenance office", kind: "OFFICE", departmentCode: "MAINTENANCE" },
  { code: "BME-WORKSHOP", name: "Biomedical workshop", kind: "OFFICE", departmentCode: "BIOMEDICAL" },
]);

/** The theatres of the main OT (slice 22, O2): added by IT in the seed only. */
export const SEED_THEATRES = freezeAll([
  { code: "OT-1", name: "Theatre 1", unitCode: OT_UNIT_CODE },
  { code: "OT-2", name: "Theatre 2", unitCode: OT_UNIT_CODE },
]);

/** Version 1 of the triage scale: PROVISIONAL until clinicians approve it (slice 14, E10 decision 1). */
export const SEED_TRIAGE_SCALE_V1 = Object.freeze({
  versionNo: 1,
  status: "PROVISIONAL",
  note: "Provisional three-category scale; awaiting clinical approval",
  categories: Object.freeze(Object.entries(DEFAULT_TRIAGE_SCALE).map(([category, c]) => Object.freeze({ category, ...c }))),
});

/** Every designation a seeded role is suggested for (the demo staff use them too). */
export const SEED_DESIGNATIONS = freezeAll([
  { code: "IT_ADMIN", name: "IT Administrator" },
  { code: "HR_MGR", name: "HR Manager" },
  { code: "HR_EXEC", name: "HR Executive" },
  { code: "FRONT_OFFICE_EXEC", name: "Front Office Executive" },
  { code: "CASHIER", name: "Cashier" },
  { code: "MEDICAL_OFFICER", name: "Medical Officer" },
  { code: "STAFF_NURSE", name: "Staff Nurse" },
  { code: "PHARMACIST", name: "Pharmacist" },
  { code: "BILLING_EXEC", name: "Billing Executive" },
  { code: "BILLING_HEAD", name: "Billing Head" },
  { code: "ADMISSION_EXEC", name: "Admission Desk Executive" },
  { code: "PHLEBOTOMIST", name: "Phlebotomist" },
  { code: "LAB_TECHNICIAN", name: "Lab Technician" },
  { code: "PATHOLOGIST", name: "Pathologist" },
  { code: "MEDICAL_SUPERINTENDENT", name: "Medical Superintendent" },
  { code: "RADIOLOGY_DESK_EXEC", name: "Radiology Desk Executive" },
  { code: "RADIOGRAPHER", name: "Radiographer" },
  { code: "RADIOLOGIST", name: "Radiologist" },
  { code: "MEDICAL_RECORDS_OFFICER", name: "Medical Records Officer" },
  // Admission, beds and housekeeping (slice 16).
  { code: "WARD_NURSE", name: "Ward Nurse" },
  { code: "HOUSEKEEPING_STAFF", name: "Housekeeping Staff" },
  { code: "HOUSEKEEPING_SUPERVISOR", name: "Housekeeping Supervisor" },
  { code: "ADMIN_HEAD", name: "Administration Head" }, // slice 33: keeps the licences and statutory duties
  { code: "OPD_COORDINATOR", name: "OPD Coordinator" },
  // Handover and diet (slice 21).
  { code: "NURSING_SUPERINTENDENT", name: "Nursing Superintendent" },
  { code: "DIETICIAN", name: "Dietician" },
  { code: "KITCHEN_SUPERVISOR", name: "Kitchen Supervisor" },
  // The operation theatre (slice 22).
  { code: "ANAESTHETIST", name: "Anaesthetist" },
  { code: "OT_NURSE", name: "OT Nurse" },
  // The ICU (slice 23).
  { code: "INTENSIVIST", name: "Intensivist" },
  // The stores (slice 29).
  { code: "STORE_KEEPER", name: "Store Keeper" },
  { code: "PURCHASE_OFFICER", name: "Purchase Officer" },
  { code: "MATERIALS_MANAGER", name: "Materials Manager" },
  // Facilities (slice 32).
  { code: "MAINTENANCE_TECHNICIAN", name: "Maintenance Technician" },
  { code: "FACILITIES_MANAGER", name: "Facilities Manager" },
  { code: "BIOMEDICAL_ENGINEER", name: "Biomedical Engineer" },
  // The president's digest (slice 36).
  { code: "PRESIDENT", name: "President" },
]);

/**
 * The role each designation suggests when a login is given its roles. Only a
 * suggestion: the grant itself is still an IT administrator's decision.
 * Seeding only adds pairs; it never removes one.
 */
export const SEED_DESIGNATION_ROLES = freezeAll([
  { designation: "IT_ADMIN", role: "it_admin" },
  { designation: "HR_MGR", role: "hr_manager" },
  { designation: "HR_EXEC", role: "hr_executive" },
  { designation: "FRONT_OFFICE_EXEC", role: "front_office" },
  { designation: "CASHIER", role: "cashier" },
  { designation: "MEDICAL_OFFICER", role: "doctor" },
  { designation: "STAFF_NURSE", role: "opd_nurse" },
  { designation: "PHARMACIST", role: "pharmacist" },
  { designation: "BILLING_EXEC", role: "billing_executive" },
  { designation: "BILLING_HEAD", role: "billing_head" },
  { designation: "ADMISSION_EXEC", role: "admission_desk" },
  { designation: "PHLEBOTOMIST", role: "phlebotomist" },
  { designation: "LAB_TECHNICIAN", role: "lab_technician" },
  { designation: "PATHOLOGIST", role: "pathologist" },
  { designation: "MEDICAL_SUPERINTENDENT", role: "medical_superintendent" },
  { designation: "RADIOLOGY_DESK_EXEC", role: "radiology_desk" },
  { designation: "RADIOGRAPHER", role: "radiographer" },
  { designation: "RADIOLOGIST", role: "radiologist" },
  // Emergency (slice 14): a front office executive may also work the emergency desk, a staff nurse the emergency, a medical officer too.
  { designation: "FRONT_OFFICE_EXEC", role: "emergency_desk" },
  { designation: "STAFF_NURSE", role: "emergency_nurse" },
  { designation: "MEDICAL_OFFICER", role: "emergency_doctor" },
  // Patient merge (slice 15).
  { designation: "MEDICAL_RECORDS_OFFICER", role: "medical_records" },
  // Admission, beds and housekeeping (slice 16): a staff nurse may also be a ward nurse.
  { designation: "WARD_NURSE", role: "ward_nurse" },
  { designation: "STAFF_NURSE", role: "ward_nurse" },
  { designation: "HOUSEKEEPING_STAFF", role: "housekeeping" },
  { designation: "HOUSEKEEPING_SUPERVISOR", role: "housekeeping" },
  { designation: "HOUSEKEEPING_SUPERVISOR", role: "housekeeping_supervisor" }, // slice 33: also suggested for the supervisor's own role
  { designation: "ADMIN_HEAD", role: "admin_head" },
  { designation: "PRESIDENT", role: "president" },
  // Appointments (slice 18).
  { designation: "OPD_COORDINATOR", role: "opd_coordinator" },
  // Handover and diet (slice 21).
  { designation: "NURSING_SUPERINTENDENT", role: "nursing_superintendent" },
  { designation: "DIETICIAN", role: "dietician" },
  { designation: "KITCHEN_SUPERVISOR", role: "kitchen" },
  // The operation theatre (slice 22).
  { designation: "ANAESTHETIST", role: "anaesthetist" },
  { designation: "OT_NURSE", role: "ot_nurse" },
  // The ICU (slice 23).
  { designation: "INTENSIVIST", role: "icu_doctor" },
  // The stores (slice 29).
  { designation: "STORE_KEEPER", role: "store_keeper" },
  { designation: "PURCHASE_OFFICER", role: "purchase_officer" },
  { designation: "MATERIALS_MANAGER", role: "materials_manager" },
  // Facilities (slice 32).
  { designation: "MAINTENANCE_TECHNICIAN", role: "maintenance_technician" },
  { designation: "FACILITIES_MANAGER", role: "facilities_manager" },
  { designation: "BIOMEDICAL_ENGINEER", role: "biomedical_engineer" },
]);

/**
 * Refuses a designation-role map that names a designation or role the seed
 * does not ship (a typo would suggest nothing, silently), or a pair twice.
 */
export function assertDesignationRoles(pairs, { designations = SEED_DESIGNATIONS, roles = SEED_ROLES } = {}) {
  if (!Array.isArray(pairs)) throw new Error("The designation-role map is a list of pairs");
  const designationCodes = new Set(designations.map((d) => d.code));
  const roleCodes = new Set(roles.map((r) => r.code));
  const seen = new Set();
  for (const p of pairs) {
    if (!designationCodes.has(p?.designation)) throw new Error(`Designation-role map: unknown designation ${String(p?.designation)}`);
    if (!roleCodes.has(p.role)) throw new Error(`Designation-role map: unknown role ${String(p.role)}`);
    const key = `${p.designation} ${p.role}`;
    if (seen.has(key)) throw new Error(`Designation-role map: ${key} is listed twice`);
    seen.add(key);
  }
}

/**
 * Seeds the reference data. `roles` defaults to SEED_ROLES; it and the
 * designation-role map are checked before anything is written.
 */
export async function seedPlatform(prisma, { roles = SEED_ROLES, designationRoles = SEED_DESIGNATION_ROLES } = {}) {
  assertSeedRoles(roles);
  assertDesignationRoles(designationRoles);
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const r of roles) {
      const role = await tx.role.upsert({
        where: { code: r.code },
        create: {
          code: r.code,
          name: r.name,
          isSystem: true,
          requiresTwoFactor: r.requiresTwoFactor === true,
          grantNeedsApproval: r.grantNeedsApproval === true,
          requiredProfession: r.requiredProfession ?? null,
        },
        update: {},
        select: { id: true },
      });
      // Only tightens: a role that requires two-step login or approval keeps requiring it.
      if (r.requiresTwoFactor === true) {
        await tx.role.updateMany({ where: { id: role.id, requiresTwoFactor: false }, data: { requiresTwoFactor: true } });
      }
      if (r.grantNeedsApproval === true) {
        await tx.role.updateMany({ where: { id: role.id, grantNeedsApproval: false }, data: { grantNeedsApproval: true } });
      }
      // Set where none is (a database from before the column); never changed
      // once set (role_required_profession_guard refuses that to the app).
      if ((r.requiredProfession ?? null) !== null) {
        await tx.role.updateMany({ where: { id: role.id, requiredProfession: null }, data: { requiredProfession: r.requiredProfession } });
      }
      for (const permission of r.permissions) {
        await tx.$executeRaw`INSERT INTO role_permission (role_id, permission) VALUES (${role.id}::uuid, ${permission}) ON CONFLICT DO NOTHING`;
      }
    }
    for (const d of SEED_DEPARTMENTS) {
      await tx.department.upsert({ where: { code: d.code }, create: { ...d }, update: {}, select: { id: true } });
    }
    for (const u of SEED_UNITS) {
      const department = u.departmentCode === null ? null : await tx.department.findUniqueOrThrow({ where: { code: u.departmentCode }, select: { id: true } });
      await tx.unit.upsert({ where: { code: u.code }, create: { code: u.code, name: u.name, kind: u.kind, departmentId: department?.id ?? null }, update: {}, select: { id: true } });
    }
    for (const t of SEED_THEATRES) {
      await tx.$executeRaw`
        INSERT INTO ot_theatre (code, name, unit_id) SELECT ${t.code}, ${t.name}, u.id FROM unit u WHERE u.code = ${t.unitCode}
        ON CONFLICT (code) DO NOTHING`;
    }
    const scale = await tx.edTriageScaleVersion.findUnique({ where: { versionNo: SEED_TRIAGE_SCALE_V1.versionNo }, select: { id: true } });
    if (!scale) {
      const created = await tx.edTriageScaleVersion.create({
        data: { versionNo: SEED_TRIAGE_SCALE_V1.versionNo, status: SEED_TRIAGE_SCALE_V1.status, note: SEED_TRIAGE_SCALE_V1.note },
        select: { id: true },
      });
      await tx.edTriageScaleCategory.createMany({ data: SEED_TRIAGE_SCALE_V1.categories.map((c) => ({ scaleVersionId: created.id, ...c })) });
    }
    for (const d of SEED_DESIGNATIONS) {
      await tx.designation.upsert({ where: { code: d.code }, create: { ...d }, update: {}, select: { id: true } });
    }
    for (const p of designationRoles) {
      const [designation, role] = await Promise.all([
        tx.designation.findUniqueOrThrow({ where: { code: p.designation }, select: { id: true } }),
        tx.role.findUniqueOrThrow({ where: { code: p.role }, select: { id: true } }),
      ]);
      await tx.$executeRaw`INSERT INTO designation_role (designation_id, role_id) VALUES (${designation.id}::uuid, ${role.id}::uuid) ON CONFLICT DO NOTHING`;
    }

    await seedTraining(tx);
    await seedFacilitiesLimits(tx);
    await seedAlertSettings(tx);
    await seedRedFlagRules(tx);

    // Vital range set v1 (PROVISIONAL, adults 18+ only; C2) and demo ICD-10 subset (C7).
    const existingSet = await tx.vitalRangeSet.findUnique({ where: { version: SEED_VITAL_RANGE_SET_V1.version }, select: { id: true } });
    if (!existingSet) {
      const created = await tx.vitalRangeSet.create({
        data: {
          version: SEED_VITAL_RANGE_SET_V1.version,
          status: SEED_VITAL_RANGE_SET_V1.status,
          effectiveFrom: new Date(`${SEED_VITAL_RANGE_SET_V1.effectiveFrom}T00:00:00Z`),
          note: SEED_VITAL_RANGE_SET_V1.note,
        },
        select: { id: true },
      });
      await tx.vitalRange.createMany({
        data: SEED_VITAL_RANGE_SET_V1.ranges.map((r) => ({ rangeSetId: created.id, ...r })),
        skipDuplicates: true,
      });
    }
    // The early-warning scale, version 1 (PROVISIONAL; slice 19, W5): inserted once, never changed after (a later version supersedes it).
    const ews = await tx.ewsScaleVersion.findUnique({ where: { version: SEED_EWS_SCALE_V1.version }, select: { id: true } });
    if (!ews) {
      const created = await tx.ewsScaleVersion.create({
        data: {
          version: SEED_EWS_SCALE_V1.version,
          status: SEED_EWS_SCALE_V1.status,
          effectiveFrom: new Date(`${SEED_EWS_SCALE_V1.effectiveFrom}T00:00:00Z`),
          name: SEED_EWS_SCALE_V1.name,
          note: SEED_EWS_SCALE_V1.note,
          mediumFrom: SEED_EWS_SCALE_V1.thresholds.medium,
          highFrom: SEED_EWS_SCALE_V1.thresholds.high,
          singlePoints: SEED_EWS_SCALE_V1.thresholds.singleParameterPoints,
          intervalZero: SEED_EWS_SCALE_V1.intervalMinutes.ZERO,
          intervalLow: SEED_EWS_SCALE_V1.intervalMinutes.LOW,
          intervalLowMed: SEED_EWS_SCALE_V1.intervalMinutes.LOW_MEDIUM,
          intervalMedium: SEED_EWS_SCALE_V1.intervalMinutes.MEDIUM,
          intervalHigh: SEED_EWS_SCALE_V1.intervalMinutes.HIGH,
        },
        select: { id: true },
      });
      await tx.ewsScaleBand.createMany({ data: SEED_EWS_SCALE_V1.bands.map((b) => ({ versionId: created.id, parameter: b.parameter, low: b.low, high: b.high, points: b.points })) });
    }
    await tx.icd10Code.createMany({
      data: SEED_ICD10_CODES.map((c) => ({ code: c.code, title: c.title, active: true })),
      skipDuplicates: true,
    });
    // A09 is a category, not a leaf: databases seeded before A09.9 existed have it. Deactivate it
    // (signed notes that used it stay readable; the title is frozen and the code is never deleted).
    await tx.icd10Code.updateMany({ where: { code: "A09", active: true }, data: { active: false } });
  });
}

/**
 * The starting training courses and mandatory list (slice 31, TE1 and TE2): starting values the hospital confirms or changes, marked starting_value. Idempotent and never re-adds what
 * HR changed: a course keeps its row (and its edited name and validity), and a requirement that HR removed keeps its row too (active false), so the unique pair is found and left alone.
 * The mandatory list is keyed on the designation (the job title): FIRE, IPC and BMW for everyone; BLS for every nursing and medical designation (those suggesting a role of that
 * profession); ACLS for the intensivist and the anaesthetist; RADSAFE for the radiographer; PSAFETY for every clinical designation. A designation that does not exist is skipped.
 */
export const SEED_TRAINING_COURSES = freezeAll([
  { code: "BLS", name: "Basic life support", validityMonths: 24 },
  { code: "ACLS", name: "Advanced cardiac life support", validityMonths: 24 },
  { code: "FIRE", name: "Fire safety", validityMonths: 12 },
  { code: "IPC", name: "Infection control and hand hygiene", validityMonths: 12 },
  { code: "BMW", name: "Biomedical waste handling", validityMonths: 12 },
  { code: "PSAFETY", name: "Patient safety and incident reporting", validityMonths: 24 },
  { code: "RADSAFE", name: "Radiation safety", validityMonths: 24 },
  { code: "POSH", name: "Prevention of sexual harassment", validityMonths: 36 },
]);
export const SEED_TRAINING_FOR_EVERYONE = Object.freeze(["FIRE", "IPC", "BMW"]);
export const SEED_TRAINING_BY_DESIGNATION = Object.freeze({ ACLS: ["INTENSIVIST", "ANAESTHETIST"], RADSAFE: ["RADIOGRAPHER"] });
/**
 * The four priority limits of the maintenance queue (slice 32, FA2), as starting values: the history row first (the guard wants it), then the limit. Idempotent: a priority that has a
 * row keeps whatever the facilities manager has since set.
 */
async function seedFacilitiesLimits(tx) {
  for (const priority of PRIORITIES) {
    const { assignWithinMinutes: a, doneWithinMinutes: d } = DEFAULT_PRIORITY_LIMITS[priority];
    const [{ n }] = await tx.$queryRaw`SELECT count(*)::int AS n FROM fac_priority_limit WHERE priority = ${priority}::fac_priority`;
    if (n > 0) continue;
    await tx.$executeRaw`INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES (${priority}::fac_priority, ${a}::int, ${d}::int, NULL)`;
    await tx.$executeRaw`INSERT INTO fac_priority_limit (priority, assign_within_minutes, done_within_minutes) VALUES (${priority}::fac_priority, ${a}::int, ${d}::int)`;
  }
}
/**
 * The starting acknowledgement times of the alert kinds (slice 34, QG11): one version per (kind, level) that has a deadline, in force from the start of time, set by no one. Idempotent: a slot
 * that has any version keeps whatever the medical superintendent has since set.
 */
async function seedAlertSettings(tx) {
  for (const { kind, level, defaultMinutes } of ALERT_SETTING_SLOTS) {
    await tx.$executeRaw`
      INSERT INTO alert_ack_setting (kind, level, minutes, effective_from, reason, set_by_staff_id)
      SELECT ${kind}, ${level}::int, ${defaultMinutes}::int, TIMESTAMPTZ '1970-01-01 00:00:00+00', 'Starting value', NULL
       WHERE NOT EXISTS (SELECT 1 FROM alert_ack_setting s WHERE s.kind = ${kind} AND s.level = ${level}::int)`;
  }
}
/**
 * Version 1 of every red-flag signal from the catalogue defaults (slice 36, E4): inserted only for a signal that has no version yet, valid from the start of time, set by no one. Never changes a version:
 * a threshold, severity or owner the medical superintendent has since set is a later version, and the catalogue's defaults are never read again for a signal that has one.
 */
async function seedRedFlagRules(tx) {
  for (const v of defaultRuleVersions()) {
    await tx.$executeRaw`
      INSERT INTO mis_red_flag_rule_version (code, version, threshold, severity, owner_kind, owner_role_code, owner_staff_id, enabled, valid_from, reason, set_by_staff_id)
      SELECT ${v.code}, 1, ${v.threshold}::int, ${v.severity}, 'ROLE', ${v.owner.roleCode}, NULL, ${v.enabled}::boolean, TIMESTAMPTZ '1970-01-01 00:00:00+00', NULL, NULL
       WHERE NOT EXISTS (SELECT 1 FROM mis_red_flag_rule_version x WHERE x.code = ${v.code})`;
  }
}
async function seedTraining(tx) {
  for (const c of SEED_TRAINING_COURSES) {
    await tx.$executeRaw`
      INSERT INTO hr_training_course (code, name, validity_months, starting_value) VALUES (${c.code}, ${c.name}, ${c.validityMonths}::int, true)
      ON CONFLICT (code) DO NOTHING`;
  }
  await tx.$executeRaw`
    INSERT INTO hr_training_requirement (course_id, designation_id, starting_value)
    SELECT c.id, NULL, true FROM hr_training_course c WHERE c.code = ANY(${[...SEED_TRAINING_FOR_EVERYONE]}::text[])
    ON CONFLICT DO NOTHING`;
  for (const [course, designations] of Object.entries(SEED_TRAINING_BY_DESIGNATION)) {
    await tx.$executeRaw`
      INSERT INTO hr_training_requirement (course_id, designation_id, starting_value)
      SELECT c.id, d.id, true FROM hr_training_course c JOIN designation d ON d.code = ANY(${designations}::text[]) WHERE c.code = ${course}
      ON CONFLICT DO NOTHING`;
  }
  for (const [course, professions] of [["BLS", ["NURSING", "MEDICAL"]], ["PSAFETY", ["NURSING", "MEDICAL", "PHARMACY"]]]) {
    await tx.$executeRaw`
      INSERT INTO hr_training_requirement (course_id, designation_id, starting_value)
      SELECT DISTINCT c.id, dr.designation_id, true
        FROM hr_training_course c
        JOIN designation_role dr ON true
        JOIN role r ON r.id = dr.role_id AND r.required_profession::text = ANY(${professions}::text[])
       WHERE c.code = ${course}
      ON CONFLICT DO NOTHING`;
  }
}

/**
 * The early-warning scale version 1 (Phase 2 slice 19, W5): a NEWS2-based default, SpO2 scale 1 only, PROVISIONAL until the hospital's
 * clinicians confirm or replace it. The rules live in shared/ews-rules.js (DEFAULT_EWS_SCALE); this is the same data for the master tables.
 */
export const SEED_EWS_SCALE_V1 = Object.freeze({
  ...DEFAULT_EWS_SCALE,
  effectiveFrom: "2026-01-01",
  note: "Modelled on NEWS2 (Royal College of Physicians, 2017), SpO2 scale 1 only; awaiting clinical approval. Check against the published chart before go-live.",
});

/**
 * Version 1 provisional adult (18+) vital reference ranges (Phase 1 slice 4, C2).
 * Values are in stored units (BMI and temperature in tenths); marked PROVISIONAL
 * until hospital clinicians approve a version. Patients under 18 get NO_RANGE.
 */
export const SEED_VITAL_RANGE_SET_V1 = Object.freeze({
  version: 1,
  status: "PROVISIONAL",
  effectiveFrom: "2026-01-01",
  note: "Provisional commonly cited adult reference values (18 years and over); awaiting clinical approval",
  ranges: Object.freeze(
    [
      { measure: "BMI", ageMinYears: 18, ageMaxYears: null, lowScaled: 185, highScaled: 249 },
      { measure: "SYSTOLIC", ageMinYears: 18, ageMaxYears: null, lowScaled: 90, highScaled: 139 },
      { measure: "DIASTOLIC", ageMinYears: 18, ageMaxYears: null, lowScaled: 60, highScaled: 89 },
      { measure: "PULSE", ageMinYears: 18, ageMaxYears: null, lowScaled: 60, highScaled: 100 },
      { measure: "TEMPERATURE", ageMinYears: 18, ageMaxYears: null, lowScaled: 361, highScaled: 372 },
      { measure: "SPO2", ageMinYears: 18, ageMaxYears: null, lowScaled: 95, highScaled: 100 },
    ].map((r) => Object.freeze(r)),
  ),
});

/**
 * Small demo subset of common OPD diagnoses (Phase 1 slice 4, C7).
 * Codes and titles checked against the WHO ICD-10 browser
 * (https://icd.who.int/browse10/2019/en); all 25 re-verified 2026-12-16 against its JSON concept tree (labels match verbatim).
 */
export const SEED_ICD10_CODES = Object.freeze(
  [
    { code: "A09.9", title: "Gastroenteritis and colitis of unspecified origin" },
    { code: "A97.0", title: "Dengue without warning signs" },
    { code: "B50.9", title: "Plasmodium falciparum malaria, unspecified" },
    { code: "E11.9", title: "Type 2 diabetes mellitus without complications" },
    { code: "E78.5", title: "Hyperlipidaemia, unspecified" },
    { code: "G43.9", title: "Migraine, unspecified" },
    { code: "H10.9", title: "Conjunctivitis, unspecified" },
    { code: "H66.9", title: "Otitis media, unspecified" },
    { code: "I10", title: "Essential (primary) hypertension" },
    { code: "J00", title: "Acute nasopharyngitis [common cold]" },
    { code: "J02.9", title: "Acute pharyngitis, unspecified" },
    { code: "J06.9", title: "Acute upper respiratory infection, unspecified" },
    { code: "J18.9", title: "Pneumonia, unspecified" },
    { code: "J45.9", title: "Asthma, unspecified" },
    { code: "K21.9", title: "Gastro-oesophageal reflux disease without oesophagitis" },
    { code: "K29.7", title: "Gastritis, unspecified" },
    { code: "K52.9", title: "Noninfective gastroenteritis and colitis, unspecified" },
    { code: "L20.9", title: "Atopic dermatitis, unspecified" },
    { code: "M54.5", title: "Low back pain" },
    { code: "N39.0", title: "Urinary tract infection, site not specified" },
    { code: "R05", title: "Cough" },
    { code: "R10.4", title: "Other and unspecified abdominal pain" },
    { code: "R50.9", title: "Fever, unspecified" },
    { code: "R51", title: "Headache" },
    { code: "Z00.0", title: "General medical examination" },
  ].map((c) => Object.freeze(c)),
);

/** Creates the first IT administrator if no human login exists yet. */
export async function seedFirstAdmin(prisma, { username, passwordHash }) {
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    const existing = await tx.user.count({ where: { kind: "HUMAN" } });
    if (existing > 0) return null;
    const [designation, department, role] = await Promise.all([
      tx.designation.findUniqueOrThrow({ where: { code: "IT_ADMIN" }, select: { id: true } }),
      tx.department.findUniqueOrThrow({ where: { code: "IT" }, select: { id: true } }),
      tx.role.findUniqueOrThrow({ where: { code: "it_admin" }, select: { id: true } }),
    ]);
    const staff = await tx.staff.create({
      data: {
        employeeNo: "IT-0001",
        fullName: "First IT Administrator",
        designationId: designation.id,
        departmentId: department.id,
        joinedOn: new Date(Date.UTC(2026, 0, 1)),
      },
      select: { id: true },
    });
    const user = await tx.user.create({
      data: { username, displayName: "IT Administrator", passwordHash, mustChangePassword: true, staffId: staff.id },
      select: { id: true },
    });
    await tx.userRole.create({ data: { userId: user.id, roleId: role.id }, select: { id: true } });
    return user;
  });
}
