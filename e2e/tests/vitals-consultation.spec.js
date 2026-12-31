// Clinical Slice 4 E2E journey (docs/decisions/0007-vitals-allergies-and-consultation.md):
// Nurse records out-of-range vitals -> doctor sees flag on My queue, calls in,
// opens consultation, adds allergy & marks reviewed, saves/signs v1, finishes,
// amends with reason and signs v2 -> front office sees no clinical details.
import { expect, test } from "@playwright/test";
import { OPD, USERS } from "../support/data.js";
import { expectOutOfRangeFlags } from "../support/opd-flow.js";
import { headerSearch, logIn, logInElsewhere, navigate, sendFromPage, urlPath, watchAddresses } from "../support/journey.js";

const DOCTOR = USERS.doctor.displayName;
const CONSULTATION = OPD.services.newVisit;

async function startPanelVisit(clerk, patient, panelReference) {
  await clerk.keyboard.press("Alt+KeyS");
  await headerSearch(clerk).fill(patient.mobile);
  await headerSearch(clerk).press("Enter");
  await expect(clerk).toHaveURL(urlPath("/patients"));
  await clerk.getByRole("list", { name: "Patients found" }).getByRole("button", { name: `1. ${patient.fullName}` }).click();
  await expect(clerk).toHaveURL(urlPath("/patients/{id}"));
  const patientUrl = clerk.url();

  await clerk.getByRole("link", { name: "New OPD visit" }).click();
  await clerk.getByLabel("Department").selectOption({ label: OPD.departmentName });
  await clerk.getByLabel("Doctor").selectOption({ label: DOCTOR });
  await clerk.getByRole("radio", { name: "New", exact: true }).check();
  await clerk.getByLabel("Consultation").selectOption({ label: CONSULTATION.name });
  await clerk.getByRole("radio", { name: "Panel", exact: true }).check();
  await clerk.getByLabel("Panel name").selectOption({ label: OPD.panel.name });
  await clerk.getByLabel("Panel reference").fill(panelReference);

  const created = clerk.waitForResponse((r) => r.request().method() === "POST" && urlPath("/api/v1/opd/patients/{id}/visits").test(r.url()));
  await clerk.getByRole("button", { name: "Create visit (Ctrl+Enter)" }).click();
  const res = await created;
  expect(res.status()).toBe(201);
  const { visit } = await res.json();
  await expect(clerk).toHaveURL(urlPath("/opd/visits/{id}"));
  return { visit, patientUrl, visitUrl: clerk.url() };
}

test.describe("Vitals, allergies and consultation note", () => {
  test("nurse records out-of-range vitals, doctor consults/signs/finishes/amends, front office sees no clinical data", async ({ browser }, testInfo) => {
    const p = OPD.patients.clinical[testInfo.repeatEachIndex % OPD.patients.clinical.length];
    const clerk = await browser.newPage();
    const clerkAddresses = watchAddresses(clerk, [p.fullName, p.mobile, "Penicillin", "Anaphylaxis", "AcuteViralMarker"]);

    await logIn(clerk, USERS.clerk);
    const { visit, patientUrl, visitUrl } = await startPanelVisit(clerk, p, `CLIN-${testInfo.repeatEachIndex + 1}`);
    const tokenNo = visit.token.no;

    // 1. OPD Nurse records out-of-range vitals (101.0 F -> 38.3 C, Pulse 112 HIGH, BMI 24.2).
    const nurse = await logInElsewhere(browser, USERS.nurse);
    const nurseAddresses = watchAddresses(nurse, [p.fullName, "Penicillin"]);
    await navigate(nurse, "Vitals");
    await expect(nurse).toHaveURL(urlPath("/opd/vitals"));
    const wlRow = nurse.getByRole("row").filter({ hasText: p.fullName });
    await expect(wlRow).toBeVisible();
    await wlRow.getByRole("link", { name: "Record vitals" }).click();
    await expect(nurse).toHaveURL(urlPath("/opd/visits/{id}/vitals"));

    await nurse.getByRole("textbox", { name: /^Height/i }).fill("170");
    await nurse.getByRole("textbox", { name: /^Weight/i }).fill("70");
    await nurse.getByRole("textbox", { name: /^Systolic/i }).fill("120");
    await nurse.getByRole("textbox", { name: /^Diastolic/i }).fill("80");
    await nurse.getByRole("textbox", { name: /^Pulse/i }).fill("112");
    await nurse.getByRole("button", { name: "°F" }).click();
    await nurse.getByRole("textbox", { name: /^Temperature/i }).fill("101.0");
    await nurse.getByRole("textbox", { name: /^SpO2/i }).fill("98");
    await nurse.getByRole("button", { name: /Save vitals/i }).click();

    await expectOutOfRangeFlags(nurse);
    nurseAddresses.check("after recording vitals");

    // 2. Doctor sees Out of range flag on My queue, calls in, opens consultation.
    const doctor = await logInElsewhere(browser, USERS.doctor);
    const doctorAddresses = watchAddresses(doctor, [p.fullName, "Penicillin", "AcuteViralMarker", "Added hydration precaution"]);
    await navigate(doctor, "My queue");
    const waitRow = doctor.getByRole("table", { name: "Waiting", exact: true }).getByRole("row").filter({ hasText: p.fullName });
    await expect(waitRow).toContainText("Out of range");
    await waitRow.getByRole("button", { name: `Call in token ${tokenNo}`, exact: true }).click();

    const withYou = doctor.getByRole("table", { name: "With you", exact: true }).getByRole("row").filter({ hasText: p.fullName });
    await withYou.getByRole("link", { name: "Consultation" }).click();
    await expect(doctor).toHaveURL(urlPath("/opd/visits/{id}/consultation"));
    await expect(doctor.getByText(/38\.3/)).toBeVisible();

    // Premature Finish is refused until note is signed.
    await doctor.getByRole("button", { name: "Finish visit" }).click();
    await expect(doctor.getByRole("alert")).toContainText("Write and sign the consultation note before finishing the visit.");

    // Add allergy + check PatientBanner + Mark reviewed.
    await doctor.getByRole("button", { name: "Add allergy" }).click();
    const allergyDialog = doctor.getByRole("dialog");
    await allergyDialog.getByLabel(/Substance/i).fill("Penicillin");
    await allergyDialog.getByLabel(/Reaction/i).fill("Hives");
    await allergyDialog.getByLabel("Severe").check();
    await allergyDialog.getByRole("button", { name: "Add allergy" }).click();
    await expect(allergyDialog).toHaveCount(0);
    await expect(doctor.getByLabel("Patient", { exact: true })).toContainText("Penicillin");

    await doctor.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(doctor.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();

    // Write consultation note, search ICD-10, add Principal diagnosis, sign v1, finish visit.
    await doctor.getByLabel("Complaints").fill("Fever for 2 days");
    await doctor.getByLabel("Examination").fill("Throat congested");
    await doctor.getByLabel("Advice").fill("Warm saline gargles");
    await doctor.getByLabel("Search ICD-10 diagnoses").fill("J06");
    await doctor.getByRole("list", { name: "ICD-10 search results" }).getByRole("button", { name: "Add" }).first().click();
    await doctor.getByLabel("Qualifier for J06.9").fill("AcuteViralMarker");

    await doctor.getByRole("button", { name: "Sign note" }).click();
    await expect(doctor.getByRole("button", { name: "Amend note" })).toBeVisible();
    await expect(doctor.getByText("Version 1", { exact: true })).toBeVisible();
    // Slice 7 (decision 0010): a visit is finished only after its outcome is saved.
    const outcomePanel = doctor.getByLabel("Outcome", { exact: true });
    await outcomePanel.getByRole("radio", { name: "No follow-up needed" }).check();
    await outcomePanel.getByRole("button", { name: "Save outcome" }).click();
    await expect(outcomePanel.getByText("Outcome saved", { exact: true })).toBeVisible();

    await doctor.getByRole("button", { name: "Finish visit" }).click();
    await expect(doctor.getByText("Finished", { exact: true })).toBeVisible();

    // Amend after finish and sign v2 with amendment reason; v1 remains in history.
    await doctor.getByRole("button", { name: "Amend note" }).click();
    await doctor.getByLabel("Advice").fill("Warm saline gargles and extra fluids");
    await doctor.getByRole("button", { name: "Sign version 2" }).click();
    const amendDialog = doctor.getByRole("dialog");
    await amendDialog.getByLabel(/Why is the note amended/i).fill("Added hydration precaution");
    await amendDialog.getByRole("button", { name: "Sign version 2" }).click();
    await expect(amendDialog).toHaveCount(0);
    await expect(doctor.getByText("Version 2", { exact: true })).toBeVisible();
    doctorAddresses.check("after consultation and amendment");

    // 3. Front office sees neither allergies, vitals, nor consultation note.
    await clerk.goto(patientUrl);
    await expect(clerk.getByLabel("Patient", { exact: true })).toContainText(p.fullName);
    await expect(clerk.getByLabel("Patient", { exact: true })).not.toContainText("Penicillin");
    await expect(clerk.getByRole("main")).not.toContainText("Penicillin");
    await expect(clerk.getByRole("main")).not.toContainText("Out of range");
    await clerk.goto(visitUrl);
    await expect(clerk.getByRole("heading", { name: "OPD visit", exact: true })).toBeVisible();
    await expect(clerk.getByRole("main")).not.toContainText("38.3");
    await expect(clerk.getByLabel("Patient", { exact: true })).not.toContainText("Penicillin");
    for (const hidden of ["J06.9", "Out of range", "Fever for 2 days", "Throat congested", "Warm saline", "Added hydration precaution", "Pulse"]) {
      await expect(clerk.getByRole("main")).not.toContainText(hidden);
    }
    // The server, not only the screen, withholds it: the clerk's hand-made requests are refused.
    const visitId = new URL(visitUrl).pathname.split("/").at(-1);
    const patientId = new URL(patientUrl).pathname.split("/").at(-1);
    for (const path of [`/opd/visits/${visitId}/vitals`, `/opd/visits/${visitId}/note`, `/opd/visits/${visitId}/prescriptions`, `/patients/${patientId}/allergies`]) {
      expect((await sendFromPage(clerk, "GET", path)).status, `the clerk reading ${path.replace(/[0-9a-f-]{36}/g, "{id}")}`).toBe(403);
    }
    clerkAddresses.check("at the end");

    await nurse.context().close();
    await doctor.context().close();
    await clerk.close();
  });
});
