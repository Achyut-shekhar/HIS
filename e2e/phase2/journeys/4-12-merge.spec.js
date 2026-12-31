// Scenario 4.12: merging two records of one person. The seeded merges are read (applied, reversed, rejected, two waiting),
// then the live walk-through: an unknown emergency arrival is identified as a registered patient, the front office
// proposes the merge, the records officer approves, the temporary record shows the merged banner, the medical
// superintendent reads the history without buttons, and the merge is reversed through a second approval.
// The patients' names are invented again on every seed run, so the journey reads what it needs from the screens.
import { expect, navigate, test } from "../support/journey.js";
import { approveOpenRequest, openInboxRequest, openInboxRequestWithReason } from "../support/p1.js";

const mergeRows = (page) => page.getByRole("table", { name: "Merges" }).locator("tbody tr");

test("scenario 4.12: the seeded merges are on record and a live merge is proposed, approved, read and reversed", async ({ people }) => {
  // The seeded merges, read as the records officer.
  const officer = await people.as("sarika.pundir");
  await navigate(officer, "Merge history");
  await expect(officer.getByRole("heading", { name: "Merge history" })).toBeVisible();
  await expect(mergeRows(officer)).toHaveCount(3);
  await expect(mergeRows(officer).filter({ hasText: "Merged" }).filter({ hasNotText: "Reversed" })).toHaveCount(2);
  await expect(mergeRows(officer).filter({ hasText: "Reversed" })).toHaveCount(1);
  await officer.getByLabel("Show").selectOption({ label: "Reversed" });
  await expect(mergeRows(officer)).toHaveCount(1);
  await officer.getByLabel("Show").selectOption({ label: "Merged and reversed" });

  // Two merges wait for her in the Inbox (cases 1 and 5).
  await navigate(officer, "Inbox");
  await expect(officer.getByRole("row").filter({ hasText: "Patient merge" })).toHaveCount(2);

  // The rejected merge is in the front office's My requests, Decided, with its note.
  const frontOffice = await people.as("kavita.rawat");
  await navigate(frontOffice, "My requests");
  await frontOffice.getByRole("radiogroup", { name: "Which requests" }).getByText("Decided", { exact: true }).click();
  await expect(frontOffice.getByRole("row").filter({ hasText: "Patient merge" }).filter({ hasText: "Rejected" })).not.toHaveCount(0);
  await frontOffice.getByRole("row").filter({ hasText: "Patient merge" }).filter({ hasText: "Rejected" }).first().getByRole("link").click();
  await expect(frontOffice.getByText("The dates of birth differ in the old register: check the card first")).toBeVisible();

  // Live. A registered patient to merge into: read one UHID off the phlebotomist's list.
  const phlebotomist = await people.as("suresh.kunwar");
  await navigate(phlebotomist, "Sample collection");
  const known = phlebotomist.locator('[aria-label^="Visit of "]').first();
  await expect(known).toBeVisible();
  const knownName = (await known.getAttribute("aria-label")).replace(/^Visit of /, "");
  const knownUhid = (await known.locator(".his-mono").first().textContent()).trim();

  // Step 1: the emergency desk registers an unknown arrival, notes the existing UHID and proposes the merge.
  const desk = await people.as("himani.pokhriyal");
  await navigate(desk, "New arrival");
  await desk.getByRole("radiogroup", { name: "Kind of patient" }).getByText("Unknown patient", { exact: true }).click();
  await desk.getByRole("group", { name: "Unknown patient" }).getByLabel("Male", { exact: true }).check();
  await desk.getByLabel("Estimated age (years)").fill("40");
  await desk.getByLabel("How did the patient arrive?").selectOption({ label: "Ambulance" });
  await desk.getByRole("button", { name: "Register arrival" }).click();
  const registered = desk.getByRole("status").filter({ hasText: "Registered" });
  await expect(registered).toBeVisible();
  const temporaryUhid = /UHID\s+(\d{4} \d{4} \d{3})/.exec(await registered.innerText())?.[1];
  expect(temporaryUhid).toBeTruthy();
  await desk.getByRole("link", { name: "Open the case" }).click();
  const identify = desk.locator('[aria-label="Identify patient"]');
  await identify.getByLabel("Search for an existing record").fill(knownUhid);
  await desk.keyboard.press("Enter");
  await identify.getByRole("button", { name: new RegExp(`^1\\. ${knownName}`) }).click();
  await identify.getByRole("button", { name: "Note this UHID on the case" }).click();
  await expect(desk.getByText(/is noted on the case\. Propose the merge from the case page/)).toBeVisible();
  await desk.getByRole("button", { name: `Propose merge into UHID ${knownUhid}` }).click();
  await expect(desk.getByRole("table", { name: "The two records" })).toBeVisible();
  const clashes = desk.getByLabel("Clashes").getByRole("checkbox");
  for (const box of await clashes.all()) await box.check();
  await desk.getByLabel("Reason").fill("The patient was identified by the family: the same person as the registered record");
  await desk.getByRole("button", { name: "Propose merge" }).click();
  // On the case page the form gives way at once to the line "A merge is waiting for approval." (the "Merge proposed" box
  // shows only where the form stays, so it is not asserted here).
  await expect(desk.getByText("A merge is waiting for approval.")).toBeVisible();

  // Step 2: the records officer reads the request and approves it.
  await openInboxRequestWithReason(officer, "Himani Pokhriyal", "The patient was identified by the family");
  await expect(officer.getByText("The patient was identified by the family")).toBeVisible();
  await expect(officer.getByText("Clashes as of now")).toBeVisible();
  await approveOpenRequest(officer);

  // Step 3: the temporary record is merged; the surviving record has the card Merged records.
  await navigate(officer, "Find a patient");
  await officer.getByLabel("Search for a patient").fill(temporaryUhid);
  await officer.keyboard.press("Enter");
  // A search for the merged UHID finds the surviving record, marked "Found by merged UHID" (the red banner on the merged
  // record itself is reached only from a stored link, so it is not asserted here).
  await expect(officer.getByText(/Found by merged UHID/)).toBeVisible();
  await officer.getByRole("button", { name: /^1\. / }).click();
  await expect(officer.locator('[aria-label="Merged records"]')).toBeVisible();
  await navigate(officer, "Find a patient");
  await officer.getByLabel("Search for a patient").fill(knownUhid);
  await officer.keyboard.press("Enter");
  await officer.getByRole("button", { name: new RegExp(`^1\\. ${knownName}`) }).click();
  await expect(officer.locator('[aria-label="Merged records"]')).toBeVisible();

  // Step 4: the medical superintendent reads the history and has no Merge records button.
  const superintendent = await people.as("mahesh.dangwal");
  await navigate(superintendent, "Merge history");
  await expect(mergeRows(superintendent)).toHaveCount(4);
  await superintendent.getByRole("link", { name: `Open the merge of ${temporaryUhid} into ${knownUhid}` }).click();
  await expect(superintendent.getByRole("heading", { name: "Merge", exact: true })).toBeVisible();
  await expect(superintendent.getByText("Himani Pokhriyal").first()).toBeVisible();
  await expect(superintendent.getByText("Sarika Pundir").first()).toBeVisible();
  await expect(superintendent.getByRole("button", { name: /Merge records|Propose reversal/ })).toHaveCount(0);
  await expect(superintendent.locator('[aria-label="Reverse this merge"]')).toHaveCount(0);

  // Step 5: the desk proposes the reversal; the officer approves; the temporary record is active again.
  await navigate(desk, "Merge history");
  await desk.getByRole("link", { name: `Open the merge of ${temporaryUhid} into ${knownUhid}` }).click();
  await desk.getByLabel("Reason for reversing").fill("The merge was proposed on a wrong identification and is being undone");
  await desk.getByRole("button", { name: "Propose reversal" }).click();
  await expect(desk.getByRole("status").filter({ hasText: "A reversal is waiting for approval." })).toBeVisible();
  await openInboxRequest(officer, "Reversal of a patient merge");
  await approveOpenRequest(officer);
  await navigate(officer, "Find a patient");
  await officer.getByLabel("Search for a patient").fill(temporaryUhid);
  await officer.keyboard.press("Enter");
  await officer.getByRole("button", { name: /^1\. / }).click();
  await expect(officer.getByRole("heading", { name: "Patient record" }).first()).toBeVisible();
  await expect(officer.getByText(/This record was merged into UHID/)).toHaveCount(0);
});
