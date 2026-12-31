// @vitest-environment jsdom
// Slice 21 probe fixes: the previous shift's editors (S21XV-1, 5, 7, 8) and the kitchen's Mark changes seen key (S21XV-3).
import { describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { NETWORK_DOWN, me, mockApi, renderApp } from "../../../test/render.jsx";
import { DIETICIAN, kitchenList } from "../diet/diet-fixtures.js";
import { KEY, PREV_KEY, UNIT_ID, handover, note, shiftObj, toHand, uuid, wardPage } from "./handover-fixtures.js";

const NURSE = ["inpatient.handover.write", "inpatient.bed.read", "inpatient.admission.read", "inpatient.ward.care"];
const WARD = `/inpatient/wards/${UNIT_ID}/handover`;
const PAGE = `/inpatient/ward/${UNIT_ID}/handover`;

describe("editing the previous shift's notes", () => {
  it("a note typed for the night is not saved into the morning's handover when the shift turns while the page is open (S21XV-1)", async () => {
    const night = wardPage({
      previous: handover({ key: PREV_KEY, id: uuid("e5"), status: "DRAFT", version: 4, notes: [] }),
      patients: [toHand({ previousNote: note({ id: uuid("f5"), handoverId: uuid("e5"), version: 1, situation: "Night: settled" }) })],
      youCan: { ...wardPage().youCan, writePrevious: true },
    });
    const afternoon = wardPage({
      asOf: "2026-12-18T08:31:00.000Z",
      currentShift: shiftObj({ date: "2026-12-18", shift: "EVENING" }),
      previousShift: shiftObj(KEY),
      previous: handover({ key: KEY, id: uuid("e6"), status: "DRAFT", version: 2, notes: [] }),
      patients: [toHand({ note: null, previousNote: note({ id: uuid("f6"), handoverId: uuid("e6"), version: 1, situation: "Morning: walking, eating well", writtenBy: { staffId: uuid("a8"), fullName: "Nurse Jklm Nop" } }) })],
      youCan: { ...wardPage().youCan, writePrevious: true },
    });
    let turned = false;
    const put = `PUT ${WARD}/notes/${afternoon.patients[0].admissionId}`;
    const api = mockApi({
      "GET /auth/me": me(NURSE),
      [`GET ${WARD}`]: () => ({ body: turned ? afternoon : night }),
      [put]: { body: { handover: afternoon.previous, note: afternoon.patients[0].previousNote } },
    });
    const { user, queryClient } = renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Previous shift");
    await user.type(within(card).getByLabelText(/Situation/), " and calm");
    turned = true;
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(screen.getByLabelText("Previous shift").textContent).toContain("Morning"));
    await user.click(within(screen.getByLabelText("Previous shift")).getByRole("button", { name: /^Save note for/ }));
    await waitFor(() => expect(api.to("PUT", `${WARD}/notes/${afternoon.patients[0].admissionId}`)).toHaveLength(1));
    const body = api.to("PUT", `${WARD}/notes/${afternoon.patients[0].admissionId}`)[0].body;
    expect(body.situation).toBe("Morning: walking, eating well");
  });

  it("while the editors show, the previous shift's note of a patient who has left the ward is still shown (S21XV-5)", async () => {
    const leftNote = note({ id: uuid("f7"), handoverId: uuid("e5"), admissionId: uuid("c9"), version: 2, situation: "Moved to the ICU at 06:40 after a fall in saturation" });
    const page = wardPage({
      previous: handover({ key: PREV_KEY, id: uuid("e5"), status: "DRAFT", version: 4, notes: [leftNote], counts: { written: 1, patientsInBeds: 1 } }),
      patients: [toHand({ previousNote: null })],
      youCan: { ...wardPage().youCan, writePrevious: true },
    });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page } });
    renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Previous shift");
    expect(within(card).getByRole("button", { name: "Hand over the previous shift" })).toBeTruthy();
    expect(card.textContent).toContain("Moved to the ICU at 06:40");
  });

  it("with no handover row for the previous shift and writePrevious true, a note can be written for it (S21XV-7)", async () => {
    const page = wardPage({ previous: null, patients: [toHand({ previousNote: null })], youCan: { ...wardPage().youCan, writePrevious: true } });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page } });
    renderApp({ path: PAGE });
    await screen.findByLabelText("This shift");
    expect(screen.getAllByRole("button", { name: /^Save note for/ })).toHaveLength(2);
  });

  it("the previous shift's editor does not present the current shift's missed doses and new orders as that shift's (S21XV-8)", async () => {
    const page = wardPage({
      previous: handover({ key: PREV_KEY, id: uuid("e5"), status: "DRAFT", version: 4, notes: [] }),
      patients: [toHand({ missedDoses: 3, newOrders: 5, previousNote: null })],
      youCan: { ...wardPage().youCan, writePrevious: true },
    });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page } });
    renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Previous shift");
    expect(card.textContent).toContain("Previous shift: Night");
    expect(card.textContent).not.toContain("Missed doses this shift: 3");
  });
});

describe("K-NEW frontend: Mark changes seen and its Idempotency-Key (S21XV-3)", () => {
  it("after a lost response and a refresh, the retry with a new seenUpTo does not reuse the key", async () => {
    const A = kitchenList({ asOf: "2026-12-18T05:00:00.000Z" });
    const B = kitchenList({ asOf: "2026-12-18T05:00:30.000Z" });
    let firstKey = null;
    const api = mockApi({
      "GET /auth/me": me(["inpatient.kitchen.list"]),
      "GET /inpatient/kitchen-list": () => ({ body: firstKey === null ? A : B }),
      "POST /inpatient/kitchen-list/seen": (call) => {
        if (firstKey === null) {
          firstKey = call.headers["Idempotency-Key"];
          return NETWORK_DOWN;
        }
        return { status: 201, body: { seenAt: "2026-12-18T05:00:40.000Z", seenUpTo: call.body.seenUpTo, seenBy: DIETICIAN } };
      },
    });
    const { user, queryClient } = renderApp({ path: "/inpatient/kitchen" });
    await user.click(await screen.findByRole("button", { name: "Mark changes seen" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/kitchen-list/seen")).toHaveLength(1));
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(api.to("GET", "/inpatient/kitchen-list").length).toBeGreaterThan(1));
    await user.click(screen.getByRole("button", { name: "Mark changes seen" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/kitchen-list/seen")).toHaveLength(2));
    const [one, two] = api.to("POST", "/inpatient/kitchen-list/seen");
    expect(two.body).toEqual({ seenUpTo: B.asOf });
    expect(two.headers["Idempotency-Key"]).not.toBe(one.headers["Idempotency-Key"]);
  });
});
