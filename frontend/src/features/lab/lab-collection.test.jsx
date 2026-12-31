// @vitest-environment jsdom
// Sample collection and Receive samples: the identity check before Collect,
// waiting-for-payment tests that cannot be ticked, one Idempotency-Key per
// attempt, the label printed with its barcode only once the samples exist,
// receiving by typed number, and Reject with a reason.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { COLLECTED_SAMPLE, ENCOUNTER_ID, ITEM_ID, LABEL, PHLEBOTOMIST, RECEIVED_SAMPLE, SAMPLE_ID, TECHNICIAN, UUID_V4, collectionTest, collectionVisit, uuid } from "./test-fixtures.js";

const search = (visits) => ({ "POST /lab/collection/search": { body: { visits, nextCursor: null } } });

describe("Sample collection", () => {
  it("lists tests by container with their state in words; unpaid and recollect are marked, unpaid cannot be ticked", async () => {
    const visit = collectionVisit({
      tests: [
        collectionTest(),
        collectionTest({ orderItemId: uuid("e2"), name: "Zq kidney function", container: "PLAIN", state: "WAITING_FOR_PAYMENT" }),
        collectionTest({ orderItemId: uuid("e3"), name: "Zq blood sugar", container: "FLUORIDE", state: "RECOLLECT", recollectReason: "HAEMOLYSED", priority: "URGENT" }),
      ],
    });
    mockApi({ "GET /auth/me": me(PHLEBOTOMIST), ...search([visit]) });
    renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    expect(within(card).getByText("EDTA (lavender)")).toBeTruthy();
    expect(within(card).getByText("Waiting for payment")).toBeTruthy();
    expect(within(card).getByText("Recollect: haemolysed")).toBeTruthy();
    expect(within(card).getAllByText("Urgent")).toHaveLength(2); // the visit and the test
    expect(within(card).getByRole("checkbox", { name: "Zq kidney function" }).hasAttribute("disabled")).toBe(true);
    expect(within(card).getByRole("checkbox", { name: "Zq complete blood count" }).hasAttribute("disabled")).toBe(false);
  });

  it("Collect needs the identity confirmation, then sends it with the tests by container and an Idempotency-Key, and offers Print label", async () => {
    const api = mockApi({
      "GET /auth/me": me(PHLEBOTOMIST),
      ...search([collectionVisit({ tests: [collectionTest(), collectionTest({ orderItemId: uuid("e2"), name: "Zq kidney function", container: "PLAIN", state: "WAITING_FOR_PAYMENT" })] })]),
      [`POST /lab/visits/${ENCOUNTER_ID}/collect`]: { status: 201, body: { samples: [COLLECTED_SAMPLE] } },
      [`GET /lab/samples/${SAMPLE_ID}/label`]: { body: { label: LABEL } },
    });
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.innerHTML ?? null)));
    const { user } = renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    const collect = within(card).getByRole("button", { name: "Collect" });
    expect(collect.hasAttribute("disabled")).toBe(true);
    expect(within(card).getByText("Confirm the patient's name and UHID with the patient first")).toBeTruthy();
    await user.click(within(card).getByRole("checkbox", { name: "Name and UHID confirmed with the patient" }));
    await waitFor(() => expect(collect.hasAttribute("disabled")).toBe(false));
    await user.click(collect);
    await waitFor(() => expect(api.to("POST", `/lab/visits/${ENCOUNTER_ID}/collect`)).toHaveLength(1));
    const req = api.to("POST", `/lab/visits/${ENCOUNTER_ID}/collect`)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body).toEqual({ idChecked: true, containers: [{ container: "EDTA", orderItemIds: [ITEM_ID] }] });
    // The samples with their numbers, and Print label: it reads the label, then prints the barcode.
    const just = await screen.findByLabelText("Just collected");
    expect(within(just).getByText("SM-2627-000001")).toBeTruthy();
    expect(api.to("GET", `/lab/samples/${SAMPLE_ID}/label`)).toHaveLength(0);
    await user.click(within(just).getByRole("button", { name: "Print label" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("Sample label");
    expect(printed[0]).toContain("<svg");
    expect(printed[0]).toContain("SM-2627-000001");
    expect(printed[0]).toContain("Qwertyu Asdfghj");
  });

  it("says a refusal in words (not paid)", async () => {
    mockApi({
      "GET /auth/me": me(PHLEBOTOMIST),
      ...search([collectionVisit()]),
      [`POST /lab/visits/${ENCOUNTER_ID}/collect`]: { status: 409, body: { code: "not_paid", title: "Not paid", orderItemIds: [ITEM_ID] } },
    });
    const { user } = renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    await user.click(within(card).getByRole("checkbox", { name: "Name and UHID confirmed with the patient" }));
    await user.click(within(card).getByRole("button", { name: "Collect" }));
    expect(await within(card).findByText(/not paid yet, so no sample can be collected/)).toBeTruthy();
  });

  it("front office has no access", async () => {
    mockApi({ "GET /auth/me": me(["opd.queue.read"]) });
    renderApp({ path: "/lab/collection" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });
});

describe("Receive samples", () => {
  it("receives a typed number with Enter, lists it, and refuses an unknown number in words", async () => {
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      "POST /lab/samples/receive": (call) =>
        call.body.sampleNo === "SM-2627-000001" ? { body: { sample: RECEIVED_SAMPLE } } : { status: 404, body: { code: "sample_not_found", title: "No such sample" } },
    });
    const { user } = renderApp({ path: "/lab/receive" });
    const box = await screen.findByLabelText("Sample number");
    await user.type(box, "SM-9999-000009{Enter}");
    expect(await screen.findByText("No sample has this number. Check the label and type it again.")).toBeTruthy();
    await user.clear(box);
    await user.type(box, "SM-2627-000001{Enter}");
    const table = await screen.findByRole("table", { name: "Samples received" });
    expect(within(table).getByText("SM-2627-000001")).toBeTruthy();
    expect(within(table).getByText("Zq complete blood count")).toBeTruthy();
    expect(api.to("POST", "/lab/samples/receive").map((c) => c.body)).toEqual([{ sampleNo: "SM-9999-000009" }, { sampleNo: "SM-2627-000001" }]);
    expect(screen.queryByText("No sample received on this screen yet.")).toBeNull();
  });

  it("Reject needs a reason (and a note for other), sends the version with an Idempotency-Key, and says the tests are to be collected again", async () => {
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      "POST /lab/samples/receive": { body: { sample: RECEIVED_SAMPLE } },
      [`POST /lab/samples/${SAMPLE_ID}/reject`]: {
        body: {
          sample: { id: SAMPLE_ID, version: 2, sampleNo: "SM-2627-000001", status: "REJECTED", rejectReason: "HAEMOLYSED", rejectNote: null, rejectedAt: "2026-12-17T04:45:00.000Z" },
          recollection: { id: uuid("a6"), sampleNo: null, status: "AWAITING_COLLECTION", tests: ["Zq complete blood count"] },
        },
      },
    });
    const { user } = renderApp({ path: "/lab/receive" });
    await user.type(await screen.findByLabelText("Sample number"), "sm-2627-000001{Enter}");
    await user.click(await screen.findByRole("button", { name: "Reject sample SM-2627-000001" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Reject sample" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("combobox", { name: "Reason" }));
    await user.click(await screen.findByRole("option", { name: "Haemolysed" }));
    await waitFor(() => expect(submit.hasAttribute("disabled")).toBe(false));
    await user.click(submit);
    await waitFor(() => expect(api.to("POST", `/lab/samples/${SAMPLE_ID}/reject`)).toHaveLength(1));
    const req = api.to("POST", `/lab/samples/${SAMPLE_ID}/reject`)[0];
    expect(req.body).toEqual({ version: 1, reason: "HAEMOLYSED" });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText("Rejected: haemolysed")).toBeTruthy();
    expect(screen.getByText(/Collect again: the tests are on the Sample collection list/)).toBeTruthy();
  });
});
