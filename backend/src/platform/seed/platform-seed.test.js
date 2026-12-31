// The shipped roles: who may find, register and correct patients, and who may
// see, propose and approve prices and the service catalogue.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_EWS_SCALE } from "@his/shared/ews-rules";
import { isPermission } from "@his/shared/permissions";
import { createPrisma } from "../db/client.js";
import { SYSTEM_USER_ID, withTx } from "../db/tx.js";
import { ownerClient, testDb } from "#test/helpers.js";
import {
  assertDesignationRoles,
  assertSeedRoles,
  SEED_DEPARTMENTS,
  SEED_DESIGNATION_ROLES,
  SEED_DESIGNATIONS,
  SEED_ROLES,
  SEED_TRAINING_COURSES,
  seedPlatform,
} from "./platform-seed.js";

const PATIENT_READ = "patients.patient.read";
const PATIENT_CODES = ["patients.patient.read", "patients.patient.register", "patients.patient.update"];
const TARIFF_READ = "billing.tariff.read";
const BILLING_EXECUTIVE_CODES = [
  "billing.approval_limit.read", // slice 28
  "billing.concession.propose",
  "billing.concession.read",
  "billing.not_billed.read",
  "billing.catalogue.propose",
  "billing.charge.read",
  "billing.deposit.read",
  "billing.discharge_credit.propose", // slice 24
  "billing.discount.propose",
  "billing.discount.read",
  "billing.dues.read", // slice 25
  "billing.exception.price",
  "billing.insurance.read", // slice 27
  "billing.insurance.write",
  "billing.claim.close.propose",
  "billing.package.attach.propose",
  "billing.package.change.propose",
  "billing.package.read",
  "billing.payer.change.propose",
  "billing.payer.read",
  "billing.ip_bill.make",
  "billing.ip_bill.read",
  "billing.refund.propose",
  "billing.refund.read",
  "billing.tariff.propose",
  "billing.tariff.read",
  "inpatient.admission.read",
  "inpatient.census.read",
  "inpatient.discharge.read",
  "inpatient.money_setup.propose",
  "inpatient.stay_end.read",
].sort();
const BILLING_HEAD_CODES = [
  "billing.approval_limit.change.propose", // slice 28
  "billing.approval_limit.read",
  "billing.concession.approve",
  "billing.concession.read",
  "billing.not_billed.read",
  "hr.exit.clear", // slice 31: clears the Accounts item of an exit
  "billing.catalogue.approve",
  "billing.charge.read",
  "billing.day_close",
  "billing.deposit.read",
  "billing.discharge_credit.approve", // slice 24
  "billing.discount.approve",
  "billing.discount.read",
  "billing.dues.read", // slice 25
  "billing.insurance.read", // slice 27
  "billing.insurance.rules",
  "billing.claim.close.approve",
  "billing.package.attach.approve",
  "billing.package.change.approve",
  "billing.package.read",
  "billing.payer.change.approve",
  "billing.payer.read",
  "billing.ip_bill.make",
  "billing.ip_bill.read",
  "billing.refund.approve",
  "billing.refund.read",
  "billing.tariff.approve",
  "billing.tariff.read",
  "inpatient.admission.read",
  "inpatient.census.read",
  "inpatient.census.rerun",
  "inpatient.deposit_waiver.approve",
  "inpatient.discharge.read",
  "inpatient.money_setup.approve",
  "inpatient.stay_end.read",
].sort();
// OPD (slice 3, spec section 4).
const FRONT_OFFICE_CODES = [...PATIENT_CODES, "ed.patient.identify", "patients.merge.propose", "patients.merge.read", "opd.appointment.book", "opd.appointment.cancel", "opd.appointment.checkin", "opd.appointment.read", "opd.followup.read", "opd.outcome.read", "opd.queue.read", "opd.referral.read", "opd.schedule.read", "opd.visit.cancel", "opd.visit.close", "opd.visit.create", "opd.visit.read", "quality.complaint.record", "quality.feedback.slip"].sort();
const CASHIER_CODES = ["billing.concession.read", "billing.insurance.read", "billing.package.read", "billing.payer.read", "billing.deposit.collect", "billing.deposit.read", "billing.dues.read", "billing.payment.collect", "billing.refund.read", "inpatient.admission.read", "billing.ip_bill.read", "billing.settlement.collect", "inpatient.discharge.read", "inpatient.gate_pass.issue", "inpatient.stay_end.read", "billing.tariff.read", "opd.visit.read", PATIENT_READ].sort();
const DOCTOR_CODES = [
  "inpatient.admission.read",
  "inpatient.bed.read",
  "inpatient.chart.read",
  "inpatient.device.record",
  "inpatient.discharge.advise", // slice 24
  "inpatient.discharge.read",
  "inpatient.discharge.summary.sign",
  "inpatient.discharge.summary.write",
  "inpatient.ews.review",
  "inpatient.medication.order",
  "inpatient.order.place",
  "inpatient.round.write",
  "inpatient.transfer.request",
  "lab.report.read",
  "radiology.report.read",
  "opd.appointment.mine",
  "opd.consult.note",
  "opd.consult.queue",
  "opd.note.read",
  "opd.order.place",
  "opd.order.read",
  "opd.outcome.read",
  "opd.outcome.write",
  "opd.prescription.read",
  "opd.prescription.write",
  "opd.schedule.read",
  "opd.visit.read",
  "opd.vitals.read",
  "opd.vitals.record",
  "mis.scorecard.own",
  "ot.booking.write",
  "ot.operation_note.write",
  "ot.schedule.read",
  "patients.allergy.read",
  "patients.allergy.record",
  PATIENT_READ,
  "pharmacy.formulary.read",
  "pharmacy.master.read",
  "pharmacy.non_formulary.request", // slice 29
  "inpatient.lama.record", "inpatient.referral_out.record", "inpatient.stay_end.read",
  "inpatient.death.record", "inpatient.death.certify", "inpatient.death.void.propose",
  "records.deficiency.read",
].sort();
const PHARMACIST_CODES = [PATIENT_READ, "opd.prescription.read", "pharmacy.formulary.read", "pharmacy.receipt.create", "pharmacy.stock.read", "pharmacy.dispense", "pharmacy.register.read", "pharmacy.master.read", "pharmacy.master.propose", "pharmacy.medication.verify", "pharmacy.ward.dispense", "pharmacy.return.check", "inpatient.discharge.clearance.pharmacy", "inpatient.discharge.read", "pharmacy.reorder.set", "pharmacy.formulary_review.read"].sort();
const OPD_NURSE_CODES = [
  "facilities.request.sign_off", // slice 32: signs off a maintenance fault of the unit
  "hr.roster.read", // slice 30: published rosters of OPD units
  "lab.status.read",
  "radiology.status.read",
  "opd.note.read",
  "opd.order.read",
  "opd.outcome.read",
  "opd.prescription.read",
  "opd.queue.read",
  "opd.visit.read",
  "opd.vitals.read",
  "opd.vitals.record",
  "patients.allergy.read",
  "patients.allergy.record",
  "quality.complaint.record", // slice 35
  "quality.feedback.slip",
  PATIENT_READ,
].sort();
const PROPOSE = ["billing.tariff.propose", "billing.catalogue.propose", "billing.discount.propose", "billing.refund.propose", "billing.discharge_credit.propose", "billing.payer.change.propose", "billing.package.change.propose", "billing.package.attach.propose", "billing.claim.close.propose"];
const APPROVE = ["billing.tariff.approve", "billing.catalogue.approve", "billing.discount.approve", "billing.refund.approve", "billing.discharge_credit.approve", "billing.payer.change.approve", "billing.package.change.approve", "billing.package.attach.approve", "billing.claim.close.approve"];

let prisma;
let owner;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
  owner = await ownerClient();
});

afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

/** code -> { id, name, isSystem, requiresTwoFactor, permissions (sorted) } for every seeded role, read from the database. */
async function seededRoles() {
  const roles = await prisma.role.findMany({
    where: { code: { in: SEED_ROLES.map((r) => r.code) } },
    select: {
      id: true,
      code: true,
      name: true,
      isSystem: true,
      requiresTwoFactor: true,
      grantNeedsApproval: true,
      requiredProfession: true,
      permissions: { select: { permission: true } },
    },
  });
  return Object.fromEntries(
    roles.map((r) => [
      r.code,
      {
        id: r.id,
        name: r.name,
        isSystem: r.isSystem,
        requiresTwoFactor: r.requiresTwoFactor,
        grantNeedsApproval: r.grantNeedsApproval,
        requiredProfession: r.requiredProfession,
        permissions: r.permissions.map((p) => p.permission).sort(),
      },
    ]),
  );
}

/** "DESIGNATION role" for every pair in designation_role, sorted. */
async function seededMap() {
  const rows = await prisma.designationRole.findMany({ select: { designation: { select: { code: true } }, role: { select: { code: true } } } });
  return rows.map((r) => `${r.designation.code} ${r.role.code}`).sort();
}

/** Runs one statement as the owner, the system user acting (fixtures the app may not write). */
async function asOwner(sql, params = []) {
  await owner.query("BEGIN");
  try {
    await owner.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    await owner.query(sql, params);
    await owner.query("COMMIT");
  } catch (err) {
    await owner.query("ROLLBACK");
    throw err;
  }
}

const byCode = (code) => SEED_ROLES.find((r) => r.code === code);

describe("SEED_ROLES", () => {
  it("adds the four patient-facing roles with the permissions of the specs (OPD codes from slice 3)", () => {
    expect([...byCode("front_office").permissions].sort()).toEqual(FRONT_OFFICE_CODES);
    expect([...byCode("doctor").permissions].sort()).toEqual(DOCTOR_CODES);
    expect([...byCode("opd_nurse").permissions].sort()).toEqual(OPD_NURSE_CODES);
    expect([...byCode("pharmacist").permissions].sort()).toEqual(PHARMACIST_CODES);
    expect([...byCode("cashier").permissions].sort()).toEqual(CASHIER_CODES);
    expect(byCode("front_office").name).toBe("Front office (registration)");
    expect(byCode("cashier").name).toBe("Cashier");
    expect(byCode("doctor").name).toBe("Doctor (OPD)");
    expect(byCode("pharmacist").name).toBe("Pharmacist");
  });

  it("slice 17 permissions go to the roles the spec names (W2)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("platform.jobs.read")).toEqual(["it_admin", "medical_superintendent"]);
    expect(holders("inpatient.census.read")).toEqual(["admission_desk", "billing_executive", "billing_head", "medical_superintendent"]);
    expect(holders("inpatient.census.rerun")).toEqual(["billing_head"]);
    expect(holders("inpatient.bed_setup.propose")).toEqual(["admission_desk"]);
    expect(holders("inpatient.bed_setup.approve")).toEqual(["medical_superintendent"]);
    expect(holders("inpatient.money_setup.propose")).toEqual(["billing_executive"]);
    expect(holders("inpatient.money_setup.approve")).toEqual(["billing_head"]);
  });

  it("slice 19 permissions go to the roles the spec names (W1)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("inpatient.chart.read")).toEqual(["anaesthetist", "doctor", "head_of_department", "icu_doctor", "medical_superintendent", "ward_nurse"]);
    expect(holders("inpatient.round.write")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.order.place")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.observation.record")).toEqual(["ward_nurse"]);
    expect(holders("inpatient.ews.review")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.rounds.oversee")).toEqual(["head_of_department", "icu_doctor", "medical_superintendent"]);
  });

  it("slice 20 permissions go to the roles the spec names (M2)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("inpatient.medication.order")).toEqual(["doctor", "head_of_department", "icu_doctor"]);
    expect(holders("inpatient.medication.administer")).toEqual(["ward_nurse"]);
    for (const code of ["pharmacy.medication.verify", "pharmacy.ward.dispense", "pharmacy.return.check"]) expect(holders(code), code).toEqual(["pharmacist"]);
  });

  it("slice 21 permissions go to the roles the spec names (H1)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("inpatient.handover.write")).toEqual(["ward_nurse"]);
    expect(holders("inpatient.handover.oversee")).toEqual(["medical_superintendent", "nursing_superintendent"]);
    expect(holders("inpatient.diet.order")).toEqual(["dietician", "ward_nurse"]);
    expect(holders("inpatient.kitchen.list")).toEqual(["dietician", "kitchen"]);
    const by = (c) => [...SEED_ROLES.find((r) => r.code === c).permissions].sort();
    expect(by("nursing_superintendent")).toEqual(["facilities.cleaning.read", "facilities.request.sign_off", "facilities.waste.read", "hr.attendance.mark", "hr.attendance.read", "hr.exit.clear", "hr.leave.approve", "hr.renewal.read", "hr.roster.read", "hr.roster.write", "hr.staffing_norm.set", "hr.swap.approve", "hr.training.manage", "hr.training.read", "inpatient.abscond.record", "inpatient.admission.read", "inpatient.bed.read", "inpatient.body.release", "inpatient.device_days.read", "inpatient.discharge.read", "inpatient.handover.oversee", "inpatient.icu.board.read", "inpatient.stay_end.read", "pharmacy.indent.create", "pharmacy.indent.read", "quality.complaint.record", "records.deficiency.read"]);
    expect(by("dietician")).toEqual(["inpatient.admission.read", "inpatient.diet.order", "inpatient.kitchen.list", "patients.allergy.read"]);
    expect(by("kitchen")).toEqual(["inpatient.kitchen.list"]);
    expect(by("dietician")).not.toContain("inpatient.chart.read"); // DT11
    expect(SEED_DESIGNATIONS.map((d) => d.code)).toEqual(expect.arrayContaining(["NURSING_SUPERINTENDENT", "DIETICIAN", "KITCHEN_SUPERVISOR"]));
  });

  it("slice 25 permissions go to the roles the spec names (E1)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("inpatient.lama.record")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.referral_out.record")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.abscond.record")).toEqual(["nursing_superintendent", "ward_nurse"]);
    expect(holders("inpatient.abscond.acknowledge")).toEqual(["medical_superintendent"]);
    expect(holders("inpatient.death.record")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.death.certify")).toEqual(["doctor", "icu_doctor"]);
    expect(holders("inpatient.death.void.propose")).toEqual(["doctor", "head_of_department", "icu_doctor"]);
    expect(holders("inpatient.death.void.approve")).toEqual(["medical_superintendent"]);
    expect(holders("inpatient.body.release")).toEqual(["nursing_superintendent", "ward_nurse"]);
    expect(holders("inpatient.death.registrar")).toEqual(["medical_records"]);
    expect(holders("quality.review.read")).toEqual(["head_of_department", "medical_superintendent", "quality_team"]);
    expect(holders("quality.review.write")).toEqual(["head_of_department", "medical_superintendent", "quality_team"]);
    for (const code of ["inpatient.stay_end.read"]) {
      for (const role of ["doctor", "icu_doctor", "ward_nurse", "nursing_superintendent", "medical_superintendent", "medical_records", "quality_team", "billing_executive", "billing_head", "cashier"]) {
        expect(holders(code), role).toContain(role);
      }
    }
  });

  it("slice 24 permissions go to the roles the spec names (D1)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("inpatient.discharge.advise")).toEqual(["doctor", "head_of_department", "icu_doctor"]);
    expect(holders("inpatient.discharge.summary.write")).toEqual(["doctor", "head_of_department", "icu_doctor"]);
    expect(holders("inpatient.discharge.summary.sign")).toEqual(["doctor", "head_of_department"]); // the ICU doctor drafts, never signs
    expect(holders("inpatient.discharge.clearance.nursing")).toEqual(["ward_nurse"]);
    expect(holders("inpatient.discharge.clearance.pharmacy")).toEqual(["pharmacist"]);
    expect(holders("inpatient.discharge.read")).toEqual(["admission_desk", "billing_executive", "billing_head", "cashier", "doctor", "head_of_department", "icu_doctor", "medical_superintendent", "nursing_superintendent", "pharmacist", "ward_nurse"]);
    expect(holders("billing.ip_bill.read")).toEqual(["billing_executive", "billing_head", "cashier", "medical_superintendent"]);
    expect(holders("billing.ip_bill.make")).toEqual(["billing_executive", "billing_head"]);
    expect(holders("billing.discharge_credit.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.discharge_credit.approve")).toEqual(["billing_head", "medical_superintendent"]);
    expect(holders("billing.settlement.collect")).toEqual(["cashier"]);
    expect(holders("billing.dues.read")).toEqual(["billing_executive", "billing_head", "cashier"]); // slice 25
    expect(holders("inpatient.gate_pass.issue")).toEqual(["cashier"]);
    expect(holders("inpatient.departure.record")).toEqual(["ward_nurse"]);
  });

  it("slice 27 permissions go to the roles the spec names (E1)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
    expect(holders("billing.payer.read")).toEqual(["admission_desk", "billing_executive", "billing_head", "cashier"]);
    expect(holders("billing.payer.change.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.payer.change.approve")).toEqual(["billing_head"]);
    expect(holders("billing.package.read")).toEqual(["billing_executive", "billing_head", "cashier", "medical_superintendent"]);
    expect(holders("billing.package.change.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.package.change.approve")).toEqual(["billing_head"]);
    expect(holders("billing.package.attach.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.package.attach.approve")).toEqual(["billing_head"]);
    expect(holders("billing.insurance.read")).toEqual(["billing_executive", "billing_head", "cashier", "medical_superintendent"]);
    expect(holders("billing.insurance.write")).toEqual(["billing_executive"]);
    expect(holders("billing.insurance.rules")).toEqual(["billing_head"]);
    expect(holders("billing.claim.close.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.claim.close.approve")).toEqual(["billing_head", "medical_superintendent"]); // slice 28: the medical superintendent decides above the billing head's limit
    // Slice 28 (E1)
    expect(holders("billing.concession.read")).toEqual(["billing_executive", "billing_head", "cashier", "medical_superintendent"]);
    expect(holders("billing.concession.propose")).toEqual(["billing_executive"]);
    expect(holders("billing.concession.approve")).toEqual(["billing_head", "medical_superintendent"]);
    expect(holders("billing.approval_limit.read")).toEqual(["billing_executive", "billing_head", "medical_superintendent"]);
    expect(holders("billing.approval_limit.change.propose")).toEqual(["billing_head"]);
    expect(holders("billing.approval_limit.change.approve")).toEqual(["medical_superintendent"]);
    expect(holders("billing.not_billed.read")).toEqual(["billing_executive", "billing_head", "medical_superintendent"]);
    expect(holders("billing.discount.approve")).toEqual(["billing_head", "medical_superintendent"]);
  });

  it("a head of department who may order medicine can search the formulary and review allergies (F3)", () => {
    const head = byCode("head_of_department").permissions;
    for (const code of ["inpatient.medication.order", "pharmacy.formulary.read", "patients.allergy.read", "inpatient.admission.read"]) expect(head, code).toContain(code);
  });

  it("IT and HR roles hold no patient permission", () => {
    for (const code of ["it_admin", "hr_manager", "hr_executive"]) {
      expect(byCode(code).permissions.filter((p) => p.startsWith("patients.")), code).toEqual([]);
    }
  });

  it("adds the two billing roles with exactly the codes of the spec", () => {
    expect([...byCode("billing_executive").permissions].sort()).toEqual(BILLING_EXECUTIVE_CODES);
    expect([...byCode("billing_head").permissions].sort()).toEqual(BILLING_HEAD_CODES);
    expect(byCode("billing_executive").name).toBe("Billing executive");
    expect(byCode("billing_head").name).toBe("Billing head");
  });

  it("no role holds both propose and approve, and only the billing roles and the cashier hold a billing code", () => {
    for (const r of SEED_ROLES) {
      const proposes = r.permissions.some((p) => PROPOSE.includes(p));
      const approves = r.permissions.some((p) => APPROVE.includes(p));
      expect(proposes && approves, r.code).toBe(false);
    }
    const billing = SEED_ROLES.filter((r) => r.permissions.some((p) => p.startsWith("billing."))).map((r) => r.code);
    expect(billing.sort()).toEqual(["admission_desk", "billing_executive", "billing_head", "cashier", "medical_superintendent"]); // slice 24: the superintendent reads an admission's bill and approves a discharge credit; slice 27: the admission desk reads the payers
  });

  it("only the cashier takes payments, only billing sees charges, and front office sees no amount (slice 3)", () => {
    const holders = (code) => SEED_ROLES.filter((r) => r.permissions.includes(code)).map((r) => r.code).sort();
    expect(holders("billing.payment.collect")).toEqual(["cashier"]);
    expect(holders("billing.charge.read")).toEqual(["billing_executive", "billing_head"]);
    expect(holders("opd.visit.create")).toEqual(["front_office"]);
    expect(holders("opd.consult.queue")).toEqual(["doctor"]);
    expect(byCode("front_office").permissions.filter((p) => p.startsWith("billing."))).toEqual([]);
  });

  it("every seeded code is registered, and each role is listed once", () => {
    for (const r of SEED_ROLES) for (const p of r.permissions) expect(isPermission(p), `${r.code} ${p}`).toBe(true);
    expect(new Set(SEED_ROLES.map((r) => r.code)).size).toBe(SEED_ROLES.length);
    expect(() => assertSeedRoles(SEED_ROLES)).not.toThrow();
  });

  it("only it_admin and the president require two-step login (D7, slice 36)", () => {
    expect(SEED_ROLES.filter((r) => r.requiresTwoFactor === true).map((r) => r.code)).toEqual(["it_admin", "president"]); // slice 36: the president sees every department's position, so two-step login
  });

  it("doctor needs a MEDICAL registration, opd_nurse a NURSING one, and pharmacist a PHARMACY one (R1); no other role needs one", () => {
    expect(SEED_ROLES.filter((r) => (r.requiredProfession ?? null) !== null).map((r) => [r.code, r.requiredProfession])).toEqual([
      ["ward_nurse", "NURSING"],
      ["nursing_superintendent", "NURSING"],
      ["doctor", "MEDICAL"],
      ["icu_doctor", "MEDICAL"],
      ["opd_nurse", "NURSING"],
      ["pharmacist", "PHARMACY"],
      ["pathologist", "MEDICAL"],
      ["radiologist", "MEDICAL"],
      ["emergency_nurse", "NURSING"],
      ["emergency_doctor", "MEDICAL"],
      ["head_of_department", "MEDICAL"],
      ["anaesthetist", "MEDICAL"],
      ["ot_nurse", "NURSING"],
    ]);
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(SEED_ROLES)).toBe(true);
    for (const r of SEED_ROLES) {
      expect(Object.isFrozen(r), r.code).toBe(true);
      expect(Object.isFrozen(r.permissions), r.code).toBe(true);
    }
  });
});

describe("assertSeedRoles", () => {
  const role = (over = {}) => ({ code: "front_office", name: "x", permissions: [PATIENT_READ], ...over });

  it.each([
    ["an unregistered permission (a typo would grant nothing)", [role({ permissions: ["patients.patient.raed"] })], /unregistered permissions: patients\.patient\.raed/],
    ["a permission listed twice", [role({ permissions: [PATIENT_READ, PATIENT_READ] })], /twice/],
    ["a role listed twice", [role(), role()], /listed twice/],
    ["a malformed role code", [role({ code: "Front Office" })], /lower-case/],
    ["a missing role code", [role({ code: undefined })], /lower-case/],
    ["permissions that are not a list", [role({ permissions: PATIENT_READ })], /needs a list/],
    ["requiresTwoFactor that is not true or false", [role({ requiresTwoFactor: "yes" })], /requiresTwoFactor is true or false/],
    ["requiresTwoFactor null", [role({ requiresTwoFactor: null })], /requiresTwoFactor is true or false/],
    ["a profession that does not exist", [role({ requiredProfession: "DENTAL" })], /requiredProfession is one of MEDICAL, NURSING, PHARMACY, or null/],
    ["a profession in lower case", [role({ requiredProfession: "medical" })], /requiredProfession is one of/],
  ])("refuses %s", (_label, roles, message) => {
    expect(() => assertSeedRoles(roles)).toThrow(message);
  });
});

describe("the laboratory roles (slice 11)", () => {
  const codes = (role) => [...SEED_ROLES.find((r) => r.code === role).permissions].sort();
  it("give each role only what its work needs, and the releasing and amending only to the pathologist", () => {
    expect(codes("phlebotomist")).toEqual(["lab.master.read", "lab.sample.collect"]);
    expect(codes("lab_technician")).toEqual(["lab.critical.record", "lab.master.propose", "lab.master.read", "lab.report.read", "lab.result.enter", "lab.result.verify", "lab.sample.collect", "lab.sample.receive", "lab.worklist.read"]);
    expect(codes("pathologist")).toEqual(["lab.critical.oversee", "lab.critical.record", "lab.master.approve", "lab.master.propose", "lab.master.read", "lab.report.amend", "lab.report.read", "lab.report.release", "lab.worklist.read"]);
    expect(codes("medical_superintendent")).toEqual(["alerts.read_all", "alerts.settings.manage", "billing.approval_limit.change.approve", "billing.approval_limit.read", "billing.claim.close.approve", "billing.concession.approve", "billing.concession.read", "billing.discharge_credit.approve", "billing.discount.approve", "billing.discount.read", "billing.insurance.read", "billing.ip_bill.read", "billing.not_billed.read", "billing.package.read", "ed.case.read", "ed.mlc.read", "facilities.asset.read", "facilities.cleaning.read", "facilities.licence.read", "facilities.request.read", "facilities.waste.read", "hr.attendance.read", "hr.exit.read", "hr.renewal.acknowledge", "hr.renewal.read", "hr.roster.read", "hr.training.read", "inpatient.abscond.acknowledge", "inpatient.admission.read", "inpatient.bed.read", "inpatient.bed_setup.approve", "inpatient.census.read", "inpatient.chart.read", "inpatient.death.void.approve", "inpatient.device_days.read", "inpatient.discharge.read", "inpatient.handover.oversee", "inpatient.icu.board.read", "inpatient.operations.read", "inpatient.rounds.oversee", "inpatient.stay_end.read", "lab.critical.oversee", "lab.master.read", "lab.report.read", "mis.digest.read", "mis.kpi.read", "mis.kpi.sign", "mis.monthly.manage", "mis.monthly.read", "mis.numbers.read", "mis.redflag.manage", "mis.redflag.read", "mis.scorecard.all", "opd.appointment.read", "opd.schedule.read", "ot.schedule.read", "patients.merge.read", "pharmacy.adjustment.approve", "pharmacy.approval_limit.change.approve", "pharmacy.approval_limit.read", "pharmacy.formulary_review.read", "pharmacy.master.approve", "pharmacy.master.read", "pharmacy.non_formulary.approve", "pharmacy.purchase.approve", "pharmacy.purchase.read", "pharmacy.rate_contract.approve", "pharmacy.rate_contract.read", "platform.jobs.read", "quality.complaint.read", "quality.feedback.read", "quality.incident.read", "quality.review.read", "quality.review.write", "radiology.master.read", "radiology.report.read", "records.chart.read", "records.chart.reopen.approve", "records.release.approve", "records.release.read", "records.retention.approve", "records.retention.read"]);
    for (const role of ["phlebotomist", "lab_technician", "pathologist", "medical_superintendent"]) expect(codes(role).filter((c) => (c.startsWith("patients.") && c !== "patients.merge.read") || (c.startsWith("billing.") && !["billing.ip_bill.read", "billing.discharge_credit.approve", "billing.insurance.read", "billing.package.read", "billing.approval_limit.change.approve", "billing.approval_limit.read", "billing.claim.close.approve", "billing.concession.approve", "billing.concession.read", "billing.discount.approve", "billing.discount.read", "billing.not_billed.read"].includes(c)))).toEqual([]);
    expect(SEED_ROLES.filter((r) => codes(r.code).includes("lab.report.release") || codes(r.code).includes("lab.report.amend")).map((r) => r.code)).toEqual(["pathologist"]);
  });
  it("seeds the LABORATORY department", () => {
    expect(SEED_DEPARTMENTS.map((d) => d.code)).toContain("LABORATORY");
  });
});

describe("the radiology roles (slice 12)", () => {
  const codes = (role) => [...SEED_ROLES.find((r) => r.code === role).permissions].sort();
  it("give the desk the booking and machines, the radiographer the performing, the radiologist the reporting and nothing to book", () => {
    expect(codes("radiology_desk")).toEqual(["facilities.asset.read", "radiology.booking.manage", "radiology.calendar.read", "radiology.machine.manage", "radiology.master.propose", "radiology.master.read"]);
    expect(codes("radiographer")).toEqual(["radiology.calendar.read", "radiology.master.propose", "radiology.master.read", "radiology.report.read", "radiology.study.perform"]);
    expect(codes("radiologist")).toEqual(["radiology.calendar.read", "radiology.critical.record", "radiology.master.approve", "radiology.master.propose", "radiology.master.read", "radiology.report.read", "radiology.report.write"]);
    expect(SEED_ROLES.filter((r) => codes(r.code).includes("radiology.report.write")).map((r) => r.code)).toEqual(["radiologist"]);
    for (const role of ["radiology_desk", "radiographer", "radiologist"]) expect(codes(role).filter((c) => c.startsWith("patients.") || c.startsWith("billing."))).toEqual([]);
  });
  it("lets the doctor and the superintendent read reports, the nurse see statuses only, and only the superintendent and the radiologist reach critical findings", () => {
    expect(codes("doctor")).toContain("radiology.report.read");
    expect(codes("medical_superintendent")).toEqual(expect.arrayContaining(["lab.critical.oversee", "radiology.report.read"]));
    expect(codes("opd_nurse").filter((c) => c.startsWith("radiology."))).toEqual(["radiology.status.read"]);
    expect(SEED_ROLES.filter((r) => codes(r.code).includes("radiology.critical.record")).map((r) => r.code)).toEqual(["radiologist"]);
  });
  it("seeds the RADIOLOGY department", () => {
    expect(SEED_DEPARTMENTS.map((d) => d.code)).toContain("RADIOLOGY");
  });
});

describe("SEED_DESIGNATIONS and SEED_DESIGNATION_ROLES", () => {
  it("map each designation to the role of the spec (section 2), one pair each", () => {
    expect(SEED_DESIGNATION_ROLES.map((p) => `${p.designation} ${p.role}`)).toEqual([
      "IT_ADMIN it_admin",
      "HR_MGR hr_manager",
      "HR_EXEC hr_executive",
      "FRONT_OFFICE_EXEC front_office",
      "CASHIER cashier",
      "MEDICAL_OFFICER doctor",
      "STAFF_NURSE opd_nurse",
      "PHARMACIST pharmacist",
      "BILLING_EXEC billing_executive",
      "BILLING_HEAD billing_head",
      "ADMISSION_EXEC admission_desk",
      "PHLEBOTOMIST phlebotomist",
      "LAB_TECHNICIAN lab_technician",
      "PATHOLOGIST pathologist",
      "MEDICAL_SUPERINTENDENT medical_superintendent",
      "RADIOLOGY_DESK_EXEC radiology_desk",
      "RADIOGRAPHER radiographer",
      "RADIOLOGIST radiologist",
      "FRONT_OFFICE_EXEC emergency_desk",
      "STAFF_NURSE emergency_nurse",
      "MEDICAL_OFFICER emergency_doctor",
      "MEDICAL_RECORDS_OFFICER medical_records",
      "WARD_NURSE ward_nurse",
      "STAFF_NURSE ward_nurse",
      "HOUSEKEEPING_STAFF housekeeping",
      "HOUSEKEEPING_SUPERVISOR housekeeping",
      "HOUSEKEEPING_SUPERVISOR housekeeping_supervisor",
      "ADMIN_HEAD admin_head",
      "PRESIDENT president",
      "OPD_COORDINATOR opd_coordinator",
      "NURSING_SUPERINTENDENT nursing_superintendent",
      "DIETICIAN dietician",
      "KITCHEN_SUPERVISOR kitchen",
      "ANAESTHETIST anaesthetist",
      "OT_NURSE ot_nurse",
      "INTENSIVIST icu_doctor",
      "STORE_KEEPER store_keeper",
      "PURCHASE_OFFICER purchase_officer",
      "MATERIALS_MANAGER materials_manager",
      "MAINTENANCE_TECHNICIAN maintenance_technician",
      "FACILITIES_MANAGER facilities_manager",
      "BIOMEDICAL_ENGINEER biomedical_engineer",
    ]);
    expect(() => assertDesignationRoles(SEED_DESIGNATION_ROLES)).not.toThrow();
  });

  it("every shipped designation suggests a role, and every shipped role is suggested by one", () => {
    expect(new Set(SEED_DESIGNATION_ROLES.map((p) => p.designation))).toEqual(new Set(SEED_DESIGNATIONS.map((d) => d.code)));
    // The head of department is granted by IT for the emergency unit, the quality team and the unit stores role (granted per unit) by IT: no designation suggests them.
    const unsuggested = new Set(["head_of_department", "quality_team", "unit_stores", "waste_incharge"]);
    expect(new Set(SEED_DESIGNATION_ROLES.map((p) => p.role))).toEqual(new Set(SEED_ROLES.map((r) => r.code).filter((c) => !unsuggested.has(c))));
    expect(new Set(SEED_DESIGNATIONS.map((d) => d.code)).size).toBe(SEED_DESIGNATIONS.length);
  });

  it("keep the names of the designations that existed before", () => {
    const name = (code) => SEED_DESIGNATIONS.find((d) => d.code === code).name;
    expect([name("IT_ADMIN"), name("HR_MGR"), name("HR_EXEC"), name("FRONT_OFFICE_EXEC"), name("BILLING_HEAD")]).toEqual([
      "IT Administrator", "HR Manager", "HR Executive", "Front Office Executive", "Billing Head",
    ]);
  });

  it("cannot be changed at run time", () => {
    for (const list of [SEED_DESIGNATIONS, SEED_DESIGNATION_ROLES]) {
      expect(Object.isFrozen(list)).toBe(true);
      for (const x of list) expect(Object.isFrozen(x)).toBe(true);
    }
  });

  it.each([
    ["an unknown designation", [{ designation: "IT_ADMN", role: "it_admin" }], /unknown designation IT_ADMN/],
    ["an unknown role", [{ designation: "IT_ADMIN", role: "it_admn" }], /unknown role it_admn/],
    ["a pair listed twice", [{ designation: "IT_ADMIN", role: "it_admin" }, { designation: "IT_ADMIN", role: "it_admin" }], /listed twice/],
    ["a missing pair", [null], /unknown designation/],
    ["a map that is not a list", { IT_ADMIN: "it_admin" }, /list of pairs/],
  ])("assertDesignationRoles refuses %s", (_label, pairs, message) => {
    expect(() => assertDesignationRoles(pairs)).toThrow(message);
  });
});

describe("seedPlatform", () => {
  it("stored every seeded role as a system role with exactly its permissions", async () => {
    const db = await seededRoles();
    for (const r of SEED_ROLES) {
      expect(db[r.code], r.code).toMatchObject({ name: r.name, isSystem: true, permissions: [...r.permissions].sort() });
    }
  });

  it("front_office, cashier, doctor and opd_nurse hold exactly their codes in the database", async () => {
    const db = await seededRoles();
    expect(db.front_office.permissions).toEqual(FRONT_OFFICE_CODES);
    expect(db.cashier.permissions).toEqual(CASHIER_CODES);
    expect(db.doctor.permissions).toEqual(DOCTOR_CODES);
    expect(db.opd_nurse.permissions).toEqual(OPD_NURSE_CODES);
  });

  it("billing_executive and billing_head hold exactly their codes in the database", async () => {
    const db = await seededRoles();
    expect(db.billing_executive.permissions).toEqual(BILLING_EXECUTIVE_CODES);
    expect(db.billing_head.permissions).toEqual(BILLING_HEAD_CODES);
  });

  it("a cashier seeded before billing gains billing.tariff.read on a re-run, and keeps patients.patient.read", async () => {
    const { id } = (await seededRoles()).cashier;
    // The database as slice 1 left it: the cashier without the billing code
    // (as the owner: the app role never deletes).
    await owner.query("DELETE FROM role_permission WHERE role_id = $1 AND permission = $2", [id, TARIFF_READ]);
    expect((await seededRoles()).cashier.permissions).toEqual(CASHIER_CODES.filter((c) => c !== TARIFF_READ));
    await seedPlatform(prisma);
    expect((await seededRoles()).cashier.permissions).toEqual(CASHIER_CODES);
  });

  it("roles seeded before slice 3 gain their OPD and payment codes on a re-run", async () => {
    const roles = await seededRoles();
    await owner.query("DELETE FROM role_permission WHERE permission LIKE 'opd.%' OR permission IN ('billing.payment.collect', 'billing.charge.read')");
    expect((await seededRoles()).front_office.permissions).toEqual([...PATIENT_CODES, "ed.patient.identify", "patients.merge.propose", "patients.merge.read", "quality.complaint.record", "quality.feedback.slip"].sort()); // the emergency and merge codes are not opd.* ones
    await seedPlatform(prisma);
    const after = await seededRoles();
    for (const code of ["front_office", "cashier", "doctor", "billing_executive", "billing_head"]) {
      expect(after[code].permissions, code).toEqual(roles[code].permissions);
    }
    expect(after.front_office.permissions).toEqual(FRONT_OFFICE_CODES);
    expect(after.doctor.permissions).toEqual(DOCTOR_CODES);
  });

  it("run twice gives the same roles, ids and permissions", async () => {
    const before = await seededRoles();
    await seedPlatform(prisma);
    await seedPlatform(prisma);
    expect(await seededRoles()).toEqual(before);
  });

  it("it_admin requires two-step login in the database; no other seeded role does", async () => {
    const db = await seededRoles();
    for (const r of SEED_ROLES) expect(db[r.code].requiresTwoFactor, r.code).toBe(r.code === "it_admin" || r.code === "president");
  });

  it("a re-run turns two-step login back on for it_admin, and never turns it off for a role an admin tightened", async () => {
    const db = await seededRoles();
    await asOwner("UPDATE role SET requires_two_factor = false WHERE id = $1", [db.it_admin.id]);
    await asOwner("UPDATE role SET requires_two_factor = true WHERE id = $1", [db.cashier.id]);
    try {
      await seedPlatform(prisma);
      const after = await seededRoles();
      expect(after.it_admin.requiresTwoFactor).toBe(true);
      expect(after.cashier.requiresTwoFactor).toBe(true);
    } finally {
      await asOwner("UPDATE role SET requires_two_factor = false WHERE id = $1", [db.cashier.id]);
      await asOwner("UPDATE role SET requires_two_factor = true WHERE id = $1", [db.it_admin.id]);
    }
  });

  it("privileged roles require approval in the database; a re-run keeps it on and never turns it off", async () => {
    const db = await seededRoles();
    const privileged = new Set(["it_admin", "hr_manager", "hr_executive", "billing_head"]);
    for (const r of SEED_ROLES) expect(db[r.code].grantNeedsApproval, r.code).toBe(privileged.has(r.code));
    await asOwner("UPDATE role SET grant_needs_approval = false WHERE id = $1", [db.it_admin.id]);
    await asOwner("UPDATE role SET grant_needs_approval = true WHERE id = $1", [db.cashier.id]);
    try {
      await seedPlatform(prisma);
      const after = await seededRoles();
      expect(after.it_admin.grantNeedsApproval).toBe(true);
      expect(after.cashier.grantNeedsApproval).toBe(true);
    } finally {
      await asOwner("UPDATE role SET grant_needs_approval = false WHERE id = $1", [db.cashier.id]);
      await asOwner("UPDATE role SET grant_needs_approval = true WHERE id = $1", [db.it_admin.id]);
    }
  });

  it("doctor and pharmacist need their professions in the database; a re-run sets one where none is set, and never changes one", async () => {
    const db = await seededRoles();
    for (const r of SEED_ROLES) expect(db[r.code].requiredProfession, r.code).toBe(r.requiredProfession ?? null);
    // A database from before the column (none set), and one where the owner chose another profession.
    await asOwner("UPDATE role SET required_profession = NULL WHERE id = $1", [db.doctor.id]);
    await asOwner("UPDATE role SET required_profession = 'NURSING' WHERE id = $1", [db.pharmacist.id]);
    try {
      await seedPlatform(prisma);
      const after = await seededRoles();
      expect(after.doctor.requiredProfession).toBe("MEDICAL");
      expect(after.pharmacist.requiredProfession).toBe("NURSING");
    } finally {
      await asOwner("UPDATE role SET required_profession = 'MEDICAL' WHERE id = $1", [db.doctor.id]);
      await asOwner("UPDATE role SET required_profession = 'PHARMACY' WHERE id = $1", [db.pharmacist.id]);
    }
  });

  it("stored the designation-role map, every designation, and adds a missing pair on a re-run", async () => {
    const want = SEED_DESIGNATION_ROLES.map((p) => `${p.designation} ${p.role}`).sort();
    expect(await seededMap()).toEqual(expect.arrayContaining(want));
    const designations = await prisma.designation.findMany({ where: { code: { in: SEED_DESIGNATIONS.map((d) => d.code) } }, select: { code: true, name: true } });
    expect(designations.sort((a, b) => a.code.localeCompare(b.code))).toEqual([...SEED_DESIGNATIONS].sort((a, b) => a.code.localeCompare(b.code)));
    // A database seeded before the map: one pair gone (as the owner; the app never deletes).
    await owner.query(
      "DELETE FROM designation_role WHERE designation_id = (SELECT id FROM designation WHERE code = 'CASHIER') AND role_id = (SELECT id FROM role WHERE code = 'cashier')",
    );
    expect(await seededMap()).not.toContain("CASHIER cashier");
    await seedPlatform(prisma);
    expect(await seededMap()).toEqual(expect.arrayContaining(want));
    const before = await seededMap();
    await seedPlatform(prisma);
    expect(await seededMap()).toEqual(before);
  });

  it("refuses a bad designation-role map before writing anything", async () => {
    const code = "map_typo_role";
    await expect(
      seedPlatform(prisma, { roles: [{ code, name: "Typo", permissions: [] }], designationRoles: [{ designation: "NOPE", role: "it_admin" }] }),
    ).rejects.toThrow(/unknown designation NOPE/);
    expect(await prisma.role.count({ where: { code } })).toBe(0);
  });

  it("refuses a role with an unregistered permission before writing anything", async () => {
    const code = "typo_seed_role";
    await expect(seedPlatform(prisma, { roles: [{ code, name: "Typo", permissions: ["patients.patient.raed"] }] })).rejects.toThrow(
      /unregistered permissions/,
    );
    expect(await prisma.role.count({ where: { code } })).toBe(0);
  });

  it("only the patient-facing roles (the five of OPD, the OPD coordinator, the three emergency ones, the head of department, who reads allergies to order medicines, and the dietician, who reads them for the kitchen's food allergies) hold a patient permission", async () => {
    const rows = await prisma.rolePermission.findMany({
      where: { permission: { startsWith: "patients." }, role: { code: { in: SEED_ROLES.map((r) => r.code) } } },
      select: { role: { select: { code: true } } },
    });
    expect([...new Set(rows.map((r) => r.role.code))].sort()).toEqual(["anaesthetist", "cashier", "dietician", "doctor", "emergency_desk", "emergency_doctor", "emergency_nurse", "front_office", "head_of_department", "icu_doctor", "medical_records", "medical_superintendent", "opd_coordinator", "opd_nurse", "ot_nurse", "pharmacist"]);
  });

  it("seeds A09.9 as the leaf and deactivates the old A09 category an earlier seed left behind (finding 10)", async () => {
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.icd10Code.upsert({ where: { code: "A09" }, create: { code: "A09", title: "Other gastroenteritis and colitis of infectious and unspecified origin", active: true }, update: { active: true } }),
    );
    await seedPlatform(prisma);
    const rows = await prisma.icd10Code.findMany({ where: { code: { in: ["A09", "A09.9"] } }, select: { code: true, active: true, title: true }, orderBy: { code: "asc" } });
    expect(rows).toEqual([
      { code: "A09", active: false, title: "Other gastroenteritis and colitis of infectious and unspecified origin" },
      { code: "A09.9", active: true, title: "Gastroenteritis and colitis of unspecified origin" },
    ]);
  });

  it("seeds the early-warning scale version 1 (PROVISIONAL, the shared default) once, and a re-run never changes it (slice 19, W5)", async () => {
    await seedPlatform(prisma);
    const v = await prisma.ewsScaleVersion.findUniqueOrThrow({ where: { version: 1 }, include: { bands: { select: { parameter: true, low: true, high: true, points: true } } } });
    expect(v).toMatchObject({ status: "PROVISIONAL", mediumFrom: 5, highFrom: 7, singlePoints: 3, intervalZero: 720, intervalLow: 360, intervalLowMed: 60, intervalMedium: 60, intervalHigh: 30 });
    const sortKey = (b) => `${b.parameter}|${b.low ?? ""}|${b.high ?? ""}|${b.points}`;
    expect(v.bands.map(sortKey).sort()).toEqual(DEFAULT_EWS_SCALE.bands.map(sortKey).sort());
    // Whatever the owner did to the stored version 1 (a clinician's approval, say) a re-run leaves alone.
    const owner = await ownerClient();
    try {
      await owner.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      await owner.query("UPDATE ews_scale_version SET status = 'APPROVED' WHERE version = 1");
      await seedPlatform(prisma);
      expect((await prisma.ewsScaleVersion.findUniqueOrThrow({ where: { version: 1 }, select: { status: true } })).status).toBe("APPROVED");
      expect(await prisma.ewsScaleBand.count({ where: { scale: { version: 1 } } })).toBe(DEFAULT_EWS_SCALE.bands.length);
      await owner.query("UPDATE ews_scale_version SET status = 'PROVISIONAL' WHERE version = 1");
    } finally {
      await owner.end();
    }
  });
});

describe("slice 31 permissions go to the roles the spec names (E1)", () => {
  const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
  it("training, renewals and exit", () => {
    expect(holders("hr.training.read")).toEqual(["head_of_department", "hr_executive", "hr_manager", "medical_superintendent", "nursing_superintendent"]);
    expect(holders("hr.training.manage")).toEqual(["hr_executive", "hr_manager", "nursing_superintendent"]);
    expect(holders("hr.renewal.read")).toEqual(["hr_executive", "hr_manager", "medical_superintendent", "nursing_superintendent"]);
    expect(holders("hr.renewal.acknowledge")).toEqual(["medical_superintendent"]);
    expect(holders("hr.exit.manage")).toEqual(["hr_executive", "hr_manager"]);
    expect(holders("hr.exit.read")).toEqual(["hr_executive", "hr_manager", "it_admin", "medical_superintendent"]);
    expect(holders("hr.exit.clear")).toEqual(["billing_head", "head_of_department", "hr_executive", "hr_manager", "it_admin", "materials_manager", "nursing_superintendent", "store_keeper"]);
  });
  it("the IT administrator gains no staff-record permission that pairs with the login permissions (D1)", () => {
    const it = SEED_ROLES.find((r) => r.code === "it_admin").permissions;
    expect(it).not.toContain("hr.staff.manage");
    expect(it).not.toContain("hr.exit.manage");
  });
});

describe("the starting training courses and mandatory list (slice 31, TE1 and TE2)", () => {
  const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
  const requirementsOf = async (code) =>
    (await rows("SELECT d.code AS designation, r.active, r.starting_value FROM hr_training_requirement r JOIN hr_training_course c ON c.id = r.course_id LEFT JOIN designation d ON d.id = r.designation_id WHERE c.code = $1 ORDER BY d.code NULLS FIRST", [code]));

  it("seeds the eight courses with their validity, marked as starting values, and is idempotent", async () => {
    await seedPlatform(prisma);
    const first = await rows("SELECT code, name, validity_months, starting_value FROM hr_training_course WHERE code = ANY($1::text[]) ORDER BY code", [SEED_TRAINING_COURSES.map((c) => c.code)]);
    expect(first.map((c) => [c.code, c.validity_months, c.starting_value])).toEqual(
      [["ACLS", 24], ["BLS", 24], ["BMW", 12], ["FIRE", 12], ["IPC", 12], ["POSH", 36], ["PSAFETY", 24], ["RADSAFE", 24]].map(([c, m]) => [c, m, true]),
    );
    const before = await rows("SELECT count(*)::int AS n FROM hr_training_requirement");
    await seedPlatform(prisma);
    expect(await rows("SELECT count(*)::int AS n FROM hr_training_requirement")).toEqual(before);
  });

  it("keys the list on designations: FIRE, IPC and BMW for everyone, BLS for nursing and medical designations, ACLS for the intensivist and anaesthetist, RADSAFE for the radiographer", async () => {
    await seedPlatform(prisma);
    for (const code of ["FIRE", "IPC", "BMW"]) expect((await requirementsOf(code)).map((r) => r.designation)).toEqual([null]);
    const bls = (await requirementsOf("BLS")).map((r) => r.designation);
    expect(bls).toEqual(expect.arrayContaining(["STAFF_NURSE", "WARD_NURSE", "NURSING_SUPERINTENDENT", "MEDICAL_OFFICER", "OT_NURSE"]));
    expect(bls).not.toContain("HR_MGR");
    expect((await requirementsOf("ACLS")).map((r) => r.designation)).toEqual(["ANAESTHETIST", "INTENSIVIST"]);
    expect((await requirementsOf("RADSAFE")).map((r) => r.designation)).toEqual(["RADIOGRAPHER"]);
    expect((await requirementsOf("PSAFETY")).map((r) => r.designation)).toEqual(expect.arrayContaining(["STAFF_NURSE", "MEDICAL_OFFICER", "PHARMACIST"]));
    expect((await requirementsOf("POSH")).length).toBe(0); // POSH is a course, not yet mandatory for anyone
    expect((await requirementsOf("FIRE")).every((r) => r.starting_value && r.active)).toBe(true);
  });

  it("never undoes what HR changed: an edited course keeps its name and validity, a removed pair stays removed", async () => {
    await seedPlatform(prisma);
    await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      await tx.$executeRaw`UPDATE hr_training_course SET name = ${"Fire safety (revised)"}, validity_months = 6 WHERE code = 'FIRE'`;
      await tx.$executeRaw`UPDATE hr_training_requirement SET active = false WHERE course_id = (SELECT id FROM hr_training_course WHERE code = 'IPC') AND designation_id IS NULL`;
    });
    try {
      await seedPlatform(prisma);
      expect(await rows("SELECT name, validity_months FROM hr_training_course WHERE code = 'FIRE'")).toEqual([{ name: "Fire safety (revised)", validity_months: 6 }]);
      expect((await requirementsOf("IPC")).map((r) => r.active)).toEqual([false]);
    } finally {
      await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
        await tx.$executeRaw`UPDATE hr_training_course SET name = ${"Fire safety"}, validity_months = 12 WHERE code = 'FIRE'`;
        await tx.$executeRaw`UPDATE hr_training_requirement SET active = true WHERE course_id = (SELECT id FROM hr_training_course WHERE code = 'IPC') AND designation_id IS NULL`;
      });
    }
  });
});

describe("facilities roles, departments and limits (slice 32, E1)", () => {
  const rows = async (sql, params = []) => (await owner.query(sql, params)).rows;
  const holders = (code) => SEED_ROLES.filter((r) => r.permissions?.includes(code)).map((r) => r.code).sort();
  it("give each facilities permission to the roles the spec names, and the facilities roles need no registration, second step or approval", () => {
    expect(holders("facilities.request.read")).toEqual(["biomedical_engineer", "facilities_manager", "medical_superintendent", "quality_team"]);
    expect(holders("facilities.request.manage")).toEqual(["biomedical_engineer", "facilities_manager"]);
    expect(holders("facilities.request.work")).toEqual(["biomedical_engineer", "maintenance_technician"]);
    expect(holders("facilities.request.sign_off")).toEqual(["emergency_nurse", "head_of_department", "nursing_superintendent", "opd_nurse", "ot_nurse", "ward_nurse"]);
    expect(holders("facilities.asset.read")).toEqual(["biomedical_engineer", "facilities_manager", "medical_superintendent", "radiology_desk"]);
    expect(holders("facilities.asset.manage")).toEqual(["biomedical_engineer", "facilities_manager"]);
    expect(holders("facilities.maintenance.record")).toEqual(["biomedical_engineer", "facilities_manager"]);
    expect(holders("facilities.limits.manage")).toEqual(["facilities_manager"]);
  });
  it("gives the slice 33 permissions (cleaning, waste, licences and duties) to the roles the spec names (E1)", () => {
    expect(holders("facilities.cleaning.read")).toEqual(["admin_head", "housekeeping_supervisor", "medical_superintendent", "nursing_superintendent", "quality_team"]);
    expect(holders("facilities.cleaning.manage")).toEqual(["housekeeping_supervisor"]);
    expect(holders("facilities.cleaning.work")).toEqual(["housekeeping", "housekeeping_supervisor"]);
    expect(holders("facilities.cleaning.request")).toEqual(["emergency_nurse", "ot_nurse", "ward_nurse"]);
    expect(holders("facilities.waste.record")).toEqual(["emergency_nurse", "housekeeping", "housekeeping_supervisor", "ot_nurse", "ward_nurse", "waste_incharge"]);
    expect(holders("facilities.waste.read")).toEqual(["admin_head", "medical_superintendent", "nursing_superintendent", "quality_team", "waste_incharge"]);
    expect(holders("facilities.waste.handover")).toEqual(["waste_incharge"]);
    expect(holders("facilities.licence.read")).toEqual(["admin_head", "biomedical_engineer", "facilities_manager", "medical_superintendent", "quality_team"]);
    expect(holders("facilities.licence.manage")).toEqual(["admin_head"]);
    expect(holders("facilities.compliance.work")).toEqual(["admin_head", "biomedical_engineer", "facilities_manager"]);
    // Slice 34: incidents are confidential by default (no head of department, no nursing superintendent); the alerts settings belong to the medical superintendent alone.
    expect(holders("quality.incident.read")).toEqual(["medical_superintendent", "quality_team"]);
    expect(holders("quality.incident.manage")).toEqual(["quality_team"]);
    expect(holders("alerts.read_all")).toEqual(["medical_superintendent", "quality_team"]);
    expect(holders("alerts.settings.manage")).toEqual(["medical_superintendent"]);
    // Slice 35: feedback and complaints.
    expect(holders("quality.feedback.slip")).toEqual(["admission_desk", "front_office", "opd_nurse", "ward_nurse"]);
    expect(holders("quality.complaint.record")).toEqual(["admission_desk", "emergency_desk", "front_office", "nursing_superintendent", "opd_coordinator", "opd_nurse", "quality_team", "ward_nurse"]);
    expect(holders("quality.complaint.read")).toEqual(["medical_superintendent", "quality_team"]);
    expect(holders("quality.complaint.manage")).toEqual(["quality_team"]);
    expect(holders("quality.complaint.handle")).toEqual(["head_of_department"]);
    expect(holders("quality.feedback.read")).toEqual(["medical_superintendent", "quality_team"]);
    for (const code of ["housekeeping_supervisor", "waste_incharge", "admin_head"]) {
      const r = SEED_ROLES.find((x) => x.code === code);
      expect(r, code).toMatchObject({ name: expect.any(String) });
      expect(r.requiredProfession ?? null).toBeNull();
      expect(r.requiresTwoFactor ?? false).toBe(false);
      expect(r.grantNeedsApproval ?? false).toBe(false);
    }
    expect(SEED_DESIGNATIONS.map((d) => d.code)).toContain("ADMIN_HEAD");
    expect(SEED_DESIGNATION_ROLES.filter((p) => p.designation === "HOUSEKEEPING_SUPERVISOR").map((p) => p.role).sort()).toEqual(["housekeeping", "housekeeping_supervisor"]);
    expect(SEED_DESIGNATION_ROLES.some((p) => p.role === "waste_incharge")).toBe(false);
    for (const code of ["facilities_manager", "maintenance_technician", "biomedical_engineer"]) {
      const r = SEED_ROLES.find((x) => x.code === code);
      expect(r, code).toMatchObject({ name: expect.any(String) });
      expect(r.requiredProfession ?? null).toBeNull();
      expect(r.requiresTwoFactor ?? false).toBe(false);
      expect(r.grantNeedsApproval ?? false).toBe(false);
    }
  });
  it("has the two departments, their office units, the three designations with their roles, and the four starting limits", async () => {
    expect(SEED_DEPARTMENTS.map((d) => d.code)).toEqual(expect.arrayContaining(["MAINTENANCE", "BIOMEDICAL"]));
    expect(SEED_DESIGNATIONS.map((d) => d.code)).toEqual(expect.arrayContaining(["MAINTENANCE_TECHNICIAN", "FACILITIES_MANAGER", "BIOMEDICAL_ENGINEER"]));
    await seedPlatform(prisma);
    await seedPlatform(prisma); // a re-run adds nothing and changes nothing
    expect(await rows("SELECT u.code, u.kind::text AS kind, d.code AS dept FROM unit u JOIN department d ON d.id = u.department_id WHERE u.code IN ('MAINT-OFFICE', 'BME-WORKSHOP') ORDER BY 1")).toEqual([
      { code: "BME-WORKSHOP", kind: "OFFICE", dept: "BIOMEDICAL" },
      { code: "MAINT-OFFICE", kind: "OFFICE", dept: "MAINTENANCE" },
    ]);
    expect(await rows("SELECT priority::text AS p, count(*)::int AS n FROM fac_priority_limit GROUP BY 1 ORDER BY 1")).toEqual([
      { p: "CRITICAL", n: 1 },
      { p: "HIGH", n: 1 },
      { p: "LOW", n: 1 },
      { p: "NORMAL", n: 1 },
    ]);
  });
  it("never undoes a limit the facilities manager has changed: a re-run leaves it", async () => {
    await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      await tx.$executeRaw`INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES ('LOW'::fac_priority, 1000, 9000, 'Changed by the test run')`;
      await tx.$executeRaw`UPDATE fac_priority_limit SET assign_within_minutes = 1000, done_within_minutes = 9000, version = version + 1 WHERE priority = 'LOW'::fac_priority`;
    });
    await seedPlatform(prisma);
    expect(await rows("SELECT assign_within_minutes AS a, done_within_minutes AS d FROM fac_priority_limit WHERE priority = 'LOW'")).toEqual([{ a: 1000, d: 9000 }]);
    await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      await tx.$executeRaw`INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES ('LOW'::fac_priority, 1440, 10080, 'Back to the starting value')`;
      await tx.$executeRaw`UPDATE fac_priority_limit SET assign_within_minutes = 1440, done_within_minutes = 10080, version = version + 1 WHERE priority = 'LOW'::fac_priority`;
    });
  });
});
