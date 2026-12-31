import { describe, expect, it } from "vitest";
import {
  amendRequest,
  collectRequest,
  collectionSearchRequest,
  communicationRequest,
  criticalSearchRequest,
  labOrderItemParams,
  receiveRequest,
  recentOrdersQuery,
  rejectRequest,
  reportQuery,
  saveResultRequest,
  verifyRequest,
  worklistSearchRequest,
  acknowledgeRequest,
} from "./lab.js";

// Synthetic values only.
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const RLM = String.fromCharCode(0x200f);
const ok = (schema, v) => schema.safeParse(v).success;
const unrecognised = (schema, v) => {
  const r = schema.safeParse(v);
  return !r.success && JSON.stringify(r.error.issues).includes("unrecognized_keys");
};
const collect = (over = {}) => ({ idChecked: true, containers: [{ container: "EDTA", orderItemIds: [ID(1), ID(2)] }], ...over });

describe("collectRequest", () => {
  it("accepts a normal collection", () => expect(ok(collectRequest, collect())).toBe(true));
  it("requires the identity check to be literally true", () => {
    for (const v of [false, "true", 1, undefined, null]) expect(ok(collectRequest, collect({ idChecked: v }))).toBe(false);
  });
  it("refuses a repeated container, a test in two containers, an empty list and unknown containers", () => {
    expect(ok(collectRequest, collect({ containers: [{ container: "EDTA", orderItemIds: [ID(1)] }, { container: "EDTA", orderItemIds: [ID(2)] }] }))).toBe(false);
    expect(ok(collectRequest, collect({ containers: [{ container: "EDTA", orderItemIds: [ID(1)] }, { container: "PLAIN", orderItemIds: [ID(1)] }] }))).toBe(false);
    expect(ok(collectRequest, collect({ containers: [] }))).toBe(false);
    expect(ok(collectRequest, collect({ containers: [{ container: "EDTA", orderItemIds: [] }] }))).toBe(false);
    expect(ok(collectRequest, collect({ containers: [{ container: "edta", orderItemIds: [ID(1)] }] }))).toBe(false);
    expect(ok(collectRequest, collect({ containers: [{ container: "EDTA", orderItemIds: ["x"] }] }))).toBe(false);
  });
  it("refuses a sample number, price, status or collector the client might send", () => {
    for (const k of ["sampleNo", "amountPaise", "status", "collectedBy", "collectedAt"]) expect(unrecognised(collectRequest, collect({ [k]: 1 }))).toBe(true);
    expect(unrecognised(collectRequest, collect({ containers: [{ container: "EDTA", orderItemIds: [ID(1)], status: "RECEIVED" }] }))).toBe(true);
  });
});

describe("receiveRequest", () => {
  it("normalises case and spaces, and refuses a malformed number", () => {
    expect(receiveRequest.parse({ sampleNo: " sm-2627-000001 " }).sampleNo).toBe("SM-2627-000001");
    for (const v of ["SM-2627-1", "SM2627000001", "SM-2627-000001; DROP", "", `SM-2627-00000${RLM}1`, 5, null]) expect(ok(receiveRequest, { sampleNo: v })).toBe(false);
    expect(unrecognised(receiveRequest, { sampleNo: "SM-2627-000001", status: "RECEIVED" })).toBe(true);
  });
});

describe("rejectRequest", () => {
  it("needs a reason, and a note for OTHER", () => {
    expect(ok(rejectRequest, { version: 0, reason: "HAEMOLYSED" })).toBe(true);
    expect(ok(rejectRequest, { version: 0, reason: "OTHER" })).toBe(false);
    expect(ok(rejectRequest, { version: 0, reason: "OTHER", note: "   " })).toBe(false);
    expect(ok(rejectRequest, { version: 0, reason: "OTHER", note: "leaked in transit" })).toBe(true);
    expect(ok(rejectRequest, { version: 0, reason: "BROKEN" })).toBe(false);
    expect(ok(rejectRequest, { reason: "CLOTTED" })).toBe(false);
    expect(ok(rejectRequest, { version: -1, reason: "CLOTTED" })).toBe(false);
    expect(ok(rejectRequest, { version: 0, reason: "CLOTTED", note: `a${RLM}bc` })).toBe(false);
    expect(unrecognised(rejectRequest, { version: 0, reason: "CLOTTED", status: "X" })).toBe(true);
  });
});

describe("saveResultRequest", () => {
  const save = (values, over = {}) => ({ version: 1, values, ...over });
  it("takes string values and upper-cases parameter codes", () => {
    const r = saveResultRequest.parse(save([{ parameter: "hb", value: " 13.5 " }]));
    expect(r.values).toEqual([{ parameter: "HB", value: "13.5" }]);
  });
  it("refuses JSON numbers, empty, hidden characters, repeats, flags and too many values", () => {
    expect(ok(saveResultRequest, save([{ parameter: "HB", value: 13.5 }]))).toBe(false);
    expect(ok(saveResultRequest, save([{ parameter: "HB", value: "  " }]))).toBe(false);
    expect(ok(saveResultRequest, save([{ parameter: "HB", value: `1${RLM}3` }]))).toBe(false);
    expect(ok(saveResultRequest, save([{ parameter: "HB", value: "x".repeat(201) }]))).toBe(false);
    expect(ok(saveResultRequest, save([{ parameter: "HB", value: "1" }, { parameter: "hb", value: "2" }]))).toBe(false);
    expect(ok(saveResultRequest, save([]))).toBe(false);
    expect(ok(saveResultRequest, save(Array.from({ length: 41 }, (_, i) => ({ parameter: `P${i}`, value: "1" }))))).toBe(false);
    expect(ok(saveResultRequest, save([{ parameter: "H B", value: "1" }]))).toBe(false);
    expect(unrecognised(saveResultRequest, save([{ parameter: "HB", value: "1", flag: "NORMAL" }]))).toBe(true);
    expect(unrecognised(saveResultRequest, save([{ parameter: "HB", value: "1" }], { flag: "NORMAL" }))).toBe(true);
  });
});

describe("verify, amend", () => {
  it("verify takes only a version", () => {
    expect(ok(verifyRequest, { version: 3 })).toBe(true);
    expect(unrecognised(verifyRequest, { version: 3, verifiedBy: ID(1) })).toBe(true);
    expect(ok(verifyRequest, { version: 2.5 })).toBe(false);
  });
  it("amend needs a reason of substance", () => {
    const v = [{ parameter: "HB", value: "12" }];
    expect(ok(amendRequest, { version: 1, reason: "Transcription error in Hb", values: v })).toBe(true);
    expect(ok(amendRequest, { version: 1, reason: "no", values: v })).toBe(false);
    expect(ok(amendRequest, { version: 1, values: v })).toBe(false);
    expect(unrecognised(amendRequest, { version: 1, reason: "Transcription error", values: v, versionNo: 2 })).toBe(true);
  });
});

describe("worklist, collection and critical searches", () => {
  it("accept only their own values", () => {
    expect(ok(worklistSearchRequest, { tab: "to_verify" })).toBe(true);
    expect(ok(worklistSearchRequest, { tab: "everything" })).toBe(false);
    expect(ok(worklistSearchRequest, {})).toBe(false);
    expect(ok(worklistSearchRequest, { tab: "released", cursor: "x".repeat(101) })).toBe(false);
    expect(ok(criticalSearchRequest, { status: "overdue" })).toBe(true);
    expect(ok(criticalSearchRequest, { status: "OPEN" })).toBe(false);
    expect(ok(collectionSearchRequest, {})).toBe(true);
    expect(unrecognised(collectionSearchRequest, { patient: "Asha" })).toBe(true);
  });
});

describe("communicationRequest", () => {
  const c = (over = {}) => ({ toName: "Dr Asha Rawat", toRole: "Ordering doctor", how: "PHONE", readBack: true, ...over });
  it("needs a named recipient and a confirmed read-back", () => {
    expect(ok(communicationRequest, c())).toBe(true);
    expect(ok(communicationRequest, c({ toldAt: "2026-12-17T04:30:00Z" }))).toBe(true);
    expect(ok(communicationRequest, c({ toName: " " }))).toBe(false);
    expect(ok(communicationRequest, c({ toName: undefined }))).toBe(false);
    expect(ok(communicationRequest, c({ toRole: "x" }))).toBe(false);
    expect(ok(communicationRequest, c({ how: "EMAIL" }))).toBe(false);
    for (const v of [false, "true", undefined]) expect(ok(communicationRequest, c({ readBack: v }))).toBe(false);
    expect(ok(communicationRequest, c({ toName: `Dr${RLM} A` }))).toBe(false);
    expect(ok(communicationRequest, c({ toldAt: "yesterday" }))).toBe(false);
    expect(ok(communicationRequest, c({ toldAt: "2026-13-17T04:30:00Z" }))).toBe(false);
    expect(ok(communicationRequest, c({ toldAt: "2026-12-17" }))).toBe(false);
    expect(unrecognised(communicationRequest, c({ closedBy: ID(1) }))).toBe(true);
  });
  it("acknowledge takes no fields", () => {
    expect(ok(acknowledgeRequest, {})).toBe(true);
    expect(unrecognised(acknowledgeRequest, { toName: "x" })).toBe(true);
  });
});

describe("params and queries", () => {
  it("validate ids and versions", () => {
    expect(ok(labOrderItemParams, { orderItemId: ID(1).toUpperCase() })).toBe(true);
    expect(ok(labOrderItemParams, { orderItemId: "1" })).toBe(false);
    expect(ok(reportQuery, {})).toBe(true);
    expect(reportQuery.parse({ version: "2" }).version).toBe(2);
    for (const v of ["0", "-1", "1.5", "abc", "", "1001"]) expect(ok(reportQuery, { version: v })).toBe(false);
  });
  it("recent-orders query splits and checks service ids", () => {
    expect(recentOrdersQuery.parse({ serviceIds: `${ID(1)},${ID(2)}` }).serviceIds).toEqual([ID(1), ID(2)]);
    for (const v of ["", "x", `${ID(1)},${ID(1)}`, `${ID(1)},`, Array(51).fill(ID(1)).join(",")]) expect(ok(recentOrdersQuery, { serviceIds: v })).toBe(false);
    expect(ok(recentOrdersQuery, {})).toBe(false);
  });
});
