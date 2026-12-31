// Scenario 4.7: approving the provisional ranges as they are. The technician proposes the CBC ranges unchanged, the
// pathologist approves, and a CBC released afterwards prints no provisional line (a report released before keeps its
// version, with the line). Imaging: the radiographer proposes a new version of X-ray chest, the radiologist approves the
// waiting Ultrasound abdomen version.
import { expect, navigate, test } from "../support/journey.js";
import { approveOpenRequest, collectFor, findReadyVisit, openInboxRequest, receiveSample } from "../support/p1.js";

const PROVISIONAL_LINE = "Reference ranges are provisional, pending the pathologists' approval";

test("scenario 4.7: the CBC ranges and an imaging version are approved; new reports lose the provisional line", async ({ people }) => {
  const technician = await people.as("kiran.mamgain");
  const pathologist = await people.as("shalini.raturi");

  // Before: a report released from the provisional ranges carries the line.
  await navigate(technician, "Lab worklist");
  await technician.getByRole("tab", { name: "Released today" }).click();
  const oldCbc = technician.getByRole("table", { name: "Released today" }).getByRole("row").filter({ hasText: "Complete blood count" }).first();
  await oldCbc.getByRole("link", { name: /^Open Complete blood count/ }).click();
  await technician.getByRole("link", { name: "Version 1" }).click();
  await expect(technician.getByText(PROVISIONAL_LINE)).toBeVisible();

  // Step 1: propose the ranges unchanged; the note fills in.
  await navigate(technician, "Test setup");
  await technician.getByLabel("Test", { exact: true }).fill("complete blood");
  await technician.getByRole("button", { name: "Search" }).click();
  await technician.getByRole("link", { name: "Open Complete blood count" }).click();
  await expect(technician.getByText("Provisional", { exact: true }).first()).toBeVisible();
  await technician.getByRole("link", { name: "Propose new ranges" }).click();
  await expect(technician.getByRole("heading", { name: "New ranges: Complete blood count" })).toBeVisible();
  await expect(technician.getByLabel("Note for the approver")).toHaveValue("Approve as they are");
  await technician.getByRole("button", { name: "Send ranges for approval" }).click();
  await expect(technician.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();

  // Step 2: the pathologist reads that nothing is changed, and approves.
  await openInboxRequest(pathologist, "Complete blood count");
  await expect(pathologist.getByText("Nothing is changed: approving makes these ranges the approved version as they are.")).toBeVisible();
  await approveOpenRequest(pathologist);

  // Step 3: release a new CBC: collect, receive, enter, verify, release. Its report has no provisional line.
  const phlebotomist = await people.as("suresh.kunwar");
  const patient = await findReadyVisit(phlebotomist, { has: "Complete blood count" });
  const [sampleNo] = await collectFor(phlebotomist, patient.name);
  await receiveSample(technician, sampleNo);
  await navigate(technician, "Lab worklist");
  await technician.getByRole("link", { name: `Open Complete blood count of ${patient.name}` }).click();
  await technician.getByLabel("Result for Haemoglobin").fill("12.5");
  await technician.getByLabel("Result for Total leucocyte count").fill("7.2");
  await technician.getByLabel("Result for Platelet count").fill("250");
  await technician.getByRole("button", { name: "Save results" }).click();
  await expect(technician.getByRole("button", { name: "Verify" })).toBeEnabled();
  await technician.getByRole("button", { name: "Verify" }).click();
  await expect(technician.getByText("Verified by: Kiran Mamgain")).toBeVisible();

  await navigate(pathologist, "Lab worklist");
  await pathologist.getByRole("tab", { name: "Awaiting pathologist" }).click();
  await pathologist.getByRole("link", { name: `Open Complete blood count of ${patient.name}` }).click();
  await pathologist.getByRole("button", { name: "Release" }).click();
  await expect(pathologist.getByText(/Report version 1 is released to the doctor/)).toBeVisible();
  await pathologist.getByRole("link", { name: "Version 1" }).click();
  await expect(pathologist.getByText(patient.name).first()).toBeVisible();
  await expect(pathologist.getByText(PROVISIONAL_LINE)).toHaveCount(0);

  // The old report, already released, keeps the version it was checked against.
  await technician.reload();
  await navigate(technician, "Lab worklist");
  await technician.getByRole("tab", { name: "Released today" }).click();
  await technician.getByRole("table", { name: "Released today" }).getByRole("row").filter({ hasText: "Complete blood count" }).last().getByRole("link", { name: /^Open Complete blood count/ }).click();
  await technician.getByRole("link", { name: "Version 1" }).click();
  await expect(technician.getByText(PROVISIONAL_LINE)).toBeVisible();

  // Step 4: imaging. The radiographer proposes a new version of X-ray chest (a different Preparation text).
  const radiographer = await people.as("hemant.pundir");
  await navigate(radiographer, "Study setup");
  await radiographer.getByLabel("Study", { exact: true }).fill("X-ray chest");
  await radiographer.getByRole("button", { name: "Search" }).click();
  await radiographer.getByRole("link", { name: "Open X-ray chest" }).click();
  await radiographer.getByRole("link", { name: "Propose a new version" }).click();
  await radiographer.getByLabel("Preparation").fill("Remove metal objects and jewellery from the chest area");
  await radiographer.getByRole("button", { name: "Send version for approval" }).click();
  await expect(radiographer.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();

  // The radiologist approves a version someone else proposed: the Ultrasound abdomen version is waiting for her.
  const radiologist = await people.as("ritu.kothiyal");
  await openInboxRequest(radiologist, "Ultrasound abdomen");
  await approveOpenRequest(radiologist);
  // And the radiographer's new X-ray chest version is hers to approve too.
  await openInboxRequest(radiologist, "X-ray chest");
  await approveOpenRequest(radiologist);
});
