// How a visit ends (docs/workflows.md, Front office and OPD step 9, and Admission
// step 1), each person at their own computer, through the real screens. Three
// panel patients (their visits get a token at once) are seen by Dr Anil Joshi,
// each with a different outcome, and finished:
//  - a follow-up in three days: front office finds the patient on Follow-ups for
//    that date (the doctor, not the reason);
//  - a referral to Cardiology: front office finds it on Referrals (the department,
//    "Any doctor"; no reason) and Start visit opens the new-visit form with the
//    department filled in from it (Cardiology has no doctor in this seed, so the
//    visit itself is not made);
//  - an admission, urgent, general ward: the admission desk sees the request with
//    its provisional diagnosis (from the note) and records "Admitted" with the
//    current system's IP number, which stops the waiting clock.
// It needs a panel and three patients of its own (support/data.js FLOW_PATIENTS).
import { addDays, hospitalDate } from "@his/shared/dates";
import { expect, test } from "@playwright/test";
import { FLOW_PATIENTS, OPD, REFERRAL_DEPARTMENT, USERS } from "../support/data.js";
import { logInElsewhere, navigate, urlPath, watchAddresses } from "../support/journey.js";
import { DOCTOR, callInAndOpenConsultation, chooseOutcome, openPatient, reviewAllergiesAsNone, saveOutcome, signNoteWithDiagnosis, startVisit } from "../support/opd-flow.js";

const REASON = "Needs a cardiology opinion for chest discomfort";
const NOTE = "Bed requested for observation";
const IP_NUMBER = "IP-E2E-0042";

test("a follow-up, a referral and an admission request: recorded by the doctor, seen by front office and the admission desk", async ({ browser }) => {
  test.setTimeout(420_000);
  const { followUp, referral, admission } = FLOW_PATIENTS;
  const patients = [followUp, referral, admission];
  const typed = patients.flatMap((p) => [p.mobile, p.fullName, ...p.fullName.split(" ")]).concat([REASON, NOTE, IP_NUMBER]);
  const followUpDate = addDays(hospitalDate(), 3);

  // Front office starts the three panel visits (the token comes at once).
  const clerk = await logInElsewhere(browser, USERS.clerk);
  const clerkAddresses = watchAddresses(clerk, typed);
  const tokens = {};
  for (const [i, p] of patients.entries()) {
    await openPatient(clerk, p);
    const visit = await startVisit(clerk, { panelReference: `E2E-OUT-${i + 1}` });
    expect(visit.status).toBe("WAITING");
    tokens[p.mobile] = visit.token.no;
  }

  // The doctor sees each patient and records the outcome; finishing needs it.
  const doctor = await logInElsewhere(browser, USERS.doctor);
  const doctorAddresses = watchAddresses(doctor, typed);
  const finish = async () => {
    await doctor.getByRole("button", { name: "Finish visit" }).click();
    await expect(doctor.getByText("Finished", { exact: true })).toBeVisible();
  };

  await callInAndOpenConsultation(doctor, followUp, tokens[followUp.mobile]);
  await reviewAllergiesAsNone(doctor);
  await signNoteWithDiagnosis(doctor);
  // Finishing without an outcome is refused, in words.
  await doctor.getByRole("button", { name: "Finish visit" }).click();
  await expect(doctor.getByRole("alert")).toContainText("Record the outcome before finishing");
  let panel = await chooseOutcome(doctor, "Follow-up with a date");
  await panel.getByLabel("Follow-up date").fill(followUpDate);
  await saveOutcome(panel);
  await finish();

  await callInAndOpenConsultation(doctor, referral, tokens[referral.mobile]);
  await reviewAllergiesAsNone(doctor);
  await signNoteWithDiagnosis(doctor, { complaints: "Chest discomfort on climbing stairs" });
  panel = await chooseOutcome(doctor, "Referral to another department");
  await panel.getByLabel("Refer to department").selectOption({ label: REFERRAL_DEPARTMENT.name });
  await panel.getByLabel("Reason for the referral").fill(REASON);
  await saveOutcome(panel);
  await finish();

  await callInAndOpenConsultation(doctor, admission, tokens[admission.mobile]);
  await reviewAllergiesAsNone(doctor);
  await signNoteWithDiagnosis(doctor, { complaints: "Fever with breathlessness" });
  panel = await chooseOutcome(doctor, "Admission");
  await panel.getByLabel("Admit under department").selectOption({ label: OPD.departmentName });
  await panel.getByLabel("Consultant").selectOption({ label: DOCTOR });
  await panel.getByLabel("Ward type").selectOption({ label: "General" });
  await panel.getByRole("radio", { name: "Urgent", exact: true }).check();
  await panel.getByLabel(/^Note \(optional\)/).fill(NOTE);
  await saveOutcome(panel); // the provisional diagnosis starts as the note's principal diagnosis
  await finish();
  doctorAddresses.check("after the three outcomes");

  // Front office: the follow-up is listed for its date, with the doctor and no clinical reason.
  await navigate(clerk, "Follow-ups");
  await expect(clerk).toHaveURL(urlPath("/opd/follow-ups"));
  await clerk.getByLabel("Date").fill(followUpDate);
  const listed = clerk.getByRole("table", { name: "Follow-ups" }).getByRole("row").filter({ hasText: followUp.fullName });
  await expect(listed).toContainText(OPD.departmentName);
  await expect(listed).toContainText(DOCTOR);
  await clerk.getByLabel("Date").fill(addDays(followUpDate, 1));
  await expect(clerk.getByText(/^No follow-up is due on /)).toBeVisible(); // the list for that other date has settled
  await expect(clerk.getByRole("table", { name: "Follow-ups" }).getByRole("row").filter({ hasText: followUp.fullName })).toHaveCount(0); // another date: not listed

  // Front office: the referral is open, to the department, to any doctor, with no reason shown.
  await navigate(clerk, "Referrals");
  await expect(clerk).toHaveURL(urlPath("/opd/referrals"));
  const open = clerk.getByRole("table", { name: "Open referrals" }).getByRole("row").filter({ hasText: referral.fullName });
  await expect(open).toContainText(REFERRAL_DEPARTMENT.name);
  await expect(open).toContainText("Any doctor");
  await expect(open).toContainText(DOCTOR); // referred by
  await expect(clerk.getByRole("main")).not.toContainText(REASON);
  await open.getByRole("link", { name: `Start visit for ${referral.fullName}` }).click();
  await expect(clerk).toHaveURL(urlPath("/patients/{id}/visits/new"));
  await expect(clerk.getByText("This visit is made from a referral: the department is filled in from it.")).toBeVisible();
  await expect(clerk.getByLabel("Department")).toHaveValue(/.+/);
  await expect(clerk.getByLabel("Department").locator("option:checked")).toHaveText(REFERRAL_DEPARTMENT.name);
  // Front office never sees the doctor's admission request or note.
  await openPatient(clerk, admission);
  // The patient page's Last outcome card loads lazily (it renders nothing while loading): wait for it, then check what it holds.
  await clerk.reload(); // read from the server: the visit list opened while the visit was still waiting is cached for a short while
  await expect(clerk.getByRole("table", { name: "Visits" }).getByRole("row").filter({ hasText: "Finished" })).toBeVisible();
  const lastOutcome = clerk.getByLabel("Last outcome");
  await expect(lastOutcome).toContainText("Admission requested to Medicine");
  for (const hidden of [NOTE, "J06", "Fever with breathlessness"]) await expect(lastOutcome).not.toContainText(hidden);
  await expect(clerk.getByRole("main")).not.toContainText(NOTE);
  // The admission visit's own page: its Outcome card is shown to front office, but the server strips the clinical parts.
  await clerk.getByRole("table", { name: "Visits" }).getByRole("link", { name: /^Open the visit of / }).first().click();
  await expect(clerk).toHaveURL(urlPath("/opd/visits/{id}"));
  const outcomeCard = clerk.getByLabel("Outcome", { exact: true }).first(); // the card (it holds a summary of the same name)
  await expect(outcomeCard).toContainText("Admission");
  await expect(outcomeCard).not.toContainText("Reading outcome");
  for (const hidden of [NOTE, "J06", "Fever with breathlessness"]) await expect(outcomeCard).not.toContainText(hidden);
  clerkAddresses.check("at the end");

  // The admission desk: the request, urgent, with the provisional diagnosis; Admitted with the IP number.
  const desk = await logInElsewhere(browser, USERS.admission);
  const deskAddresses = watchAddresses(desk, typed);
  await navigate(desk, "Admission requests");
  await expect(desk).toHaveURL(urlPath("/inpatient/admission-requests"));
  const requests = desk.getByRole("table", { name: "Admission requests" });
  const row = requests.getByRole("row").filter({ hasText: admission.fullName });
  await expect(row).toContainText("Urgent");
  await expect(row).toContainText(OPD.departmentName);
  await expect(row).toContainText("General");
  await expect(row).toContainText("J06");
  await expect(requests.getByRole("row").filter({ hasText: followUp.fullName })).toHaveCount(0);
  await row.getByRole("link", { name: `Open the admission request of ${admission.fullName}` }).click();
  await expect(desk).toHaveURL(urlPath("/inpatient/admission-requests/{id}"));
  await expect(desk.getByText("Waiting", { exact: true }).first()).toBeVisible();
  await expect(desk.getByText(NOTE)).toBeVisible();
  await desk.getByRole("button", { name: "Admitted", exact: true }).click();
  const dialog = desk.getByRole("dialog", { name: "Record this patient as admitted?" });
  await dialog.getByLabel("IP number from the current system (optional)").fill(IP_NUMBER);
  await dialog.getByRole("button", { name: "Admitted", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const handled = desk.getByLabel("Handled");
  await expect(handled).toContainText("Admitted");
  await expect(handled).toContainText(IP_NUMBER);
  await expect(desk.getByRole("button", { name: "Admitted", exact: true })).toHaveCount(0);
  deskAddresses.check("after admitting");

  await clerk.context().close();
  await doctor.context().close();
  await desk.context().close();
});
