// @vitest-environment jsdom
// The death void Review in the approvals inbox and the Deceased mark on the patient banner and in the registration search (slice 25).
// The Review reads the approval's detail (patient, time of death, recorder, reason); the approvals routes are those of the approvals engine.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { deceasedMark } from "@his/shared/contracts/stay-ends";
import { approvalSummary, HASH } from "../../billing/test-fixtures.js";
import { detail, summary, uuid as patientUuid } from "../../patients/test-fixtures.js";
import { FRONT_OFFICE, me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, PAT, uuid } from "../test-fixtures.js";

const MARK = deceasedMark.parse({ at: "2026-12-20T04:30:00.000Z", date: "2026-12-20", source: "INPATIENT_DEATH" });

describe("the inpatient.death_void Review", () => {
  const id = uuid("a8");
  const payload = {
    endRecordId: uuid("e5"),
    admissionId: ADMISSION_ID,
    admissionNo: "IP-2627-000001", // the real describe() output of death.kind.js: admissionNo, recordedBy { id, name }
    patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName },
    timeOfDeath: "2026-12-20T04:30:00.000Z",
    recordedBy: { id: uuid("a2"), name: "Dr Zqtwo Lmn" },
    proposedBy: { id: uuid("a3"), name: "Dr Other Person" },
    stale: null,
    reason: "Recorded on the wrong patient, the bed was swapped",
  };
  const open = async (status = "PENDING") => {
    mockApi({
      "GET /auth/me": me(["inpatient.death.void.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${id}`]: { body: { request: { payloadHash: HASH, ...approvalSummary({ id, kind: "inpatient.death_void", title: "Death recorded in error", status, detail: payload }) } } },
    });
    renderApp({ path: `/approvals/${id}` });
    await screen.findByRole("heading", { name: "Death recorded in error" });
    await screen.findByText(/Recorded on the wrong patient/);
  };
  it("shows the patient, the time of death, who recorded it and the reason", async () => {
    await open();
    const text = document.body.textContent;
    expect(text).toContain(PAT.fullName);
    expect(text).toContain("IP number IP-2627-000001");
    expect(text).toContain("Dr Zqtwo Lmn");
    expect(text).toContain("Time of death recorded");
    expect(text).toContain("Reason it was recorded in error");
  });
  it("shows no warning about approving once it is decided", async () => {
    await open("APPROVED");
    expect(screen.queryByText(/Approving says the death was recorded in error/)).toBeNull();
  });
});

describe("Deceased on the registration search", () => {
  it("shows the badge with the date of death on a deceased patient's result only", async () => {
    const dead = summary({ id: patientUuid(21), fullName: "Zxcvbn Qwerty", mobileLast4: "1111", deceased: MARK });
    const alive = summary({ id: patientUuid(22), fullName: "Asdfgh Poiuyt", mobileLast4: "2222", deceased: null });
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "POST /patients/search": { body: { data: [dead, alive], truncated: false } } });
    const { user } = renderApp({ path: "/patients" });
    await user.type(await screen.findByLabelText("Search for a patient"), "zxcvbn qwerty 40 f{Enter}");
    const rows = await screen.findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Deceased 20 Dec 2026")).toBeTruthy();
    expect(within(rows[1]).queryByText(/Deceased/)).toBeNull();
  });
});

describe("Deceased on the patient banner", () => {
  it("shows Deceased with the date, and not for a living patient", async () => {
    const p = detail({ id: patientUuid(23), fullName: "Zxcvbn Qwerty", deceased: MARK });
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), [`GET /patients/${p.id}`]: { body: { patient: p } } });
    renderApp({ path: `/patients/${p.id}` });
    const banner = await screen.findByLabelText("Patient");
    expect(within(banner).getByText("Deceased 20 Dec 2026")).toBeTruthy();
  });
  it("shows no badge without the mark", async () => {
    const p = detail({ id: patientUuid(24), fullName: "Asdfgh Poiuyt", deceased: null });
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), [`GET /patients/${p.id}`]: { body: { patient: p } } });
    renderApp({ path: `/patients/${p.id}` });
    const banner = await screen.findByLabelText("Patient");
    expect(within(banner).queryByText(/Deceased/)).toBeNull();
  });
});
