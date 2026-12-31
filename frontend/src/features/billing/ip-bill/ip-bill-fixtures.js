// Synthetic inpatient bill data for frontend tests: made-up names, shaped as the header of shared/src/contracts/discharge.js describes.
import { ADMISSION_ID, PAT, uuid } from "../../inpatient/test-fixtures.js";

export { ADMISSION_ID, uuid };
export const FINAL_ID = uuid("fb");
export const INTERIM_ID = uuid("ib");
export const GATE_ID = uuid("9a");
export const WHO = Object.freeze({ staffId: uuid("a7"), fullName: "Zqbill Desk" });
export const PATIENT = Object.freeze({ id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName, sex: "FEMALE", ageText: "40 y", ageYears: 40 });

export const DESK = Object.freeze(["billing.ip_bill.read", "billing.ip_bill.make", "billing.refund.propose", "billing.discharge_credit.propose", "billing.deposit.read"]);
export const CASHIER_CODES = Object.freeze(["billing.ip_bill.read", "billing.settlement.collect", "inpatient.gate_pass.issue"]);

export const line = (over = {}) => ({ id: uuid("l1"), chargeId: uuid("c1"), date: "2026-12-18", category: "BED", kind: "CHARGE", description: "General ward bed, one day", quantity: 1, unitPricePaise: 150000, amountPaise: 150000, ...over });

export const finalHead = (over = {}) => ({
  id: FINAL_ID,
  kind: "FINAL",
  number: "FB-2627-000007",
  status: "LIVE",
  madeAt: "2026-12-20T05:00:00.000Z",
  madeBy: WHO,
  billedThrough: "2026-12-20",
  totalPaise: 250000,
  depositsPaise: 100000,
  settlementsPaise: 0,
  balancePaise: -150000,
  current: true,
  supersededBy: null,
  reason: null,
  ...over,
});

export const gatePass = (over = {}) => ({
  id: GATE_ID,
  number: "GP-2627-000003",
  admissionId: ADMISSION_ID,
  status: "VALID",
  issuedBy: WHO,
  issuedAt: "2026-12-20T06:00:00.000Z",
  finalBill: { id: FINAL_ID, number: "FB-2627-000007", billedThrough: "2026-12-20" },
  patient: PATIENT,
  ipNo: "IP-2627-000001",
  ward: { id: uuid("w1"), name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  usedAt: null,
  ...over,
});

const ready = { ready: true, reasons: [] };

/** A BillAccount. By default: in the ward, one bed-day and a medicine return credit, a deposit of 1,000 rupees, no final bill. */
export function account(over = {}) {
  return {
    admissionId: ADMISSION_ID,
    ipNo: "IP-2627-000001",
    status: "IN_WARD",
    patient: PATIENT,
    department: { id: uuid("d1"), name: "Medicine" },
    ward: { id: uuid("w1"), name: "Medical ward" },
    bed: { id: uuid("b1"), code: "MW-01" },
    payer: { kind: "CASH", priceList: { id: uuid("p1"), name: "Cash" } },
    lines: [line(), line({ id: uuid("l2"), chargeId: null, category: "MEDICINE", kind: "CREDIT", description: "Returned tablets credit", unitPricePaise: null, amountPaise: -5000 })],
    categories: [
      { category: "BED", totalPaise: 150000 },
      { category: "MEDICINE", totalPaise: -5000 },
    ],
    totals: { chargesPaise: 150000, reversalsPaise: 0, creditsPaise: 5000, discountsPaise: 0, netChargesPaise: 145000 },
    money: { depositsPaise: 100000, settlementsPaise: 0, depositRefundsPaidPaise: 0, depositRefundsRequestedUnpaidPaise: 0, balancePaise: -45000, duePaise: 45000, creditPaise: 0 },
    receipts: [{ id: uuid("r1"), number: "RC-2627-000010", kind: "DEPOSIT", amountPaise: 100000, mode: "CASH", receivedAt: "2026-12-17T04:00:00.000Z", receivedBy: WHO }],
    refunds: [],
    exceptions: { unresolved: 0 },
    interimBills: [],
    finalBill: null,
    finalBillHistory: [],
    finalBillCurrent: null,
    readiness: { finalBill: { ready: false, reasons: [{ code: "NO_LIVE_ADVICE", text: "Discharge is not advised" }] }, gatePass: ready },
    dischargeCredit: null,
    refundRequested: false,
    gatePass: null,
    youCan: { makeInterim: true, makeFinal: true, makeFinalAgain: true, collectSettlement: false, requestRefund: true, proposeCredit: true, issueGatePass: false, print: true },
    ...over,
  };
}

/** An account with a current final bill and the amount due 450 rupees. */
export const withFinal = (over = {}) =>
  account({
    finalBill: finalHead(),
    finalBillCurrent: true,
    readiness: { finalBill: ready, gatePass: { ready: false, reasons: [{ code: "NOT_SETTLED", text: "The amount due is not settled" }] } },
    ...over,
  });

export const bill = (over = {}) => ({
  ...finalHead(),
  admissionId: ADMISSION_ID,
  ipNo: "IP-2627-000001",
  patient: PATIENT,
  payer: { kind: "CASH", priceList: { id: uuid("p1"), name: "Cash" } },
  lines: [line()],
  categories: [{ category: "BED", totalPaise: 150000 }],
  receipts: [],
  deposits: [],
  packagesText: "Packages are not set up",
  amountDuePaise: 45000,
  depositToRefundPaise: 0,
  ...over,
});
