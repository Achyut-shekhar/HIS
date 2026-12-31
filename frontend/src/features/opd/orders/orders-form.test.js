import { describe, expect, it } from "vitest";
import { isReady, addDraftItem, draftItems, imagingProblems, isCancellable, isContrastService, isImagingService, removeDraftItem, setDraftNote, setDraftPriority } from "./orders-form.js";

const CBC = { id: "s1", name: "Complete blood count", departmentName: "Pathology" };
const XRAY = { id: "s2", name: "Chest X-ray", departmentName: "Radiology" };

describe("the order draft", () => {
  it("picks a service once, with Routine and no note", () => {
    const once = addDraftItem([], CBC);
    expect(addDraftItem(once, CBC)).toBe(once);
    expect(draftItems(once)).toEqual([{ serviceId: "s1", priority: "ROUTINE" }]);
  });
  it("sends priority and a tidied note, and never a price", () => {
    let d = addDraftItem(addDraftItem([], CBC), XRAY);
    d = setDraftPriority(d, "s2", "URGENT");
    d = setDraftNote(d, "s2", "  left   side ");
    d = setDraftNote(d, "s1", "   ");
    expect(draftItems(d)).toEqual([
      { serviceId: "s1", priority: "ROUTINE" },
      { serviceId: "s2", priority: "URGENT", note: "left side" },
    ]);
    expect(JSON.stringify(draftItems(d))).not.toMatch(/paise|price/i);
    expect(draftItems(removeDraftItem(d, "s1"))).toHaveLength(1);
  });
  it("lets only an ordered, unpaid item be cancelled", () => {
    expect(isCancellable({ status: "ORDERED", payment: { status: "DUE" } })).toBe(true);
    expect(isCancellable({ status: "ORDERED", payment: { status: "PANEL" } })).toBe(true);
    expect(isCancellable({ status: "ORDERED", payment: { status: "PAID" } })).toBe(false);
    expect(isCancellable({ status: "CANCELLED", payment: { status: "CANCELLED" } })).toBe(false);
  });
});

describe("imaging orders need a clinical question (slice 12)", () => {
  const ct = { id: "s1", code: "RAD-CT-ABD-C", name: "CT abdomen with contrast" };
  const lab = { id: "s2", code: "LAB-CBC", name: "Complete blood count" };
  it("recognises imaging by the radiology service code or the flag, and contrast by the flag or the name", () => {
    expect(isImagingService(ct)).toBe(true);
    expect(isImagingService({ id: "x", code: "XYZ", imaging: true })).toBe(true);
    expect(isImagingService(lab)).toBe(false);
    expect(isContrastService(ct)).toBe(true);
    expect(isContrastService({ id: "y", code: "RAD-XR-CHEST", name: "X-ray chest" })).toBe(false);
    expect(isContrastService({ ...lab, usesContrast: true })).toBe(false);
  });
  it("names each imaging item with a missing or short question, and ignores other tests", () => {
    const draft = [
      { service: ct, priority: "ROUTINE", note: "  abc " },
      { service: lab, priority: "ROUTINE", note: "" },
      { service: { id: "s3", code: "RAD-XR-KNEE", name: "X-ray knee" }, priority: "ROUTINE", note: "Pain after a fall, rule out fracture" },
    ];
    expect(Object.keys(imagingProblems(draft))).toEqual(["s1"]);
    expect(imagingProblems(draft).s1).toMatch(/clinical question for CT abdomen with contrast/);
  });
});

describe("a service that is not set up", () => {
  it("is not ready, and is never added to the draft", () => {
    const VITD = { ...CBC, id: "x", ready: false, notReadyText: "Not set up in the laboratory yet" };
    expect(isReady(VITD)).toBe(false);
    expect(isReady(CBC)).toBe(true); // an answer without the field (older) is ready
    expect(isReady({ ...CBC, ready: true })).toBe(true);
    const draft = [];
    expect(addDraftItem(draft, VITD)).toBe(draft);
  });
});
