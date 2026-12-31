// @vitest-environment jsdom
// The registration form, typed into with user-event against a faked API:
// the keyboard flow, the Idempotency-Key per attempt, the outcomes, and the
// duplicate review.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { patientKeys } from "../patients.keys.js";
import { detail, summary, uuid, UUID_V4 } from "../test-fixtures.js";
import { FRONT_OFFICE, json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";

const SAVED = detail({ id: uuid(21), fullName: "Qwertyu Asdfghj" });
const CREATED = { status: 201, body: { patient: SAVED } };
const LIKELY = { band: "LIKELY", score: 90, reasons: ["same_name", "birth_close", "same_mobile"], patient: summary({ id: uuid(31), fullName: "Qwertyu Asdfghj" }) };
const POSSIBLE = { band: "POSSIBLE", score: 50, reasons: ["similar_name", "same_sex"], patient: summary({ id: uuid(32), fullName: "Qwertyi Asdfghk" }) };
const REVIEW = json(409, { code: "duplicate_review_required", title: "This patient may already be registered: review the possible matches", candidates: [LIKELY, POSSIBLE] });

async function openForm(routes = {}) {
  const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), ...routes });
  const app = renderApp({ path: "/patients/new" });
  const name = await screen.findByLabelText(/^Full name/);
  return { api, name, ...app };
}

const field = (label) => screen.getByLabelText(label);
const posts = (api) => api.to("POST", "/patients");

/** The quickest valid patient: a name, the sex, an age and No mobile. */
async function fillMinimal(user, name = "Qwertyu Asdfghj") {
  await user.type(field(/^Full name/), name);
  await user.click(field("Female (F)"));
  await user.type(field(/^Age or date of birth/), "34");
  await user.click(field("No mobile (Alt+M)"));
}

describe("RegisterPatientPage", () => {
  it("is typed through with Enter, registers with Ctrl+Enter and an Idempotency-Key, and opens the patient to read the UHID back", async () => {
    const { api, name, user, router, queryClient } = await openForm({ "POST /patients": CREATED });
    queryClient.setQueryData(patientKeys.lastSearch, { text: "qwertyu 34", request: {}, result: { data: [], truncated: false } });
    expect(document.activeElement).toBe(name);
    await user.type(name, "  Qwertyu   Asdfghj ");
    expect(name.value).toBe("  Qwertyu   Asdfghj ");

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field("Female (F)")); // the sex radios are one stop
    await user.keyboard("m");
    expect(field("Male (M)").checked).toBe(true);
    await user.keyboard("f");
    expect(field("Female (F)").checked).toBe(true);

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field(/^Age or date of birth/));
    await user.keyboard("34");
    expect(screen.getByText(/^34 years .* born about .* \(estimated\)$/)).toBeTruthy();

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field("Mobile"));
    await user.keyboard("+91 98765 43210");
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field("Relation")); // "No mobile" is skipped
    await user.selectOptions(field("Relation"), "HUSBAND");
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field("Relative's name"));
    await user.keyboard("Zxcvbnm Poiuytr");
    expect(screen.getByText("Shows as: W/o Zxcvbnm Poiuytr")).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field(/^Relative's phone/));
    await user.keyboard("9876500001");
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field(/^Email/));
    await user.keyboard("Patient@Example.COM");
    await user.keyboard("{Enter}248001{Enter}12 Lkjhgf Marg{Enter}Mnbvcx{Enter}opd 42");
    expect(document.activeElement).toBe(field(/^Old hospital number/));

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${SAVED.id}`));

    expect(posts(api)).toHaveLength(1);
    const [sent] = posts(api);
    expect(sent.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent.body).toEqual({
      patient: {
        fullName: "Qwertyu Asdfghj",
        sex: "FEMALE",
        birth: { kind: "AGE", years: 34, months: 0, days: 0 },
        mobile: "9876543210",
        noMobile: false,
        relative: { relation: "HUSBAND", name: "Zxcvbnm Poiuytr" },
        relativePhone: "9876500001",
        email: "patient@example.com",
        addressLine: "12 Lkjhgf Marg",
        cityOrVillage: "Mnbvcx",
        pinCode: "248001",
        legacyMrn: "OPD42",
      },
      duplicateReview: { seen: false, decisions: [] },
    });
    // The new patient is shown from the cache (no second read), with the UHID to read back.
    expect(await screen.findByText("Read the UHID back to the patient.")).toBeTruthy();
    expect(screen.getAllByText(formatUhid(SAVED.uhid)).length).toBeGreaterThan(0);
    expect(api.to("GET", `/patients/${SAVED.id}`)).toHaveLength(0);
    expect(queryClient.getQueryData(patientKeys.detail(SAVED.id))).toEqual(SAVED);
    // A search made before may now miss the new patient: it is marked stale.
    expect(queryClient.getQueryState(patientKeys.lastSearch).isInvalidated).toBe(true);
    // The only navigation state is the flag; nothing typed is in the URL.
    expect(router.state.location.state).toEqual({ justRegistered: true });
    expect(JSON.stringify(router.state.location)).not.toMatch(/qwertyu|98765|zxcvbnm/i);
  });

  it("shows a field's problem when it is left, and on submit sends nothing and focuses the first invalid field", async () => {
    const { api, name, user } = await openForm();
    await user.type(name, "Mr. Ramesh");
    await user.tab();
    expect(await screen.findByText("Leave out titles such as Mr or Smt")).toBeTruthy();

    await user.clear(name);
    await user.type(name, "Qwertyu Asdfghj");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(screen.getByText("Choose the sex")).toBeTruthy();
    expect(screen.getByText("Enter the age or the date of birth")).toBeTruthy();
    expect(screen.getByText("Enter a mobile number or tick 'No mobile'")).toBeTruthy();
    expect(document.activeElement).toBe(field("Female (F)"));
    expect(posts(api)).toHaveLength(0);
  });

  it("checks the rules that need today: a child needs a parent or guardian", async () => {
    const { api, user } = await openForm();
    await user.type(field(/^Full name/), "Qwertyu Asdfghj");
    await user.click(field("Male (M)"));
    await user.type(field(/^Age or date of birth/), "10");
    await user.keyboard("{Alt>}m{/Alt}"); // No mobile
    expect(field("No mobile (Alt+M)").checked).toBe(true);
    expect(field("Mobile").disabled).toBe(true);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("A child needs a parent or guardian")).toBeTruthy();
    expect(document.activeElement).toBe(field("Relation"));
    expect(posts(api)).toHaveLength(0);
  });

  it("refuses an impossible date and a two-digit year", async () => {
    const { user } = await openForm();
    const age = field(/^Age or date of birth/);
    await user.type(age, "31/02/1990");
    await user.tab();
    expect(await screen.findByText(/This date does not exist/)).toBeTruthy();
    await user.clear(age);
    await user.type(age, "12/05/90");
    expect(await screen.findByText(/Write the year with 4 digits/)).toBeTruthy();
  });

  it("network trouble: 'Not sure this was saved'; Retry sends the same key and body once more", async () => {
    const { api, user, router } = await openForm({ "POST /patients": [NETWORK_DOWN, CREATED] });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Not sure this was saved")).toBeTruthy();
    expect(screen.getByText("Retry will not create a second patient.")).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry" });
    await waitFor(() => expect(document.activeElement).toBe(retry));

    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${SAVED.id}`));
    const [first, second] = posts(api);
    expect(posts(api)).toHaveLength(2);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(second.body).toEqual(first.body);
  });

  it("keeps the key when the form is sent again after a failure", async () => {
    const { api, user } = await openForm({ "POST /patients": json(503, { code: "try_again", title: "Busy" }) });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    await screen.findByText("Not sure this was saved");
    await user.type(field(/^PIN code/), "248001");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(posts(api)).toHaveLength(2));
    expect(posts(api)[1].headers["Idempotency-Key"]).toBe(posts(api)[0].headers["Idempotency-Key"]);
  });

  it("409: the review; N then 1 decides; Register as new resends the same key with the decision", async () => {
    const { api, user, router } = await openForm({ "POST /patients": [REVIEW, CREATED] });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(await screen.findByText("This patient may already be registered")).toBeTruthy();
    const card = screen.getByLabelText("Likely match: Qwertyu Asdfghj");
    await waitFor(() => expect(document.activeElement).toBe(card));
    const register = screen.getByRole("button", { name: "Register as new patient" });
    expect(register.disabled).toBe(true);
    expect(screen.getByText("Ask: father's or husband's name?")).toBeTruthy();
    expect(screen.getByText("Also similar (no decision needed)")).toBeTruthy();

    await user.keyboard("n");
    expect(screen.getByText("Different person, because (press 1-5)")).toBeTruthy();
    await user.keyboard("1");
    expect(register.disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(register));

    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${SAVED.id}`));
    const [first, second] = posts(api);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(second.body.patient).toEqual(first.body.patient);
    expect(second.body.duplicateReview).toEqual({
      seen: true,
      decisions: [{ candidateId: LIKELY.patient.id, reason: "DIFFERENT_RELATIVE", note: null }],
    });
  });

  it("a second 409 while the review stays open: focus moves to the new undecided card; the kept decision is resent", async () => {
    // Between the two sends, another counter registered one more likely match.
    const LATER = { band: "LIKELY", score: 85, reasons: ["same_name", "birth_close", "same_relative"], patient: summary({ id: uuid(33), fullName: "Qwertyu Asdfghk" }) };
    const AGAIN = json(409, { code: "duplicate_review_required", title: "Decide for each likely match whether it is the same person", candidates: [LIKELY, LATER, POSSIBLE] });
    const { api, user, router } = await openForm({ "POST /patients": [REVIEW, AGAIN, CREATED] });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    const first = await screen.findByLabelText("Likely match: Qwertyu Asdfghj");
    await waitFor(() => expect(document.activeElement).toBe(first));
    await user.keyboard("n1");
    const register = screen.getByRole("button", { name: "Register as new patient" });
    await waitFor(() => expect(document.activeElement).toBe(register));

    await user.keyboard("{Enter}"); // the modal stays open while this resends
    const later = await screen.findByLabelText("Likely match: Qwertyu Asdfghk");
    await waitFor(() => expect(document.activeElement).toBe(later));
    expect(register.disabled).toBe(true);

    await user.keyboard("n2");
    await waitFor(() => expect(document.activeElement).toBe(register));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${SAVED.id}`));
    const sent = posts(api);
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((c) => c.headers["Idempotency-Key"])).size).toBe(1);
    expect(sent[2].body.duplicateReview).toEqual({
      seen: true,
      decisions: [
        { candidateId: LIKELY.patient.id, reason: "DIFFERENT_RELATIVE", note: null },
        { candidateId: LATER.patient.id, reason: "DIFFERENT_BIRTH_DATE", note: null },
      ],
    });
  });

  it("Other needs a note before Register is allowed", async () => {
    const { user } = await openForm({ "POST /patients": REVIEW });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    const card = await screen.findByLabelText("Likely match: Qwertyu Asdfghj");
    await waitFor(() => expect(document.activeElement).toBe(card));
    await user.keyboard("n5");
    const register = screen.getByRole("button", { name: "Register as new patient" });
    const note = await screen.findByLabelText("Note");
    await waitFor(() => expect(document.activeElement).toBe(note));
    await user.keyboard("ab");
    expect(screen.getByText(/at least 3 characters/)).toBeTruthy();
    expect(register.disabled).toBe(true);
    await user.keyboard("c");
    expect(register.disabled).toBe(false);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(register));
  });

  it("Enter on a likely card opens that patient: same person, and drops the form", async () => {
    const { api, user, router, queryClient } = await openForm({
      "POST /patients": REVIEW,
      [`GET /patients/${LIKELY.patient.id}`]: { body: { patient: detail({ ...LIKELY.patient }) } },
    });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    const card = await screen.findByLabelText("Likely match: Qwertyu Asdfghj");
    await waitFor(() => expect(document.activeElement).toBe(card));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${LIKELY.patient.id}`));
    expect(await screen.findByText("Registration details")).toBeTruthy();
    expect(posts(api)).toHaveLength(1);
    expect(queryClient.getQueryData(patientKeys.draft)).toBeUndefined();
  });

  it("an old hospital number in use offers only Open, or removing the number", async () => {
    const same = { ...LIKELY, band: "SAME_IDENTIFIER", score: 100, reasons: ["same_identifier", "same_name"] };
    const { user } = await openForm({
      "POST /patients": json(409, { code: "identifier_in_use", title: "In use", candidates: [same] }),
    });
    await fillMinimal(user);
    await user.type(field(/^Old hospital number/), "OPD42");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("This old hospital number is already registered")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Register as new patient" }).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Different person/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove the old number from the form" }));
    await waitFor(() => expect(field(/^Old hospital number/).value).toBe(""));
    expect(screen.queryByText("This old hospital number is already registered")).toBeNull();
  });

  it("a reused key: 'Your earlier attempt was already saved', with Open it focused", async () => {
    const { user, router } = await openForm({
      "POST /patients": json(422, { code: "idempotency_key_reused", title: "Used", resourceId: SAVED.id }),
      [`GET /patients/${SAVED.id}`]: { body: { patient: SAVED } },
    });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Your earlier attempt was already saved")).toBeTruthy();
    const open = screen.getByRole("button", { name: "Open it" });
    await waitFor(() => expect(document.activeElement).toBe(open));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${SAVED.id}`));
  });

  it("a server 422 shows on its field and focuses it", async () => {
    const { user } = await openForm({
      "POST /patients": json(422, {
        code: "validation_failed",
        title: "Some fields need attention",
        errors: [{ field: "patient.relative", message: "A child needs a parent or guardian" }],
      }),
    });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("A child needs a parent or guardian")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field("Relation")));
  });

  it("too many lookups: says how long to wait", async () => {
    const { user } = await openForm({ "POST /patients": json(429, { code: "rate_limited", title: "Too many", retryAfterSec: 60 }) });
    await fillMinimal(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Too many lookups in a short time. Wait 1 minute, or ask your supervisor.")).toBeTruthy();
  });

  it("Esc goes back to search keeping the draft; Alt+N brings it back; Alt+N in the form starts blank with a new key", async () => {
    const { api, user, router, queryClient } = await openForm({ "POST /patients": NETWORK_DOWN });
    await fillMinimal(user, "Qwertyu Asdfghj");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await screen.findByText("Not sure this was saved");
    await user.click(field(/^Full name/));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    expect(queryClient.getQueryData(patientKeys.draft)).toMatchObject({ fullName: "Qwertyu Asdfghj", sex: "FEMALE", birthText: "34", noMobile: true });
    // The draft is only in the in-memory cache: not in browser storage, the URL or history.state.
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(JSON.stringify([router.state.location, window.history.state])).not.toMatch(/qwertyu/i);

    await screen.findByLabelText("Search for a patient");
    await user.keyboard("{Alt>}n{/Alt}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients/new"));
    expect((await screen.findByLabelText(/^Full name/)).value).toBe("Qwertyu Asdfghj");
    expect(field("No mobile (Alt+M)").checked).toBe(true);
    await waitFor(() => expect(queryClient.getQueryData(patientKeys.draft)).toBeUndefined()); // read once, then forgotten

    await user.keyboard("{Alt>}n{/Alt}");
    await waitFor(() => expect(field(/^Full name/).value).toBe(""));
    await fillMinimal(user, "Lkjhgfd Poiuytr");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await screen.findByText("Not sure this was saved");
    const [first, second] = posts(api);
    expect(posts(api)).toHaveLength(2);
    expect(second.headers["Idempotency-Key"]).not.toBe(first.headers["Idempotency-Key"]);
  });
});

describe("RegisterPatientPage opened from an appointment's check-in", () => {
  it("goes back to that check-in with the new patient's id once registered (ids only in the state)", async () => {
    const appointmentId = uuid(77);
    const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), "POST /patients": CREATED });
    const app = renderApp({ path: "/" });
    await app.router.navigate("/patients/new", { state: { checkInAppointmentId: appointmentId } });
    await screen.findByLabelText(/^Full name/);
    await fillMinimal(app.user);
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(app.router.state.location.pathname).toBe(`/opd/appointments/${appointmentId}/check-in`));
    expect(app.router.state.location.state).toEqual({ patientId: SAVED.id });
    expect(posts(api)).toHaveLength(1);
  });

  it("ignores a check-in id that is not a UUID and opens the patient as usual", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "POST /patients": CREATED });
    const app = renderApp({ path: "/" });
    await app.router.navigate("/patients/new", { state: { checkInAppointmentId: "../../admin" } });
    await screen.findByLabelText(/^Full name/);
    await fillMinimal(app.user);
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(app.router.state.location.pathname).toBe(`/patients/${SAVED.id}`));
  });
});
