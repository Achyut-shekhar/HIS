// Scenario 4.4: a rejected sample and recollection. The seeded rejected sample shows "Recollect: haemolysed"; a sample
// collected live is received, rejected by the technician with a reason, the doctor's Lab results card says
// "Sample rejected – recollection due", and the phlebotomist collects again (a new sample number).
// The scenario says "for a new order": the journey uses a seeded paid test that is ready to collect (a urine test).
import { expect, navigate, test } from "../support/journey.js";
import { collectFor, findReadyVisit, openFirstVisit, receiveSample } from "../support/p1.js";

const visitCard = (page, patient) => page.locator(`[aria-label="Visit of ${patient}"]`);

test("scenario 4.4: a sample is rejected as haemolysed, the test shows Recollect, and a new sample is collected", async ({ people }) => {
  const phlebotomist = await people.as("suresh.kunwar");
  await navigate(phlebotomist, "Sample collection");
  // The seeded case: a rejected sample is on the list as a recollection.
  const seeded = phlebotomist.locator('[aria-label^="Visit of "]').filter({ hasText: "Recollect: haemolysed" }).filter({ hasText: "Blood glucose, after a meal" });
  await expect(seeded).toHaveCount(1);

  // Step 1: collect live, then receive and reject.
  const patient = await findReadyVisit(phlebotomist, { has: "Urine routine examination", hasNot: ["Complete blood count", "Waiting for payment"] });
  const firstSamples = await collectFor(phlebotomist, patient.name);
  const [firstSample] = firstSamples;
  const technician = await people.as("kiran.mamgain");
  await receiveSample(technician, firstSample);
  await technician.getByRole("button", { name: `Reject sample ${firstSample}` }).click();
  const dialog = technician.getByRole("dialog", { name: `Reject sample ${firstSample}` });
  // The reason is needed; "Other" needs a note.
  await expect(dialog.getByRole("button", { name: "Reject sample" })).toBeDisabled();
  await dialog.getByLabel("Reason").click();
  await technician.getByRole("option", { name: "Other" }).click();
  await expect(dialog.getByText("Say what is wrong with the sample.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Reject sample" })).toBeDisabled();
  await dialog.getByLabel("Reason").click();
  await technician.getByRole("option", { name: "Haemolysed" }).click();
  await dialog.getByRole("button", { name: "Reject sample" }).click();
  await expect(dialog).toHaveCount(0);
  const received = technician.getByRole("table", { name: "Samples received" });
  await expect(received.getByText("Rejected: haemolysed")).toBeVisible();
  await expect(received.getByText("Collect again: the tests are on the Sample collection list.")).toBeVisible();

  // Step 3: in the meantime the doctor's Lab results card says so.
  const doctor = await people.as("anil.joshi");
  await openFirstVisit(doctor, patient.uhid, patient.name);
  await expect(doctor.getByText("Sample rejected – recollection due")).toBeVisible();

  // Step 2: the phlebotomist sees the test as Recollect and collects again: a new sample with its own number.
  await navigate(phlebotomist, "Sample collection");
  await phlebotomist.getByRole("button", { name: "Refresh" }).click(); // the list is read every 30 seconds: Refresh reads it now
  const card = visitCard(phlebotomist, patient.name);
  await expect(card).toContainText("Urine routine examination");
  await expect(card).toContainText("Recollect: haemolysed");
  await card.getByLabel("Name and UHID confirmed with the patient").check();
  await card.getByRole("button", { name: "Collect", exact: true }).click();
  const just = phlebotomist.locator('[aria-label="Just collected"]').filter({ hasText: patient.name });
  await expect(just.locator("strong.his-mono")).toHaveCount(firstSamples.length + 1);
  const numbers = await just.locator("strong.his-mono").allTextContents();
  const fresh = numbers.filter((n) => !firstSamples.includes(n));
  expect(fresh).toHaveLength(1);
  expect(fresh[0]).toMatch(/^SM-\d{4}-\d{6}$/);
  expect(fresh[0]).not.toBe(firstSample);
});
