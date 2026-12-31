// Synthetic data for the slice 28 screens: made-up names and amounts, shaped as shared/src/contracts/billing-controls.js says. Every fixture is parsed with
// the shared response schema, so a fixture the API would never send fails the test.
import { approvalLimitsAnswer, concessionsAnswer, settingsAnswer } from "@his/shared/contracts/billing-controls";
import { ADMISSION_ID } from "../../inpatient/test-fixtures.js";
import { uuid } from "../test-fixtures.js";

export { ADMISSION_ID, uuid };
export const WHO = Object.freeze({ staffId: uuid("a7"), fullName: "Zqhead Billing" });
export const AT = "2026-12-20T05:00:00.000Z";

export const limitsAnswer = (over = {}) =>
  approvalLimitsAnswer.parse({
    limits: [
      { roleCode: "billing_head", roleName: "Billing head", scope: "DISCOUNT", maxPaise: 500000, since: "2026-12-01" },
      { roleCode: "billing_head", roleName: "Billing head", scope: "CONCESSION", maxPaise: 2500000, since: "2026-12-01" },
      { roleCode: "billing_head", roleName: "Billing head", scope: "WRITE_OFF", maxPaise: 2500000, since: "2026-12-01" },
      { roleCode: "medical_superintendent", roleName: "Medical superintendent", scope: "DISCOUNT", maxPaise: null, since: "2026-12-01" },
    ],
    pendingChanges: [],
    youCan: { propose: true, changeSettings: true },
    ...over,
  });

export const settings = (over = {}) => settingsAnswer.parse({ settings: { interimEveryDays: 7, version: 3, changedAt: null, changedBy: null, ...over } });

export const concession = (over = {}) => ({
  id: uuid("0c1"),
  admissionId: ADMISSION_ID,
  amountPaise: 100000,
  reasonCode: "FINANCIAL_HARDSHIP",
  reasonName: "Financial hardship",
  note: null,
  status: "PENDING",
  version: 1,
  proposedBy: WHO,
  proposedAt: AT,
  decidedBy: null,
  decidedAt: null,
  approvalRequestId: uuid("a1"),
  blockedBy: null,
  ...over,
});

export const position = (over = {}) => ({
  known: true,
  insured: false,
  netChargesPaise: 500000,
  approvedConcessionsPaise: 0,
  duePaise: 500000,
  payerPaysPaise: 0,
  patientPaysPaise: 500000,
  maxConcessionPaise: 500000,
  refusal: null,
  ...over,
});

export const concessionsBody = (over = {}) =>
  concessionsAnswer.parse({ admissionId: ADMISSION_ID, concessions: [], position: position(), youCan: { propose: true, withdrawIds: [] }, ...over });
