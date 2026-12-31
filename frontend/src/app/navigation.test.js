// The navbar's and home page's rules, without rendering: each place shows
// only for a hospital-wide grant of what its route checks (My queue: any
// grant, a unit's as well), a group with no place is left out, and one place
// at a time is "where you are".
import { describe, expect, it } from "vitest";
import { activePlaceId, NAV_GROUPS, PLACES, USER_MENU_PLACES, visibleNav, visibleTasks } from "./navigation.js";
import { APPROVAL_KINDS } from "./approval-kinds.js";

const UNIT = ["00000000-0000-4000-8000-000000000051"];

/** useAuth().can over `grants`: [code, "all" | [unit ids]] (as AuthProvider decides it). */
function canFrom(grants) {
  const map = new Map(grants);
  return (code, { hospitalWide = false } = {}) => map.has(code) && (!hospitalWide || map.get(code) === "all");
}
const allOf = (codes) => canFrom(codes.map((c) => [c, "all"]));
const unitOnly = (codes) => canFrom(codes.map((c) => [c, UNIT]));

const EVERY_HOSPITAL_CODE = [
  "patients.patient.read",
  "patients.patient.register",
  "patients.patient.update",
  "patients.allergy.read",
  "patients.allergy.record",
  "patients.merge.propose",
  "patients.merge.approve",
  "patients.merge.read",
  "billing.tariff.read",
  "billing.tariff.propose",
  "billing.tariff.approve",
  "billing.catalogue.propose",
  "billing.catalogue.approve",
  "billing.payment.collect",
  "billing.charge.read",
  "billing.discount.read",
  "billing.refund.read",
  "billing.day_close",
  "billing.deposit.read",
  "billing.not_billed.read",
  "opd.visit.read",
  "opd.visit.create",
  "opd.visit.cancel",
  "opd.queue.read",
  "opd.consult.queue",
  "opd.vitals.read",
  "opd.vitals.record",
  "opd.note.read",
  "opd.consult.note",
  "opd.prescription.read",
  "pharmacy.formulary.read",
  "pharmacy.receipt.create",
  "pharmacy.stock.read",
  "pharmacy.dispense",
  "pharmacy.register.read",
  "pharmacy.medication.verify",
  "pharmacy.ward.dispense",
  "pharmacy.return.check",
  "opd.followup.read",
  "opd.referral.read",
  "opd.appointment.read",
  "opd.appointment.book",
  "opd.appointment.cancel",
  "opd.appointment.checkin",
  "opd.appointment.mine",
  "opd.schedule.read",
  "opd.schedule.manage",
  "inpatient.admission_request.read",
  "inpatient.admission.manage",
  "inpatient.operations.read",
  "inpatient.bed.read",
  "inpatient.ward.care",
  "inpatient.transfer.request",
  "inpatient.housekeeping.work",
  "lab.sample.collect",
  "lab.sample.receive",
  "lab.worklist.read",
  "lab.critical.record",
  "lab.critical.oversee",
  "radiology.booking.manage",
  "radiology.calendar.read",
  "radiology.machine.manage",
  "radiology.study.perform",
  "radiology.report.write",
  "radiology.critical.record",
  "pharmacy.master.read",
  "lab.master.read",
  "radiology.master.read",
  "ed.case.register",
  "ed.case.read",
  "ed.patient.identify",
  "ed.mlc.read",
];

// The demo roles' slice 3 permissions (spec phase-1-slice-3-opd-visit.md, section 4).
const FRONT_OFFICE = ["patients.patient.read", "patients.patient.register", "patients.patient.update", "opd.visit.read", "opd.visit.create", "opd.visit.cancel", "opd.queue.read"];
const CASHIER = ["patients.patient.read", "billing.tariff.read", "opd.visit.read", "billing.payment.collect"];
const DOCTOR = ["patients.patient.read", "opd.visit.read", "opd.consult.queue"];
const BILLING_EXECUTIVE = ["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose", "billing.charge.read"];
const BILLING_HEAD = ["billing.tariff.read", "billing.tariff.approve", "billing.catalogue.approve", "billing.charge.read"];

// The demo roles' administration permissions (backend/src/platform/seed/platform-seed.js).
const IT_ADMIN = ["platform.users.read", "platform.users.manage", "platform.roles.manage", "platform.audit.read", "hr.staff.read", "hr.department.manage"];
const HR_MANAGER = ["hr.staff.read", "hr.staff.manage", "hr.registration.verify", "platform.users.read"];
const HR_EXECUTIVE = ["hr.staff.read", "hr.staff.manage"];
const EVERY_CODE = [...EVERY_HOSPITAL_CODE, ...new Set([...IT_ADMIN, ...HR_MANAGER]), "inpatient.census.read", "platform.jobs.read", "inpatient.bed_setup.propose", "inpatient.bed_setup.approve", "inpatient.money_setup.propose", "inpatient.money_setup.approve", "inpatient.rounds.oversee", "inpatient.handover.write", "inpatient.handover.oversee", "inpatient.diet.order", "inpatient.kitchen.list", "ot.schedule.read", "ot.pac.record", "ot.case.run", "inpatient.icu.board.read", "inpatient.device_days.read", "inpatient.discharge.read", "billing.ip_bill.read", "billing.dues.read", "quality.review.read", "quality.incident.read", "quality.incident.manage", "quality.complaint.read", "quality.feedback.read", "inpatient.stay_end.read", "inpatient.death.registrar", "records.chart.read", "records.deficiency.read", "records.release.read", "records.retention.read", "billing.package.read", "billing.insurance.read", "billing.approval_limit.read", "pharmacy.rate_contract.read", "pharmacy.approval_limit.read", "pharmacy.indent.read", "pharmacy.indent.create", "pharmacy.issue", "pharmacy.count.do", "pharmacy.adjustment.approve", "pharmacy.formulary_review.read", "pharmacy.purchase.read", "hr.roster.read", "hr.staffing_norm.set", "hr.leave.record", "hr.leave.approve", "hr.roster.write", "hr.attendance.read", "hr.attendance.import", "hr.attendance.mark", "hr.training.read", "hr.training.manage", "hr.renewal.read", "hr.renewal.acknowledge", "hr.exit.read", "hr.exit.clear", "facilities.request.read", "facilities.request.manage", "facilities.request.work", "facilities.request.sign_off", "facilities.asset.read", "facilities.asset.manage", "facilities.maintenance.record", "facilities.limits.manage", "facilities.cleaning.read", "facilities.cleaning.manage", "facilities.cleaning.work", "facilities.cleaning.request", "facilities.waste.record", "facilities.waste.read", "facilities.waste.handover", "facilities.licence.read", "facilities.licence.manage", "facilities.compliance.work", "alerts.read_all", "alerts.settings.manage", "mis.digest.read", "mis.redflag.read", "mis.redflag.manage", "mis.numbers.read", "mis.kpi.read", "mis.kpi.propose", "mis.kpi.sign", "mis.monthly.read", "mis.monthly.manage", "mis.scorecard.own", "mis.scorecard.department", "mis.scorecard.all"]; // slice 37 (monthly MIS), 36 (governance), 32 (facilities), 24, 25, 26, 27, 28, 29 (masters, purchase)

const names = (groups) => groups.map((g) => [g.label, g.items.map((p) => p.label)]);

describe("slice 7 places", () => {
  it("the admission desk sees only Admissions; front office sees Follow-ups and Referrals under Front office", () => {
    expect(names(visibleNav(allOf(["inpatient.admission_request.read", "inpatient.admission_request.handle"]), APPROVAL_KINDS))).toEqual([["Admissions", ["Admission requests"]]]);
    const fo = visibleNav(allOf([...FRONT_OFFICE, "opd.followup.read", "opd.referral.read"]), APPROVAL_KINDS).find((g) => g.id === "front-office");
    expect(fo.items.map((p) => p.label)).toEqual(["Find a patient", "Register a patient", "OPD queues", "Visits left open", "Follow-ups", "Referrals"]);
  });
  it("a unit-only grant opens none of them", () => {
    expect(names(visibleNav(unitOnly(["opd.followup.read", "opd.referral.read", "inpatient.admission_request.read"]), APPROVAL_KINDS))).toEqual([]);
  });
});

describe("slice 16 places (admission, beds, wards)", () => {
  it("the admission desk sees Admissions and Transfers, and the bed board and operations with their grants", () => {
    expect(names(visibleNav(allOf(["inpatient.admission_request.read", "inpatient.admission.manage", "inpatient.bed.read", "inpatient.operations.read"]), APPROVAL_KINDS))).toEqual([
      ["Admissions", ["Admission requests", "Admissions", "Transfers"]],
      ["Wards and beds", ["Bed board", "Bed operations"]],
    ]);
  });
  it("a ward nurse's unit-only grants open My ward and the bed board; housekeeping opens Beds to clean; a doctor Inpatients", () => {
    expect(names(visibleNav(unitOnly(["inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["My ward", "Bed board"]]]);
    expect(names(visibleNav(unitOnly(["inpatient.housekeeping.work", "inpatient.bed.read"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Bed board", "Beds to clean"]]]);
    expect(names(visibleNav(allOf(["inpatient.transfer.request"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Inpatients"]]]);
  });
  it("Ward rounds opens for the oversee permission only", () => {
    expect(names(visibleNav(allOf(["inpatient.rounds.oversee"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Ward rounds"]]]);
  });
  it("Handovers opens for the handover oversee permission held hospital-wide; the ward's Handover page is reached from My ward", () => {
    expect(names(visibleNav(allOf(["inpatient.handover.oversee"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Handovers"]]]);
    expect(visibleNav(unitOnly(["inpatient.handover.oversee", "inpatient.handover.write"]), APPROVAL_KINDS)).toEqual([]);
  });
  it("Diet orders and the Kitchen list open for their permissions held hospital-wide, not for a unit grant", () => {
    expect(names(visibleNav(allOf(["inpatient.diet.order"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Diet orders"]]]);
    expect(names(visibleNav(allOf(["inpatient.kitchen.list"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Kitchen list"]]]);
    expect(visibleNav(unitOnly(["inpatient.diet.order", "inpatient.kitchen.list"]), APPROVAL_KINDS)).toEqual([]);
  });
  it("the desk's places need a hospital-wide grant", () => {
    expect(visibleNav(unitOnly(["inpatient.admission.manage", "inpatient.operations.read"]), APPROVAL_KINDS)).toEqual([]);
  });
});

describe("slice 17 places (census, background jobs)", () => {
  it("Census opens for a hospital-wide read grant, under Wards and beds, and not for a unit-only grant", () => {
    expect(names(visibleNav(allOf(["inpatient.census.read"]), APPROVAL_KINDS))).toEqual([["Wards and beds", ["Census"]]]);
    expect(visibleNav(unitOnly(["inpatient.census.read"]), APPROVAL_KINDS)).toEqual([]);
    expect(visibleNav(allOf(["inpatient.census.rerun"]), APPROVAL_KINDS)).toEqual([]);
  });
  it("Background jobs opens for platform.jobs.read, under Administration", () => {
    expect(names(visibleNav(allOf(["platform.jobs.read"]), APPROVAL_KINDS))).toEqual([["Administration", ["Background jobs"]]]);
    expect(visibleNav(unitOnly(["platform.jobs.read"]), APPROVAL_KINDS)).toEqual([]);
  });
});

describe("slice 17 setup places (bed setup, room classes and deposits)", () => {
  it("Bed setup opens for whoever proposes or approves it, under Wards and beds", () => {
    for (const code of ["inpatient.bed_setup.propose", "inpatient.bed_setup.approve"]) {
      expect(names(visibleNav(allOf([code]), APPROVAL_KINDS)).filter(([g]) => g === "Wards and beds")).toEqual([["Wards and beds", ["Bed setup"]]]);
    }
    expect(visibleNav(unitOnly(["inpatient.bed_setup.propose"]), APPROVAL_KINDS)).toEqual([]);
  });
  it("Room classes and deposits opens for whoever proposes or approves it, under Billing", () => {
    for (const code of ["inpatient.money_setup.propose", "inpatient.money_setup.approve"]) {
      expect(names(visibleNav(allOf([code]), APPROVAL_KINDS)).filter(([g]) => g === "Billing")).toEqual([["Billing", ["Room classes and deposits"]]]);
    }
    expect(visibleNav(unitOnly(["inpatient.money_setup.propose"]), APPROVAL_KINDS)).toEqual([]);
  });
});

describe("slice 16 money places (deposits)", () => {
  it("Deposits opens for a hospital-wide read grant, under Billing, and not for a unit-only grant or for fee collecting alone", () => {
    expect(names(visibleNav(allOf(["billing.deposit.read"]), APPROVAL_KINDS))).toEqual([["Billing", ["Deposits"]]]);
    expect(names(visibleNav(allOf(["billing.payment.collect", "billing.deposit.read"]), APPROVAL_KINDS))).toEqual([["Billing", ["Cashier", "Deposits"]]]);
    expect(visibleNav(unitOnly(["billing.deposit.read"]), APPROVAL_KINDS)).toEqual([]);
    expect(visibleNav(allOf(["billing.deposit.collect"]), APPROVAL_KINDS)).toEqual([]);
  });
});

describe("slice 20 pharmacy places", () => {
  it.each([
    ["pharmacy.ward.dispense", ["Ward dispensing"]],
    ["pharmacy.return.check", ["Returns"]],
  ])("%s alone opens only its place, hospital-wide", (code, labels) => {
    expect(names(visibleNav(allOf([code]), APPROVAL_KINDS))).toEqual([["Pharmacy", labels]]);
    expect(visibleNav(unitOnly([code]), APPROVAL_KINDS)).toEqual([]);
  });
  it("pharmacy.medication.verify opens Medicine orders, and the Approvals inbox for the second check", () => {
    expect(names(visibleNav(allOf(["pharmacy.medication.verify"]), APPROVAL_KINDS))).toEqual([
      ["Pharmacy", ["Medicine orders"]],
      ["Approvals", ["Inbox", "My requests"]],
    ]);
    expect(visibleNav(unitOnly(["pharmacy.medication.verify"]), APPROVAL_KINDS)).toEqual([]);
  });
  it("the high-alert second check is an approval kind of the verify permission", () => {
    expect(APPROVAL_KINDS["pharmacy.high_alert_check"]).toMatchObject({ approvePermission: "pharmacy.medication.verify", proposePermission: "pharmacy.medication.verify" });
  });
});

describe("slice 8 places", () => {
  const PHARMACIST = ["opd.prescription.read", "pharmacy.formulary.read", "pharmacy.receipt.create", "pharmacy.stock.read", "pharmacy.dispense", "pharmacy.register.read"];
  it("the pharmacist sees every pharmacy place", () => {
    expect(names(visibleNav(allOf(PHARMACIST), APPROVAL_KINDS))).toEqual([
      ["Pharmacy", ["Prescriptions", "To hand over", "Goods receipt", "Stock", "Near expiry", "Expired", "Bounces", "H1 register", "Narcotic register", "Implant register"]],
      ["Stores", ["Below reorder level"]], // slice 29: the pharmacist also reads the reorder lists (pharmacy.stock.read)
    ]);
  });
  it.each([
    ["pharmacy.dispense", ["To hand over"], []],
    ["pharmacy.stock.read", ["Stock", "Near expiry", "Expired"], [["Stores", ["Below reorder level"]]]],
    ["pharmacy.register.read", ["Bounces", "H1 register", "Narcotic register", "Implant register"], []],
  ])("%s alone opens only its places", (code, labels, stores) => {
    expect(names(visibleNav(allOf([code]), APPROVAL_KINDS))).toEqual([["Pharmacy", labels], ...stores]);
    expect(visibleNav(unitOnly([code]), APPROVAL_KINDS)).toEqual([]);
  });
  it("Goods receipt needs the drug search too", () => {
    expect(visibleNav(allOf(["pharmacy.receipt.create"]), APPROVAL_KINDS)).toEqual([]);
    expect(names(visibleNav(allOf(["pharmacy.receipt.create", "pharmacy.formulary.read"]), APPROVAL_KINDS))).toEqual([["Pharmacy", ["Goods receipt"]]]);
  });
});

describe("slice 13 places (masters)", () => {
  it.each([
    ["pharmacy.master.read", [["Pharmacy", ["Formulary", "Vendors"]]]],
    ["lab.master.read", [["Laboratory", ["Test setup"]]]],
    ["radiology.master.read", [["Radiology", ["Study setup"]]]],
  ])("%s alone opens only its places", (code, expected) => {
    expect(names(visibleNav(allOf([code]), APPROVAL_KINDS))).toEqual(expected);
    expect(visibleNav(unitOnly([code]), APPROVAL_KINDS)).toEqual([]);
  });
  it("the propose grants alone open nothing (the read grant opens the screens)", () => {
    expect(names(visibleNav(allOf(["pharmacy.master.propose", "lab.master.propose", "radiology.master.propose"]), APPROVAL_KINDS))).toEqual([["Approvals", ["My requests"]]]);
  });
  it("the approve grants open the Inbox", () => {
    expect(names(visibleNav(allOf(["lab.master.approve"]), APPROVAL_KINDS))).toEqual([["Approvals", ["Inbox"]]]);
  });
  it("each kind is wired with its permission pair and home", () => {
    expect(APPROVAL_KINDS["pharmacy.formulary_change"]).toMatchObject({ approvePermission: "pharmacy.master.approve", proposePermission: "pharmacy.master.propose", proposerHome: "/pharmacy/formulary" });
    expect(APPROVAL_KINDS["lab.test_setup_change"]).toMatchObject({ approvePermission: "lab.master.approve", proposePermission: "lab.master.propose", proposerHome: "/lab/test-setup" });
    expect(APPROVAL_KINDS["radiology.study_setup_change"]).toMatchObject({ approvePermission: "radiology.master.approve", proposePermission: "radiology.master.propose", proposerHome: "/radiology/study-setup" });
  });
});

describe("slice 29 stock places (Stores)", () => {
  const stores = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "stores")?.items.map((p) => p.label) ?? [];
  it("each holder sees the places of their own grant: raisers Indents, the store keeper Issue, counters Receive transfers and Stock counts, approvers Adjustments", () => {
    expect(stores(allOf(["pharmacy.indent.create"]))).toEqual(["Indents"]);
    expect(stores(allOf(["pharmacy.indent.read", "pharmacy.issue"]))).toEqual(["Indents", "Issue"]);
    expect(stores(allOf(["pharmacy.count.do"]))).toEqual(["Receive transfers", "Stock counts", "Adjustments"]);
    expect(stores(allOf(["pharmacy.adjustment.approve"]))).toEqual(["Stock counts", "Adjustments"]);
  });
  it("indents, counts and transfers are granted per unit, so a grant for some units only opens them", () => {
    expect(stores(unitOnly(["pharmacy.indent.create"]))).toEqual(["Indents"]);
    expect(stores(unitOnly(["pharmacy.count.do"]))).toEqual(["Receive transfers", "Stock counts", "Adjustments"]);
  });
});

describe("visibleNav", () => {
  it("shows every group and place to a user holding every permission hospital-wide", () => {
    // Stay ends is under Medical records for whoever files the registrar report (who holds every code here) and under Wards and beds for everyone else.
    const only = (g) => g.places.filter((id) => id !== "stayEnds").map((id) => PLACES[id].label);
    // A group with no place yet (Stores, until its builders add theirs) is left out of the navbar.
    expect(names(visibleNav(allOf(EVERY_CODE), APPROVAL_KINDS))).toEqual(NAV_GROUPS.filter((g) => g.places.length > 0).map((g) => [g.label, only(g)]));
    expect(NAV_GROUPS.at(-1)).toMatchObject({ label: "Administration", places: ["staff", "logins", "departments", "backgroundJobs"] });
  });

  it("shows the appointment places under Front office by permission: Appointments and To rebook to a reader, Reminder calls to a booker", () => {
    const places = (codes) => visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "front-office")?.items.map((p) => p.label) ?? [];
    expect(places(["opd.appointment.read"])).toEqual(["Appointments", "To rebook"]);
    expect(places(["opd.appointment.book"])).toEqual(["Reminder calls"]);
    expect(places(["opd.appointment.read", "opd.appointment.book"])).toEqual(["Appointments", "Reminder calls", "To rebook"]);
    expect(places(["opd.appointment.cancel", "opd.appointment.checkin"])).toEqual([]);
    expect(names(visibleNav(unitOnly(["opd.appointment.read", "opd.appointment.book"]), APPROVAL_KINDS))).toEqual([]);
  });

  it("shows only My queue, My appointments and the ward screens for the same permissions held for some units only", () => {
    expect(names(visibleNav(unitOnly(EVERY_CODE.filter((c) => !c.startsWith("ed."))), APPROVAL_KINDS))).toEqual([
      ["OPD", ["My queue", "My appointments"]],
      ["Wards and beds", ["My ward", "Inpatients", "Ward rounds", "Discharges", "Stay ends", "Records to complete", "ICU board", "Device days", "Bed board", "Beds to clean"]],
      ["Operation theatre", ["Today's cases", "OT schedule"]],
      ["Pharmacy", ["Expired"]], // slice 29: a counter of a unit reads the expired stock of that store
      ["Stores", ["Indents", "Issue", "Receive transfers", "Stock counts", "Adjustments"]], // slice 29: indents, counts and transfers are granted per unit
      ["Quality", ["Reviews"]],
      ["Staff", ["Rosters", "Staffing norms", "Leave", "Training calendar", "Training due", "Courses"]], // slice 30: any grant opens Rosters, Staffing norms (a keeper) and Leave (hr.roster.write); slice 31: any hr.training.read grant (a head of department reads their own department) opens the training places
      ["Facilities", ["My work", "Sign off", "Priority limits", "Assets", "PM and calibration due", "Contracts ending", "Breakdowns", "Cleaning rounds", "Cleaning schedules", "Cleaning compliance", "Extra cleaning", "Waste bags", "Waste report"]], // slice 32 (and the cleaning places of slice 33: any one unit grant opens them): any grant opens each place, except the request queues, whose lists the server refuses to a unit-scoped grant (hospital-wide only)
    ]);
  });

  it.each([
    ["an IT administrator", IT_ADMIN, ["Staff", "Logins", "Departments"]],
    ["an HR manager", HR_MANAGER, ["Staff", "Logins"]],
    ["an HR executive", HR_EXECUTIVE, ["Staff"]],
    ["someone with logins alone", ["platform.users.read"], ["Logins"]],
    ["someone who may manage staff without reading it", ["hr.staff.manage", "platform.users.manage"], null],
    ["someone who may add departments without reading staff", ["hr.department.manage"], null],
  ])("Administration for %s", (_, codes, places) => {
    const admin = visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "administration");
    expect(admin ? admin.items.map((p) => p.label) : null).toEqual(places);
  });

  it.each([
    // IT administrators approve each other's privileged access changes (platform.roles.manage) and make them.
    ["an IT administrator", IT_ADMIN, ["Inbox", "My requests"]],
    ["someone who may hand out roles, alone", ["platform.roles.manage"], ["Inbox", "My requests"]],
    ["someone who may reset logins but not hand out roles", ["platform.users.read", "platform.users.manage"], null],
    // HR managers verify professional registrations (hr.registration.verify) and enter them (hr.staff.manage).
    ["an HR manager", HR_MANAGER, ["Inbox", "My requests"]],
    // HR executives enter registrations for someone else to verify.
    ["an HR executive", HR_EXECUTIVE, ["My requests"]],
    ["someone who may verify registrations, alone", ["hr.registration.verify"], ["Inbox"]],
    ["a billing head", ["billing.tariff.read", "billing.tariff.approve", "billing.catalogue.approve"], ["Inbox"]],
  ])("Approvals for %s", (_, codes, places) => {
    const approvals = visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "approvals");
    expect(approvals ? approvals.items.map((p) => p.label) : null).toEqual(places);
  });

  it("Approvals for IT needs platform.roles.manage hospital-wide", () => {
    const can = canFrom([
      ["platform.users.read", "all"],
      ["platform.roles.manage", UNIT],
    ]);
    expect(visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "approvals")).toBeUndefined();
  });

  it("Approvals for HR needs its grants hospital-wide", () => {
    const can = canFrom([
      ["hr.staff.read", "all"],
      ["hr.staff.manage", UNIT],
      ["hr.registration.verify", UNIT],
    ]);
    expect(visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "approvals")).toBeUndefined();
  });

  it.each([
    ["front office", FRONT_OFFICE, [["Front office", ["Find a patient", "Register a patient", "OPD queues", "Visits left open"]]]],
    ["a cashier", CASHIER, [["Front office", ["Find a patient"]], ["Billing", ["Cashier", "Catalogue and prices"]]]],
    ["a doctor", DOCTOR, [["Front office", ["Find a patient"]], ["OPD", ["My queue"]]]],
    [
      "a billing executive",
      BILLING_EXECUTIVE,
      [
        ["Billing", ["Unpaid orders", "Catalogue and prices", "Propose a price change", "Propose a catalogue change", "Charge exceptions"]],
        ["Approvals", ["My requests"]],
      ],
    ],
    ["a billing head", BILLING_HEAD, [["Billing", ["Unpaid orders", "Catalogue and prices", "Charge exceptions"]], ["Approvals", ["Inbox"]]]],
  ])("the navbar of %s", (_, codes, groups) => {
    expect(names(visibleNav(allOf(codes), APPROVAL_KINDS))).toEqual(groups);
  });

  it("the cashier's and OPD's places need their own grant, hospital-wide, and nothing else; My queue any grant", () => {
    expect(names(visibleNav(allOf(["billing.payment.collect"]), APPROVAL_KINDS))).toEqual([["Billing", ["Cashier"]]]);
    expect(names(visibleNav(allOf(["billing.charge.read"]), APPROVAL_KINDS))).toEqual([["Billing", ["Unpaid orders", "Charge exceptions"]]]);
    expect(names(visibleNav(allOf(["opd.queue.read"]), APPROVAL_KINDS))).toEqual([["Front office", ["OPD queues", "Visits left open"]]]);
    expect(names(visibleNav(allOf(["opd.consult.queue"]), APPROVAL_KINDS))).toEqual([["OPD", ["My queue"]]]);
    expect(visibleNav(unitOnly(["billing.payment.collect", "billing.charge.read", "opd.queue.read"]), APPROVAL_KINDS)).toEqual([]);
    // The doctor's own queue: the server lists only their own patients, so a unit's grant is enough.
    expect(names(visibleNav(unitOnly(["opd.consult.queue"]), APPROVAL_KINDS))).toEqual([["OPD", ["My queue"]]]);
    // Creating or reading visits is reached from a patient's page, not the navbar.
    expect(visibleNav(allOf(["opd.visit.read", "opd.visit.create", "opd.visit.cancel"]), APPROVAL_KINDS)).toEqual([]);
  });

  it("leaves out a group with no place the user may open", () => {
    expect(names(visibleNav(allOf(["patients.patient.read"]), APPROVAL_KINDS))).toEqual([["Front office", ["Find a patient"]]]);
    expect(visibleNav(allOf([]), APPROVAL_KINDS)).toEqual([]);
  });

  it("the forms need read too, as their routes sit inside the read guard", () => {
    expect(names(visibleNav(allOf(["patients.patient.register", "billing.tariff.propose", "billing.catalogue.propose"]), APPROVAL_KINDS))).toEqual([
      ["Approvals", ["My requests"]],
    ]);
  });
});

describe("USER_MENU_PLACES", () => {
  it("offers My requests and Security to every login, though the navbar shows My requests only to proposers", () => {
    expect(USER_MENU_PLACES).toEqual(["myRequests", "security"]);
    expect(PLACES.security.mayOpen(allOf([]), APPROVAL_KINDS)).toBe(true);
    const navLabels = (can) => visibleNav(can, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.id));
    expect(navLabels(allOf([]))).not.toContain("myRequests");
    expect(navLabels(allOf(["billing.tariff.read"]))).not.toContain("myRequests");
    expect(navLabels(allOf(["billing.tariff.propose"]))).toContain("myRequests");
    for (const id of USER_MENU_PLACES) expect(PLACES[id]).toBeTruthy();
  });
});

describe("activePlaceId", () => {
  const places = [
    PLACES.home,
    PLACES.findPatient,
    PLACES.registerPatient,
    PLACES.opdQueues,
    PLACES.myQueue,
    PLACES.cashier,
    PLACES.catalogue,
    PLACES.proposePrice,
    PLACES.chargeExceptions,
    PLACES.unpaidOrders,
    PLACES.inbox,
    PLACES.myRequests,
    PLACES.staff,
    PLACES.logins,
    PLACES.departments,
  ];
  it.each([
    ["/", "home"],
    ["/patients", "findPatient"],
    ["/patients/new", "registerPatient"],
    ["/patients/00000000-0000-4000-8000-000000000061", "findPatient"],
    ["/patients/00000000-0000-4000-8000-000000000061/edit", "findPatient"],
    ["/billing", "catalogue"],
    ["/billing/services/00000000-0000-4000-8000-0000000005e1", "catalogue"],
    ["/billing/changes/new", "proposePrice"],
    ["/approvals", "inbox"],
    ["/approvals/mine", "myRequests"],
    ["/approvals/00000000-0000-4000-8000-0000000000a1", "inbox"],
    ["/admin/staff", "staff"],
    ["/admin/staff/new", "staff"],
    ["/admin/staff/00000000-0000-4000-8000-000000000071/edit", "staff"],
    ["/admin/logins", "logins"],
    ["/admin/logins/00000000-0000-4000-8000-000000000081", "logins"],
    ["/admin/departments", "departments"],
    ["/account/security", null],
    ["/account/two-step", null],
    ["/change-password", null],
    ["/patientsx", null],
    ["/patients/00000000-0000-4000-8000-000000000061/visits/new", "findPatient"],
    ["/opd/queues", "opdQueues"],
    ["/opd/queue", "myQueue"],
    ["/opd/visits/00000000-0000-4000-8000-000000000091", null],
    ["/billing/cashier", "cashier"],
    ["/billing/cashier/receipts/00000000-0000-4000-8000-000000000092", "cashier"],
    ["/billing/charge-exceptions", "chargeExceptions"],
    ["/billing/orders-due", "unpaidOrders"],
  ])("%s is in %s", (pathname, id) => {
    expect(activePlaceId(places, pathname)).toBe(id);
  });

  it("only among the places shown", () => {
    expect(activePlaceId([PLACES.home, PLACES.myRequests], "/approvals/00000000-0000-4000-8000-0000000000a1")).toBeNull();
  });
});

describe("visibleTasks", () => {
  it("never offers a task for a grant held for some units only, but My queue, My appointments and the ward screens (the server scopes them)", () => {
    expect(visibleTasks(unitOnly(EVERY_CODE.filter((c) => !c.startsWith("ed."))), APPROVAL_KINDS).map((t) => t.id)).toEqual(["myQueue", "myAppointments", "myWard", "inpatients", "otSchedule", "todaysCases", "wardRounds", "bedBoard", "bedsToClean", "cleaningRounds"]);
  });

  it("a doctor whose grants are for a unit: My queue, and nothing needing a hospital-wide grant", () => {
    expect(visibleTasks(unitOnly(DOCTOR), APPROVAL_KINDS).map((t) => t.id)).toEqual(["myQueue"]);
  });

  it("each tile links where its place does, and only counts what the app reads", () => {
    for (const t of visibleTasks(allOf(EVERY_CODE), APPROVAL_KINDS)) {
      expect(t.to).toBe(PLACES[t.id].to);
      expect([null, "inbox", "myPending", "locked"]).toContain(t.count);
    }
  });

  it.each([
    ["an IT administrator: approvals waiting, my requests, logins (with the locked count), staff, departments, security", IT_ADMIN, ["inbox", "myRequests", "logins", "staff", "departments", "security"]],
    ["an HR manager: approvals waiting, my requests, staff and new staff (reading logins gives no IT tile)", HR_MANAGER, ["inbox", "myRequests", "staff", "newStaff"]],
    ["an HR executive: my requests, staff and new staff", HR_EXECUTIVE, ["myRequests", "staff", "newStaff"]],
    ["IT tiles need the grant hospital-wide", ["platform.users.read", "hr.staff.read"], ["staff"]],
    ["front office: find, register, and the OPD queues", FRONT_OFFICE, ["findPatient", "registerPatient", "opdQueues", "leftOpen"]],
    ["a cashier: the cashier first, then find and the catalogue", CASHIER, ["cashier", "findPatient", "catalogue"]],
    ["a doctor: my queue first, then find", DOCTOR, ["myQueue", "findPatient"]],
    ["a billing executive: proposals, my requests, charge exceptions", BILLING_EXECUTIVE, ["proposePrice", "proposeCatalogue", "myRequests", "unpaidOrders", "chargeExceptions"]],
    ["a billing head: approvals waiting, the catalogue, charge exceptions", BILLING_HEAD, ["inbox", "catalogue", "unpaidOrders", "chargeExceptions"]],
  ])("%s", (_, codes, tiles) => {
    expect(visibleTasks(allOf(codes), APPROVAL_KINDS).map((t) => t.id)).toEqual(tiles);
  });

  it("the logins tile counts the locked logins", () => {
    expect(visibleTasks(allOf(IT_ADMIN), APPROVAL_KINDS).find((t) => t.id === "logins").count).toBe("locked");
  });

  it("an IT tile's extra permission counts only hospital-wide", () => {
    const can = canFrom([
      ["platform.users.read", "all"],
      ["platform.users.manage", UNIT],
    ]);
    expect(visibleTasks(can, APPROVAL_KINDS).map((t) => t.id)).toEqual([]);
  });
});

describe("Discounts and Refunds (slice 10a)", () => {
  it("show for the read permissions, each on its own", () => {
    const billing = (codes) => names(visibleNav(allOf(codes), APPROVAL_KINDS)).find(([g]) => g === "Billing")?.[1] ?? null;
    expect(billing(["billing.discount.read"])).toEqual(["Discounts"]);
    expect(billing(["billing.refund.read"])).toEqual(["Refunds"]);
    expect(billing(["billing.discount.propose"])).toBeNull();
  });
  it.each([
    ["/billing/discounts", "discounts"],
    ["/billing/refunds", "refunds"],
    ["/billing/cashier/refunds/00000000-0000-4000-8000-0000000000b7", "cashier"],
  ])("%s is in %s", (pathname, id) => {
    expect(activePlaceId(Object.values(PLACES), pathname)).toBe(id);
  });
});

describe("Not billed (slice 28)", () => {
  it("shows for billing.not_billed.read alone, hospital-wide only, and its path is its own place", () => {
    const billing = (can) => names(visibleNav(can, APPROVAL_KINDS)).find(([g]) => g === "Billing")?.[1] ?? null;
    expect(billing(allOf(["billing.not_billed.read"]))).toEqual(["Not billed"]);
    expect(billing(unitOnly(["billing.not_billed.read"]))).toBeNull();
    expect(billing(allOf(["billing.discount.read"]))).toEqual(["Discounts"]);
    expect(activePlaceId(Object.values(PLACES), "/billing/not-billed")).toBe("notBilled");
  });
});

describe("Day close (slice 10b)", () => {
  it("shows for billing.day_close alone, hospital-wide only, and its path is its own place", () => {
    const billing = (can) => names(visibleNav(can, APPROVAL_KINDS)).find(([g]) => g === "Billing")?.[1] ?? null;
    expect(billing(allOf(["billing.day_close"]))).toEqual(["Day close"]);
    expect(billing(unitOnly(["billing.day_close"]))).toBeNull();
    expect(activePlaceId(Object.values(PLACES), "/billing/day-close")).toBe("dayClose");
  });
});

describe("Laboratory (slice 11)", () => {
  it.each([
    ["a phlebotomist", ["lab.sample.collect"], ["Sample collection"]],
    ["a lab technician", ["lab.sample.collect", "lab.sample.receive", "lab.worklist.read", "lab.critical.record"], ["Sample collection", "Receive samples", "Lab worklist", "Critical values"]],
    ["a pathologist", ["lab.worklist.read", "lab.critical.oversee"], ["Lab worklist", "Critical values"]],
    ["the medical superintendent", ["lab.critical.oversee"], ["Critical values"]],
    ["a doctor reading reports", ["lab.report.read", "lab.status.read"], null],
  ])("the Laboratory group of %s", (_, codes, places) => {
    const lab = visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "laboratory");
    expect(lab ? lab.items.map((p) => p.label) : null).toEqual(places);
  });

  it("each place needs a hospital-wide grant", () => {
    expect(visibleNav(unitOnly(["lab.sample.collect", "lab.sample.receive", "lab.worklist.read", "lab.critical.record"]), APPROVAL_KINDS)).toEqual([]);
  });

  it("the lab tiles link where their places do", () => {
    const tiles = visibleTasks(allOf(["lab.sample.collect", "lab.sample.receive", "lab.worklist.read", "lab.critical.oversee"]), APPROVAL_KINDS).map((t) => t.id);
    expect(tiles).toEqual(["sampleCollection", "receiveSamples", "labWorklist", "criticalValues"]);
  });
});

describe("Radiology (slice 12)", () => {
  it.each([
    ["the radiology desk", ["radiology.booking.manage", "radiology.calendar.read", "radiology.machine.manage"], ["To book", "Machine calendar", "Machines"]],
    ["a radiographer", ["radiology.study.perform", "radiology.calendar.read"], ["Machine calendar", "Today's studies"]],
    ["a radiologist", ["radiology.report.write", "radiology.calendar.read", "radiology.critical.record"], ["Machine calendar", "Reporting", "Critical values"]],
    ["a doctor reading reports", ["radiology.report.read"], null],
    ["an OPD nurse", ["radiology.status.read"], null],
  ])("the Radiology group of %s", (_, codes, places) => {
    const group = visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "radiology");
    expect(group ? group.items.map((p) => p.label) : null).toEqual(places);
  });

  it("each place needs a hospital-wide grant", () => {
    expect(visibleNav(unitOnly(["radiology.booking.manage", "radiology.calendar.read", "radiology.machine.manage", "radiology.study.perform", "radiology.report.write"]), APPROVAL_KINDS)).toEqual([]);
  });

  it("the medical superintendent sees one Critical values entry, in the Laboratory group", () => {
    const groups = visibleNav(allOf(["lab.critical.oversee", "radiology.report.read"]), APPROVAL_KINDS);
    expect(names(groups)).toEqual([["Laboratory", ["Critical values"]]]);
  });
});

describe("Doctor schedules and My appointments (slice 18)", () => {
  const places = (codes, kind = allOf) => visibleNav(kind(codes), APPROVAL_KINDS).find((g) => g.id === "opd")?.items.map((p) => p.label) ?? [];
  it("Doctor schedules needs opd.schedule.read hospital-wide; My appointments any grant of opd.appointment.mine", () => {
    expect(places(["opd.schedule.read"])).toEqual(["Doctor schedules"]);
    expect(places(["opd.schedule.manage"])).toEqual([]);
    expect(places(["opd.appointment.mine"])).toEqual(["My appointments"]);
    expect(places(["opd.appointment.mine"], unitOnly)).toEqual(["My appointments"]);
    expect(places(["opd.schedule.read"], unitOnly)).toEqual([]);
  });

  it("each has a home tile for the same permission, linking where the place does", () => {
    const tiles = (codes) => visibleTasks(allOf(codes), APPROVAL_KINDS).map((t) => [t.id, t.to]);
    expect(tiles(["opd.schedule.read"])).toEqual([["doctorSchedules", "/opd/schedules"]]);
    expect(tiles(["opd.appointment.mine"])).toEqual([["myAppointments", "/opd/appointments/mine"]]);
  });
});

describe("slice 22 pharmacy place: the Implant register", () => {
  it("opens with a hospital-wide ot.schedule.read; a unit-only grant does not", () => {
    const pharmacy = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "pharmacy")?.items.map((p) => p.label) ?? [];
    expect(pharmacy(allOf(["ot.schedule.read"]))).toEqual(["Implant register"]);
    expect(pharmacy(unitOnly(["ot.schedule.read"]))).toEqual([]);
  });
});

describe("slice 22 places: OT schedule and Pre-anaesthetic checks (Operation theatre)", () => {
  const ot = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "ot")?.items.map((p) => p.label) ?? [];
  it("the OT schedule opens for any ot.schedule.read grant, a unit's as well", () => {
    expect(ot(allOf(["ot.schedule.read"]))).toEqual(["OT schedule"]);
    expect(ot(unitOnly(["ot.schedule.read"]))).toEqual(["OT schedule"]);
  });
  it("Pre-anaesthetic checks opens only for a hospital-wide ot.pac.record grant (the anaesthetist)", () => {
    expect(ot(allOf(["ot.schedule.read", "ot.pac.record"]))).toEqual(["OT schedule", "Pre-anaesthetic checks"]);
    expect(ot(unitOnly(["ot.pac.record"]))).toEqual([]);
  });
  it("Today's cases opens for any ot.case.run grant, a unit's as well (the OT nurse)", () => {
    expect(ot(unitOnly(["ot.schedule.read", "ot.case.run"]))).toEqual(["Today's cases", "OT schedule"]);
    expect(ot(allOf(["ot.case.run"]))).toEqual(["Today's cases"]);
  });
  it("a ward nurse or a doctor without OT grants sees no Operation theatre group", () => {
    expect(ot(allOf(["inpatient.chart.read", "inpatient.ward.care"]))).toEqual([]);
  });
});

describe("slice 24 places", () => {
  it("shows Inpatient bills for a hospital-wide billing.ip_bill.read, and Discharges also for a grant on some units only", () => {
    expect(PLACES.inpatientBills.mayOpen(allOf(["billing.ip_bill.read"]))).toBe(true);
    expect(PLACES.inpatientBills.mayOpen(unitOnly(["billing.ip_bill.read"]))).toBe(false);
    expect(PLACES.discharges.mayOpen(unitOnly(["inpatient.discharge.read"]))).toBe(true);
    expect(PLACES.discharges.mayOpen(allOf(["billing.ip_bill.read"]))).toBe(false);
  });

  it("lists Discharges under Billing only for the billing desk and the cashier (a hospital-wide reader who also bills)", () => {
    expect(PLACES.billingDischarges.mayOpen(allOf(["inpatient.discharge.read", "billing.ip_bill.read"]))).toBe(true);
    expect(PLACES.billingDischarges.mayOpen(allOf(["inpatient.discharge.read", "billing.settlement.collect"]))).toBe(true);
    expect(PLACES.billingDischarges.mayOpen(allOf(["inpatient.discharge.read"]))).toBe(false);
    expect(PLACES.billingDischarges.mayOpen(unitOnly(["inpatient.discharge.read", "billing.ip_bill.read"]))).toBe(false);
  });
});

describe("slice 27 places (packages)", () => {
  it("shows Packages under Billing for a hospital-wide billing.package.read only", () => {
    expect(PLACES.packages.mayOpen(allOf(["billing.package.read"]))).toBe(true);
    expect(PLACES.packages.mayOpen(unitOnly(["billing.package.read"]))).toBe(false);
    expect(PLACES.packages.mayOpen(allOf(["billing.tariff.read"]))).toBe(false);
    expect(NAV_GROUPS.find((g) => g.id === "billing").places).toContain("packages");
  });
});

describe("slice 25 places (dues and reviews)", () => {
  it("shows Dues under Billing for a hospital-wide billing.dues.read only", () => {
    expect(PLACES.dues.mayOpen(allOf(["billing.dues.read"]))).toBe(true);
    expect(PLACES.dues.mayOpen(unitOnly(["billing.dues.read"]))).toBe(false);
    expect(PLACES.dues.mayOpen(allOf(["billing.ip_bill.read"]))).toBe(false);
    expect(NAV_GROUPS.find((g) => g.id === "billing").places).toContain("dues");
  });

  it("shows Reviews in a Quality group for a quality.review.read grant of any unit (the head of department reads its own cases)", () => {
    expect(PLACES.reviews.mayOpen(allOf(["quality.review.read"]))).toBe(true);
    expect(PLACES.reviews.mayOpen(unitOnly(["quality.review.read"]))).toBe(true);
    expect(PLACES.reviews.mayOpen(allOf(["quality.review.write"]))).toBe(false);
    expect(NAV_GROUPS.find((g) => g.id === "quality").places).toContain("reviews");
  });
});

describe("the Stay ends page (slice 25)", () => {
  const groupsWith = (can) => visibleNav(can, APPROVAL_KINDS).filter((g) => g.items.some((p) => p.id === "stayEnds" || p.id === "recordsStayEnds")).map((g) => g.label);
  it("is under Wards and beds for the ward side, for a unit grant as well", () => {
    expect(groupsWith(unitOnly(["inpatient.stay_end.read"]))).toEqual(["Wards and beds"]);
    expect(groupsWith(allOf(["inpatient.stay_end.read"]))).toEqual(["Wards and beds"]);
  });
  it("shows Releases and Retention under Medical records by their own read permission", () => {
    const places = (codes) => visibleNav(allOf(codes), APPROVAL_KINDS).find((g) => g.id === "medical-records")?.items.map((p) => p.label) ?? [];
    expect(places(["records.release.read"])).toEqual(["Releases"]);
    expect(places(["records.retention.read"])).toEqual(["Retention"]);
    expect(places(["records.release.request", "records.retention.propose"])).toEqual([]);
    expect(names(visibleNav(unitOnly(["records.release.read", "records.retention.read"]), APPROVAL_KINDS))).toEqual([]);
  });

  it("is under Medical records for the one who files the registrar report, and only there", () => {
    expect(groupsWith(allOf(["inpatient.stay_end.read", "inpatient.death.registrar"]))).toEqual(["Medical records"]);
  });
  it("is not shown without inpatient.stay_end.read", () => {
    expect(groupsWith(allOf(["inpatient.death.registrar", "inpatient.discharge.read"]))).toEqual([]);
  });
});

describe("slice 29 masters places (Stores)", () => {
  it("each of Rate contracts, Purchase approval limits and Formulary review opens for its own read permission, hospital-wide", () => {
    expect(names(visibleNav(allOf(["pharmacy.rate_contract.read"]), APPROVAL_KINDS))).toEqual([["Stores", ["Rate contracts"]]]);
    expect(names(visibleNav(allOf(["pharmacy.approval_limit.read"]), APPROVAL_KINDS))).toEqual([["Stores", ["Purchase approval limits"]]]);
    expect(names(visibleNav(allOf(["pharmacy.formulary_review.read"]), APPROVAL_KINDS))).toEqual([["Stores", ["Formulary review"]]]);
    expect(PLACES.rateContracts.to).toBe("/stores/rate-contracts");
    expect(PLACES.purchaseLimits.to).toBe("/stores/purchase-limits");
    expect(PLACES.formularyReview.to).toBe("/stores/formulary-review");
  });
  it("a unit-only grant opens none of them", () => {
    expect(names(visibleNav(unitOnly(["pharmacy.rate_contract.read", "pharmacy.approval_limit.read", "pharmacy.formulary_review.read"]), APPROVAL_KINDS))).toEqual([]);
  });
  it("the three new approval kinds are wired with the permission pairs of the contract", () => {
    expect(APPROVAL_KINDS["pharmacy.rate_contract"]).toMatchObject({ approvePermission: "pharmacy.rate_contract.approve", proposePermission: "pharmacy.rate_contract.propose" });
    expect(APPROVAL_KINDS["pharmacy.non_formulary_use"]).toMatchObject({ approvePermission: "pharmacy.non_formulary.approve", proposePermission: "pharmacy.non_formulary.request" });
    expect(APPROVAL_KINDS["pharmacy.approval_limit_change"]).toMatchObject({ approvePermission: "pharmacy.approval_limit.change.approve", proposePermission: "pharmacy.approval_limit.change.propose" });
  });
});

describe("slice 29 purchase places (Stores)", () => {
  it("Purchase orders open for pharmacy.purchase.read and Below reorder level for pharmacy.stock.read, hospital-wide", () => {
    expect(names(visibleNav(allOf(["pharmacy.purchase.read"]), APPROVAL_KINDS))).toEqual([["Stores", ["Purchase orders", "Receipts without an order"]]]);
    expect(PLACES.purchaseOrders.to).toBe("/stores/purchase-orders");
    expect(PLACES.belowReorder.to).toBe("/stores/below-reorder");
    expect(names(visibleNav(unitOnly(["pharmacy.purchase.read", "pharmacy.stock.read"]), APPROVAL_KINDS))).toEqual([]);
  });
  it("the store keeper (receipt.create, purchase.read, no drug search) has a place that opens Goods receipt against an order (ST-A2)", () => {
    const stores = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "stores")?.items.map((p) => [p.label, p.to]) ?? [];
    expect(stores(allOf(["pharmacy.receipt.create", "pharmacy.purchase.read"]))).toContainEqual(["Receive goods", "/pharmacy/goods-receipts/against-order"]);
    expect(stores(allOf(["pharmacy.purchase.read"])).map(([l]) => l)).not.toContain("Receive goods");
  });
  it("the materials manager (purchase.read, no receipt.create) has a place that opens the receipts without an order (ST-A3)", () => {
    const stores = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "stores")?.items.map((p) => [p.label, p.to]) ?? [];
    expect(stores(allOf(["pharmacy.purchase.read"]))).toContainEqual(["Receipts without an order", "/stores/receipts-without-order"]);
  });
  it("the bounce list and the implant register need pharmacy.register.read, not stock.read (ST-P1)", () => {
    const pharmacy = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "pharmacy")?.items.map((p) => p.label) ?? [];
    expect(pharmacy(allOf(["pharmacy.stock.read"]))).toEqual(["Stock", "Near expiry", "Expired"]);
  });
  it("a counter without stock.read still has the Expired place (ST-A6)", () => {
    const pharmacy = (can) => visibleNav(can, APPROVAL_KINDS).find((g) => g.id === "pharmacy")?.items.map((p) => p.label) ?? [];
    expect(pharmacy(unitOnly(["pharmacy.count.do"]))).toEqual(["Expired"]);
  });
  it("the purchase order approval kind is wired with the permission pair of the contract", () => {
    expect(APPROVAL_KINDS["pharmacy.purchase_order"]).toMatchObject({ title: "Purchase order", approvePermission: "pharmacy.purchase.approve", proposePermission: "pharmacy.purchase.create", proposerHome: "/stores/purchase-orders" });
  });
});
