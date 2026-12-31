import { describe, expect, it } from "vitest";
import { isPermission, PERMISSION_CODES, PERMISSIONS, UNIT_KIND_RESTRICTED_PERMISSIONS, unitKindAllows } from "./permissions.js";

describe("permission registry", () => {
  it("every code is module.resource.action in lower case", () => {
    // pharmacy.dispense (slice 8 spec), billing.day_close (slice 10 spec) and alerts.read_all (slice 34 spec) have no separate resource and action.
    // inpatient.icu.chart.record and inpatient.icu.board.read (slice 23) have a sub-area: four parts.
    const fourParts = ["inpatient.icu.chart.record", "inpatient.icu.board.read", "inpatient.discharge.summary.write", "inpatient.discharge.summary.sign", "inpatient.discharge.clearance.nursing", "inpatient.discharge.clearance.pharmacy", "inpatient.death.void.propose", "inpatient.death.void.approve", "records.chart.reopen.propose", "records.chart.reopen.approve", "billing.payer.change.propose", "billing.payer.change.approve", "billing.package.change.propose", "billing.package.change.approve", "billing.package.attach.propose", "billing.package.attach.approve", "billing.claim.close.propose", "billing.claim.close.approve", "billing.approval_limit.change.propose", "billing.approval_limit.change.approve", "pharmacy.approval_limit.change.propose", "pharmacy.approval_limit.change.approve"];
    // slice 24: the discharge summary and clearance codes have a sub-area (four parts).
    for (const code of PERMISSION_CODES) expect(code).toMatch(code === "pharmacy.dispense" || code === "pharmacy.issue" || code === "billing.day_close" || code === "alerts.read_all" ? /^[a-z]+\.[a-z_]+$/ : fourParts.includes(code) ? /^[a-z]+\.[a-z_]+\.[a-z_]+\.[a-z_]+$/ : /^[a-z]+\.[a-z_]+\.[a-z_]+$/);
  });

  it("every code has a plain-language description", () => {
    for (const code of PERMISSION_CODES) {
      expect(typeof PERMISSIONS[code]).toBe("string");
      expect(PERMISSIONS[code].length, code).toBeGreaterThan(10);
    }
  });

  it("holds the three patient codes", () => {
    expect(PERMISSIONS["patients.patient.read"]).toBe("Find patients and see their registration details");
    expect(PERMISSIONS["patients.patient.register"]).toBe("Register new patients and issue UHIDs");
    expect(PERMISSIONS["patients.patient.update"]).toBe("Correct a patient's registration details");
  });

  it("holds the billing codes (seventeen, then five of slice 24), each in the module.resource.action shape (day close has two parts)", () => {
    const billing = PERMISSION_CODES.filter((c) => c.startsWith("billing."));
    expect(billing).toEqual([
      "billing.tariff.read",
      "billing.tariff.propose",
      "billing.tariff.approve",
      "billing.catalogue.propose",
      "billing.catalogue.approve",
      "billing.payment.collect",
      "billing.charge.read",
      "billing.discount.propose",
      "billing.discount.approve",
      "billing.discount.read",
      "billing.refund.propose",
      "billing.refund.approve",
      "billing.refund.read",
      "billing.day_close",
      "billing.exception.price",
      "billing.deposit.collect",
      "billing.deposit.read",
      // slice 24
      "billing.ip_bill.read",
      "billing.ip_bill.make",
      "billing.discharge_credit.propose",
      "billing.discharge_credit.approve",
      "billing.settlement.collect",
      // slice 25
      "billing.dues.read",
      // slice 27
      "billing.payer.read",
      "billing.payer.change.propose",
      "billing.payer.change.approve",
      "billing.package.read",
      "billing.package.change.propose",
      "billing.package.change.approve",
      "billing.package.attach.propose",
      "billing.package.attach.approve",
      "billing.insurance.read",
      "billing.insurance.write",
      "billing.insurance.rules",
      "billing.claim.close.propose",
      "billing.claim.close.approve",
      // slice 28
      "billing.concession.read",
      "billing.concession.propose",
      "billing.concession.approve",
      "billing.approval_limit.read",
      "billing.approval_limit.change.propose",
      "billing.approval_limit.change.approve",
      "billing.not_billed.read",
    ]);
    for (const code of billing.filter((c) => c !== "billing.day_close")) expect(code).toMatch(/^[a-z]+\.[a-z_]+\.[a-z_]+(\.[a-z_]+)?$/);
    expect(PERMISSIONS["billing.tariff.approve"]).toBe("Approve or reject price changes proposed by someone else");
  });

  it("holds the OPD codes (slices 3 to 7 and 18)", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("opd."))).toEqual([
      "opd.visit.read",
      "opd.visit.create",
      "opd.visit.cancel",
      "opd.visit.close",
      "opd.queue.read",
      "opd.consult.queue",
      "opd.vitals.record",
      "opd.vitals.read",
      "opd.note.read",
      "opd.consult.note",
      "opd.order.place",
      "opd.order.read",
      "opd.prescription.write",
      "opd.prescription.read",
      "opd.outcome.write",
      "opd.outcome.read",
      "opd.followup.read",
      "opd.referral.read",
      "opd.schedule.read",
      "opd.schedule.manage",
      "opd.appointment.read",
      "opd.appointment.book",
      "opd.appointment.cancel",
      "opd.appointment.checkin",
      "opd.appointment.mine",
    ]);
    expect(PERMISSION_CODES.filter((c) => c.startsWith("inpatient."))).toEqual(expect.arrayContaining(["inpatient.admission_request.read", "inpatient.admission_request.handle"]));
    expect(PERMISSION_CODES.filter((c) => c.startsWith("pharmacy."))).toEqual([
      "pharmacy.formulary.read",
      "pharmacy.receipt.create",
      "pharmacy.stock.read",
      "pharmacy.dispense",
      "pharmacy.register.read",
      "pharmacy.master.read",
      "pharmacy.master.propose",
      "pharmacy.master.approve",
      "pharmacy.medication.verify",
      "pharmacy.ward.dispense",
      "pharmacy.return.check",
      // slice 29
      "pharmacy.reorder.set",
      "pharmacy.rate_contract.read",
      "pharmacy.rate_contract.propose",
      "pharmacy.rate_contract.approve",
      "pharmacy.purchase.read",
      "pharmacy.purchase.create",
      "pharmacy.purchase.approve",
      "pharmacy.indent.create",
      "pharmacy.indent.read",
      "pharmacy.issue",
      "pharmacy.count.do",
      "pharmacy.adjustment.approve",
      "pharmacy.non_formulary.request",
      "pharmacy.non_formulary.approve",
      "pharmacy.approval_limit.read",
      "pharmacy.approval_limit.change.propose",
      "pharmacy.approval_limit.change.approve",
      "pharmacy.formulary_review.read",
    ]);
  });

  it("holds the department codes: HR to propose and approve, IT to add", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("hr.department."))).toEqual(["hr.department.propose", "hr.department.approve", "hr.department.manage"]);
    expect(PERMISSIONS["hr.department.approve"]).toBe("Approve or reject department changes proposed by someone else");
    expect(PERMISSIONS["hr.department.manage"]).toBe("Add departments");
  });

  it("knows only registered codes, never inherited object keys", () => {
    for (const code of PERMISSION_CODES) expect(isPermission(code)).toBe(true);
    for (const bad of ["patients.patient.delete", "toString", "__proto__", "constructor", "", undefined, null]) {
      expect(isPermission(bad), String(bad)).toBe(false);
    }
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(PERMISSIONS)).toBe(true);
    expect(Object.isFrozen(PERMISSION_CODES)).toBe(true);
    expect(() => {
      PERMISSIONS["patients.patient.merge"] = "x";
    }).toThrow(TypeError);
  });

  it("holds the eleven laboratory codes (slice 11)", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("lab."))).toEqual([
      "lab.sample.collect",
      "lab.sample.receive",
      "lab.worklist.read",
      "lab.result.enter",
      "lab.result.verify",
      "lab.report.release",
      "lab.report.amend",
      "lab.report.read",
      "lab.status.read",
      "lab.critical.record",
      "lab.critical.oversee",
      "lab.master.read",
      "lab.master.propose",
      "lab.master.approve",
    ]);
  });
});

describe("radiology permission codes (slice 12)", () => {
  it("holds the nine masters codes (slice 13), hospital-wide, three per department", () => {
    for (const mod of ["pharmacy", "lab", "radiology"]) {
      for (const a of ["read", "propose", "approve"]) expect(PERMISSIONS[`${mod}.master.${a}`], `${mod}.master.${a}`).toBeTypeOf("string");
    }
    expect(PERMISSION_CODES.filter((c) => c.includes(".master."))).toHaveLength(9);
  });

  it("holds the eight radiology codes", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("radiology."))).toEqual([
      "radiology.booking.manage",
      "radiology.calendar.read",
      "radiology.machine.manage",
      "radiology.study.perform",
      "radiology.report.write",
      "radiology.report.read",
      "radiology.status.read",
      "radiology.critical.record",
      "radiology.master.read",
      "radiology.master.propose",
      "radiology.master.approve",
    ]);
  });
});

describe("emergency permissions (slice 14)", () => {
  it("holds the ten ed codes of spec E2, in order", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("ed."))).toEqual([
      "ed.case.register",
      "ed.case.read",
      "ed.patient.identify",
      "ed.triage.record",
      "ed.treatment.take",
      "ed.medication.record",
      "ed.disposition.record",
      "ed.handover.record",
      "ed.mlc.write",
      "ed.mlc.read",
    ]);
    expect(isPermission("ed.mlc.read")).toBe(true);
    expect(isPermission("ed.mlc.break_glass")).toBe(false);
  });
});

describe("patient merge permissions (slice 15)", () => {
  it("holds the three patients.merge codes of spec PM2", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("patients.merge."))).toEqual(["patients.merge.propose", "patients.merge.approve", "patients.merge.read"]);
  });
});

describe("admission, bed and deposit permissions (slice 16)", () => {
  it("holds the inpatient codes (the six ward care codes of slice 19 two medication codes of slice 20 and four handover and diet codes of slice 21 last) and the two deposit codes", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("inpatient."))).toEqual([
      "inpatient.admission_request.read",
      "inpatient.admission_request.handle",
      "inpatient.admission.read",
      "inpatient.admission.manage",
      "inpatient.bed.read",
      "inpatient.ward.care",
      "inpatient.transfer.request",
      "inpatient.housekeeping.work",
      "inpatient.operations.read",
      "inpatient.deposit_waiver.propose",
      "inpatient.deposit_waiver.approve",
      "inpatient.census.read",
      "inpatient.census.rerun",
      "inpatient.bed_setup.propose",
      "inpatient.bed_setup.approve",
      "inpatient.money_setup.propose",
      "inpatient.money_setup.approve",
      "inpatient.chart.read",
      "inpatient.round.write",
      "inpatient.order.place",
      "inpatient.observation.record",
      "inpatient.ews.review",
      "inpatient.rounds.oversee",
      "inpatient.medication.order",
      "inpatient.medication.administer",
      "inpatient.handover.write",
      "inpatient.handover.oversee",
      "inpatient.diet.order",
      "inpatient.kitchen.list",
      "inpatient.icu.chart.record",
      "inpatient.device.record",
      "inpatient.icu.board.read",
      "inpatient.device_days.read",
      // slice 24
      "inpatient.discharge.advise",
      "inpatient.discharge.summary.write",
      "inpatient.discharge.summary.sign",
      "inpatient.discharge.clearance.nursing",
      "inpatient.discharge.clearance.pharmacy",
      "inpatient.discharge.read",
      "inpatient.gate_pass.issue",
      "inpatient.departure.record",
      // slice 25
      "inpatient.lama.record",
      "inpatient.referral_out.record",
      "inpatient.death.record",
      "inpatient.death.certify",
      "inpatient.abscond.record",
      "inpatient.abscond.acknowledge",
      "inpatient.body.release",
      "inpatient.death.registrar",
      "inpatient.stay_end.read",
      "inpatient.death.void.propose",
      "inpatient.death.void.approve",
    ]);
    expect(isPermission("billing.deposit.collect")).toBe(true);
    expect(isPermission("billing.deposit.read")).toBe(true);
  });

  it("holds the background jobs permission (slice 17)", () => {
    expect(isPermission("platform.jobs.read")).toBe(true);
  });
});

describe("OT permission codes (slice 22)", () => {
  it("holds the five OT codes", () => {
    expect(PERMISSION_CODES.filter((c) => c.startsWith("ot."))).toEqual(["ot.schedule.read", "ot.booking.write", "ot.pac.record", "ot.case.run", "ot.operation_note.write"]);
  });
});

describe("unit-kind restricted permissions (F5 of slice 23)", () => {
  const VALID_KINDS = ["WARD", "ICU", "OPD", "EMERGENCY", "OT", "LAB", "RADIOLOGY", "PHARMACY"];
  it("lists registered codes and valid unit kinds only", () => {
    for (const [code, kinds] of Object.entries(UNIT_KIND_RESTRICTED_PERMISSIONS)) {
      expect(isPermission(code), code).toBe(true);
      expect(kinds.length).toBeGreaterThan(0);
      for (const k of kinds) expect(VALID_KINDS, `${code} ${k}`).toContain(k);
    }
  });
  it("restricts the ICU board to ICU units and nothing else", () => {
    expect(UNIT_KIND_RESTRICTED_PERMISSIONS).toEqual({ "inpatient.icu.board.read": ["ICU"] });
    expect(unitKindAllows("inpatient.icu.board.read", "ICU")).toBe(true);
    for (const k of ["WARD", "OPD", "", null, undefined]) expect(unitKindAllows("inpatient.icu.board.read", k)).toBe(false);
    expect(unitKindAllows("inpatient.device.record", "WARD")).toBe(true);
  });
});

describe("the other ways a stay ends (slice 25)", () => {
  it("holds the permissions of E1, each described", () => {
    const added = [
      "inpatient.lama.record",
      "inpatient.referral_out.record",
      "inpatient.death.record",
      "inpatient.death.certify",
      "inpatient.abscond.record",
      "inpatient.abscond.acknowledge",
      "inpatient.body.release",
      "inpatient.death.registrar",
      "inpatient.stay_end.read",
      "inpatient.death.void.propose",
      "inpatient.death.void.approve",
      "quality.review.read",
      "quality.review.write",
      "billing.dues.read",
    ];
    for (const code of added) {
      expect(isPermission(code), code).toBe(true);
      expect(PERMISSIONS[code].length).toBeGreaterThan(10);
    }
    expect(PERMISSION_CODES.filter((c) => c.startsWith("quality."))).toEqual(["quality.review.read", "quality.review.write", "quality.incident.read", "quality.incident.manage", "quality.feedback.slip", "quality.complaint.record", "quality.complaint.read", "quality.complaint.manage", "quality.complaint.handle", "quality.feedback.read"]);
  });
});

describe("incidents and alerts (slice 34, E1)", () => {
  it("holds the four permissions, each described, and no permission for reporting or acknowledging", () => {
    for (const c of ["quality.incident.read", "quality.incident.manage", "alerts.read_all", "alerts.settings.manage"]) {
      expect(isPermission(c), c).toBe(true);
      expect(PERMISSIONS[c].length).toBeGreaterThan(20);
    }
    expect(PERMISSION_CODES.filter((c) => c.startsWith("alerts."))).toEqual(["alerts.read_all", "alerts.settings.manage"]);
    for (const c of PERMISSION_CODES) expect(c).not.toMatch(/incident\.(report|acknowledge)|alerts\.acknowledge/);
  });

  it("has the eight monthly MIS permissions", () => {
    expect(PERMISSION_CODES.filter((c) => /^mis\.(kpi|monthly|scorecard)\./.test(c))).toEqual([
      "mis.kpi.read",
      "mis.kpi.propose",
      "mis.kpi.sign",
      "mis.monthly.read",
      "mis.monthly.manage",
      "mis.scorecard.own",
      "mis.scorecard.department",
      "mis.scorecard.all",
    ]);
  });
});
