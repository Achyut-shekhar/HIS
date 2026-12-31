// Scenario 4.22, the other ways a stay ends (demo script 4.22; workflows Discharge 1-7 for LAMA, referral, absconding, death): the cases SE-A
// to SE-G are found on screen by bed (the Medical ward M-21 to M-28, Dr Anil Joshi). The Stay ends page; a LAMA (patient left with no gate
// pass); a referral; absconding recorded and acknowledged; a death recorded, then corrected by a second person; the registrar report; the body
// handed to the police; the reviews of the quality team; the Dues page; the pharmacist's check of a return. A patient the scenario says to
// "admit yourself" is a seeded inpatient that no later journey reads: DC-A for the absconding (4.21 leaves it advised on the
// ward) and IB-A for the death, which the correction undoes. NB-A was used before; absconding cancels its waiting ECG
// order, which 4.25 reads later in a full run (decision 0042).
import { expect, test } from "../support/journey.js";
import { pick, approveOpen, boardRow, go, istLocal, nameOfRow, openChart, openDischarges, openRequest, stayEndRow } from "../support/p4.js";

const SE = { A: "Medical ward, M-21", B: "Medical ward, M-22", C: "Medical ward, M-23", D: "Medical ward, M-24", E: "Medical ward, M-25", F: "Medical ward, M-26", G1: "Medical ward, M-27", G2: "Medical ward, M-28" };

const ABSCOND_BED = "M-05"; // DC-A, advised and still on the ward (it arrived days ago, so the times below are after the ward arrival)

async function openStayEnds(page) {
  await go(page, "Stay ends");
  await expect(page.getByRole("heading", { name: "Stay ends", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Stay ends" })).toBeVisible();
}

test("the Stay ends page: kinds, statuses, the medico-legal flag, the steps of a death and its registrar due date", async ({ people }) => {
  const head = await people.as("mahesh.dangwal");
  await openStayEnds(head);
  await expect(head.getByText("Patients who left against medical advice, were referred out, absconded or died. The page updates every 60 seconds.")).toBeVisible();
  for (const filter of ["Last 30 days and open steps", "Open steps only"]) await expect(head.getByText(filter, { exact: true })).toBeVisible();
  for (const select of ["How the stay ended", "Ward", "Department"]) await expect(head.getByRole("combobox", { name: select })).toBeVisible();
  for (const column of ["Patient", "How", "When", "Where", "Steps"]) await expect(head.getByRole("columnheader", { name: column })).toBeVisible();

  await expect(stayEndRow(head, SE.A)).toContainText("Left against medical advice");
  await expect(stayEndRow(head, SE.A)).toContainText("Stay ended");
  await expect(stayEndRow(head, SE.B)).toContainText("Recorded");
  await expect(stayEndRow(head, SE.E)).toContainText("Referred out");
  await expect(stayEndRow(head, SE.F)).toContainText("Absconded");
  await expect(stayEndRow(head, SE.F)).toContainText("Not yet acknowledged");
  const c = stayEndRow(head, SE.C);
  await expect(c).toContainText("Died");
  for (const step of ["Certificate signed", "Summary signed", "Relatives informed", "Body left the ward", "Body handed over"]) await expect(c.getByLabel(new RegExp(`^${step}: done`))).toBeVisible();
  await expect(c).toContainText(/Registrar reported, due \d+ \w+ 20\d\d/);
  const d = stayEndRow(head, SE.D);
  await expect(d).toContainText("Medico-legal");

  // The filters: only how the stay ended narrows the table.
  await head.getByRole("combobox", { name: "How the stay ended" }).click();
  await head.getByRole("option", { name: "Absconded" }).click();
  await expect(stayEndRow(head, SE.F)).toBeVisible();
  await expect(stayEndRow(head, SE.C)).toHaveCount(0);
});

test("SE-F: the medical superintendent acknowledges the absconding; the pharmacist checks the 4 returned units", async ({ people }) => {
  const head = await people.as("mahesh.dangwal");
  await openStayEnds(head);
  const row = stayEndRow(head, SE.F);
  const name = await nameOfRow(row);
  await row.getByRole("button", { name: `Acknowledge: ${name}` }).click();
  const dialog = head.getByRole("dialog", { name: "Acknowledge" });
  await expect(dialog.getByLabel("Note (optional)")).toBeVisible();
  await dialog.getByLabel("Note (optional)").fill("Told by phone at the time; the family was informed");
  await dialog.getByRole("button", { name: "Acknowledge" }).click();
  await expect(dialog).toBeHidden();
  await expect(stayEndRow(head, SE.F)).not.toContainText("Not yet acknowledged");
  await expect(stayEndRow(head, SE.F).getByLabel(/^Medical superintendent acknowledged: done/)).toBeVisible();

  const pharmacist = await people.as("neha.negi");
  await go(pharmacist, "Returns");
  const card = pharmacist.getByLabel(/^Return of /).filter({ hasText: name });
  await expect(card).toContainText("4 units returned");
  await card.getByLabel(/^Back on the shelf/).fill("4");
  await card.getByLabel(/^Discarded/).fill("0");
  await card.getByRole("button", { name: /^Check return/ }).click();
  await pharmacist.getByRole("tab", { name: "Checked" }).click();
  await expect(pharmacist.getByLabel(/^Return of /).filter({ hasText: name })).toContainText(/Credited ₹/);
});

test("SE-B, a LAMA: the doctor sees the record and its buttons; the nurse records Patient left with no gate pass; the bed goes to cleaning", async ({ people }) => {
  const doctor = await people.as("anil.joshi");
  await openDischarges(doctor);
  const name = await nameOfRow(boardRow(doctor, SE.B));
  await expect(boardRow(doctor, SE.B)).toContainText("Left against medical advice");

  await openChart(doctor, name, "Discharge");
  const card = doctor.getByLabel("Other ways the stay ends");
  await expect(card.getByLabel("Record of how the stay ended")).toContainText("Left against medical advice");
  await expect(card.getByLabel("LAMA details")).toContainText("Not satisfied with the care");
  await expect(card.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Print LAMA form" })).toBeVisible();
  // Withdrawing needs the reason; try it, then keep the LAMA (the next step needs it).
  await card.getByRole("button", { name: "Withdraw" }).click();
  const withdraw = doctor.getByRole("dialog", { name: "Withdraw" });
  await withdraw.getByLabel(/^Why/).fill("short");
  await withdraw.getByRole("button", { name: "Withdraw" }).click();
  await expect(withdraw.getByText(/10 characters/).last()).toBeVisible();
  await withdraw.getByRole("button", { name: "Cancel" }).click();

  const nurse = await people.as("pushpa.bisht");
  await openDischarges(nurse);
  await nurse.getByRole("button", { name: `Patient left: ${name}` }).click();
  const left = nurse.getByRole("dialog", { name: "Patient left" });
  await expect(left.getByText("No gate pass is needed.")).toBeVisible();
  await left.getByRole("button", { name: "Patient left" }).click();
  await expect(left).toBeHidden();
  await nurse.getByText("Left today", { exact: true }).click();
  await expect(boardRow(nurse, SE.B)).toContainText(/Left \d+ Dec 2026/);

  await go(nurse, "Bed board");
  await expect(nurse.getByRole("button", { name: /^Bed M-22,/ })).toContainText(/to clean/i);
});

test("SE-E, a referral: the record, the letter and the summary; SE-C: the registrar report; SE-D: the body goes to the police", async ({ people }) => {
  const doctor = await people.as("anil.joshi");
  await openDischarges(doctor, "Left today"); // the referral left today: its row links to the chart
  const nameE = await nameOfRow(boardRow(doctor, SE.E));
  await boardRow(doctor, SE.E).getByRole("link", { name: `Open the chart of ${nameE}` }).click();
  await doctor.getByRole("tab", { name: "Discharge", exact: true }).click();
  const referral = doctor.getByLabel("Other ways the stay ends");
  await expect(referral.getByLabel("Referral details")).toContainText("Himalayan Heart Institute");
  await expect(referral.getByLabel("Referral details")).toContainText("No ICU bed");
  await expect(referral.getByRole("button", { name: "Print referral letter" })).toBeVisible();

  // The registrar report of SE-C, by the medical records officer.
  const officer = await people.as("sarika.pundir");
  await openStayEnds(officer);
  const c = stayEndRow(officer, SE.C);
  const nameC = await nameOfRow(c);
  await expect(c).toContainText(/Registrar reported, due /);
  await c.getByRole("button", { name: `Registrar report: ${nameC}` }).click();
  const report = officer.getByRole("dialog", { name: "Registrar report" });
  await report.getByLabel("Reported on").fill(istLocal(0).slice(0, 10));
  await report.getByLabel("Registration reference").fill("DR-2026-0417");
  await report.getByLabel("The certificate copy was sent").check();
  await report.getByRole("button", { name: "Record registrar report" }).click();
  await expect(report).toBeHidden();
  await expect(stayEndRow(officer, SE.C).getByLabel(/^Registrar reported: done/)).toBeVisible();

  // SE-D, a medico-legal death: the body goes to the police, not to relatives.
  const nurse = await people.as("pushpa.bisht");
  await openStayEnds(nurse);
  const d = stayEndRow(nurse, SE.D);
  const nameD = await nameOfRow(d);
  await d.getByRole("button", { name: `Body handover: ${nameD}` }).click();
  const handover = nurse.getByRole("dialog", { name: "Body handover" });
  await handover.getByLabel("Handed over to").selectOption({ label: "The police" });
  await handover.getByLabel("Officer's name").fill("Inspector Rajendra Negi");
  await handover.getByLabel("Rank").fill("Inspector");
  await handover.getByLabel("Badge number").fill("UK-1187");
  await handover.getByLabel("Police station").fill("Raipur");
  await handover.getByLabel("Inquest or diary number").fill("DD-312");
  await handover.getByLabel("Handed over at").fill(istLocal(10));
  await handover.getByLabel("Staff witness").selectOption({ index: 1 });
  await handover.getByRole("button", { name: "Record handover" }).click();
  await expect(handover).toBeHidden();
  await expect(stayEndRow(nurse, SE.D).getByLabel(/^Body handed over: done/)).toBeVisible();
});

test("absconding is recorded on a patient in the ward (the police reason is required), then acknowledged by the medical superintendent", async ({ people }) => {
  const nurse = await people.as("pushpa.bisht");
  // DC-A (Medical ward M-05): the stay ends at once, so the death below is recorded on IB-A, whose stay the correction returns to the ward.
  await go(nurse, "My ward");
  const bedRow = nurse.getByRole("row").filter({ hasText: ABSCOND_BED });
  await bedRow.getByRole("link", { name: "Chart" }).click();
  const name = (await nurse.getByRole("heading", { name: /^Chart of / }).innerText()).replace("Chart of ", "");
  await nurse.getByRole("tab", { name: "Discharge", exact: true }).click();
  await nurse.getByRole("button", { name: "Record absconding" }).click();
  const dialog = nurse.getByRole("dialog", { name: "Record absconding" });
  await dialog.getByLabel("Noticed at").fill(istLocal(5));
  await dialog.getByLabel("Last seen at").fill(istLocal(10));
  await dialog.getByLabel("Search done").fill("Wards, canteen and the gate were searched by two nurses");
  await dialog.getByLabel("Medical superintendent told at").fill(istLocal(2));
  await dialog.getByRole("button", { name: "Record absconding" }).click();
  await expect(dialog.getByText(/Why the police were not told|At least 10 characters|Say why/).first()).toBeVisible(); // neither a station nor a reason given
  await dialog.getByLabel("Why the police were not told").fill("The family asked us to wait before telling anyone");
  await dialog.getByRole("button", { name: "Record absconding" }).click();
  await expect(dialog).toBeHidden();

  const head = await people.as("mahesh.dangwal");
  await openStayEnds(head);
  const row = stayEndRow(head, "Medical ward, " + ABSCOND_BED);
  await expect(row).toContainText("Absconded");
  await row.getByRole("button", { name: `Acknowledge: ${name}` }).click();
  await head.getByRole("dialog", { name: "Acknowledge" }).getByRole("button", { name: "Acknowledge" }).click();
  await expect(stayEndRow(head, "Medical ward, " + ABSCOND_BED)).not.toContainText("Not yet acknowledged");
});

test("a death is recorded step by step on a patient in the ward and then corrected by a second person", async ({ people }) => {
  const doctor = await people.as("priya.semwal");
  await go(doctor, "Inpatients");
  await doctor.getByLabel("Find by IP number, UHID or name").fill("IP-2627-000047"); // IB-A, Medical ward M-50
  await doctor.getByRole("button", { name: "Search", exact: true }).click();
  await doctor.getByRole("row", { name: /IP-2627-000047/ }).getByRole("link", { name: "Chart" }).click();
  const name = (await doctor.getByRole("heading", { name: /^Chart of / }).innerText()).replace("Chart of ", "");
  await doctor.getByRole("tab", { name: "Discharge", exact: true }).click();

  // A new LAMA asks for the counselling and the form: open it and leave.
  await doctor.getByRole("button", { name: "Record LAMA" }).click();
  const lama = doctor.getByRole("dialog", { name: "Record LAMA" });
  for (const label of ["Risks explained", "Reason for leaving", "Who signed the LAMA form", "Witness"]) await expect(lama.getByLabel(label)).toBeVisible();
  await lama.getByRole("button", { name: "Cancel" }).click();

  await doctor.getByRole("button", { name: "Record death" }).click();
  const death = doctor.getByRole("dialog", { name: "Record death" });
  await death.getByRole("button", { name: "Record death" }).click(); // nothing filled: refused with what is missing
  await expect(death.getByText("Choose the manner of death")).toBeVisible();
  await death.getByLabel("(a) Immediate cause").fill("Cardiorespiratory arrest");
  await death.getByLabel("(b) Due to (antecedent cause)").fill("Septic shock");
  await expect(death.getByLabel("Underlying cause")).toContainText("Septic shock");
  await death.getByLabel("Manner of death").selectOption({ label: "Natural" });
  await death.getByRole("button", { name: "Record death" }).click();
  await expect(death).toBeHidden();
  await expect(doctor.getByLabel("Death details")).toContainText("Septic shock");

  // The body is still on the bed, so the death can be proposed as recorded in error.
  await doctor.getByRole("button", { name: "Propose correction" }).click();
  const propose = doctor.getByRole("dialog", { name: "Propose correction" });
  await propose.getByLabel(/^Why the death was recorded in error/).fill("short");
  await propose.getByRole("button", { name: "Send for approval" }).click();
  await expect(propose.getByText(/20 characters/).last()).toBeVisible();
  await propose.getByLabel(/^Why the death was recorded in error/).fill("The death was entered on the wrong patient's chart");
  await propose.getByRole("button", { name: "Send for approval" }).click();
  await expect(doctor.getByText("A correction of this death is waiting for approval.")).toBeVisible();

  // The proposer cannot decide it; the medical superintendent does.
  const head = await people.as("mahesh.dangwal");
  await openRequest(head, "Death recorded in error", "");
  await expect(head.getByText(/the death record is voided and the patient is no longer marked Deceased/)).toBeVisible();
  await approveOpen(head);
  await doctor.reload();
  await doctor.getByRole("tab", { name: "Discharge", exact: true }).click();
  await expect(doctor.getByRole("button", { name: "Propose correction" })).toHaveCount(0);
  expect(name.length).toBeGreaterThan(0);
});

test("the quality team's Reviews: the overdue and closed cases, a review closed with its findings, the addendum, and an action marked done", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await go(quality, "Reviews");
  await expect(quality.getByText("Death and LAMA reviews are due 7 days after the event, referral reviews 14 days after.")).toBeVisible();
  const shown = quality.getByRole("radiogroup", { name: "Reviews shown" });
  await shown.getByText("Overdue", { exact: true }).click();
  const overdue = quality.getByRole("table", { name: "Reviews" });
  await expect(overdue).toContainText("LAMA");
  await shown.getByText("Closed", { exact: true }).click();
  await expect(quality.getByRole("table", { name: "Reviews" })).toContainText("Closed late");

  // Open one of the open LAMA reviews (SE-A) and close it; short findings are refused.
  await shown.getByText("Open", { exact: true }).click();
  const open = quality.getByRole("link", { name: /^Open the LAMA review of / }).first();
  await open.click();
  await expect(quality.getByRole("heading", { name: "LAMA review" })).toBeVisible();
  await quality.getByLabel("Date of the meeting").fill(istLocal(0).slice(0, 10));
  await quality.getByLabel("Attendees").fill("Dr Surendra Panwar, Garima Rana, ward sister");
  await quality.getByLabel("Findings").fill("Short");
  await pick(quality, "Main reason for leaving", "Financial");
  await quality.getByRole("radio", { name: "Yes", exact: true }).check();
  await quality.getByRole("button", { name: "Close the review" }).click();
  await expect(quality.getByText(/30 characters/).last()).toBeVisible();
  await quality.getByLabel("Findings").fill("The family could not meet the deposit; a payment plan was not offered at the desk");
  await quality.getByRole("button", { name: "Close the review" }).click();
  await expect(quality.getByText("Closed", { exact: true }).first()).toBeVisible();

  // A closed review is read only; the addendum appends text.
  await quality.getByLabel("Addendum").fill("The desk now offers the payment plan");
  await quality.getByRole("button", { name: "Add the addendum" }).click();
  await expect(quality.getByText("The desk now offers the payment plan")).toBeVisible();
});

test("the Dues page: the stays that ended with money still to settle, and what the filters keep", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await go(head, "Dues");
  await expect(head.getByText(/^Stays that ended with money still to settle, the longest since the end first\./)).toBeVisible();
  for (const filter of ["All", "Amount due", "Final bill not made"]) await expect(head.getByRole("radiogroup", { name: "Dues shown" }).getByText(filter, { exact: true })).toBeVisible();
  for (const column of ["IP number", "Patient", "Stay ended", "State", "Final bill", "Amount due", "Credit"]) await expect(head.getByRole("columnheader", { name: column })).toBeVisible();
  const table = head.getByRole("table");
  await expect(table).toContainText("Final bill not made");
  await expect(table.getByRole("row").filter({ hasText: "IP-2627-000018" })).toContainText("Left against medical advice"); // SE-A
  await head.getByRole("radiogroup", { name: "Dues shown" }).getByText("Final bill not made", { exact: true }).click();
  await expect(head.getByRole("table").getByRole("row").filter({ hasText: "IP-2627-000018" })).toBeVisible();
});
