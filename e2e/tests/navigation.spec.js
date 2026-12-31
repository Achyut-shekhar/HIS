// Each role's navbar shows exactly its places, in order (app/navigation.js),
// each after a real login (the IT admin's with its two-step code). itadmin's
// own navbar is checked in it-admin.spec.js, the only file that logs in as
// itadmin; it_officer holds the same role. The doctor and the pharmacist
// hold their clinical roles only because the e2e seed gives each a verified
// professional registration first (support/seed-logins.js). The HR manager
// verifies registrations (Inbox) and, like the HR executive, enters them
// (My requests). OPD (slice 3): front office sees every doctor's OPD queues,
// the doctor their own queue, the cashier the Cashier counter, and both
// billing roles the charge exceptions. Slices 6-10 (decisions 0008-0013) added
// Visits left open, Follow-ups, Referrals (front office), Prescriptions (doctor,
// pharmacist), the pharmacy places, Refunds, Discounts, Unpaid orders, Day close.
// 2026-12-24 repair: the lists follow the app after slices 11-37 (appointments, merge history,
// wards and discharges, stores, workforce and facilities places), as each role's user guide
// describes them; a role's menu is every group it holds a permission for, so these grow with slices.
import { expect, test } from "@playwright/test";
import { USERS } from "../support/data.js";
import { logIn, mainNav } from "../support/journey.js";

// The inbox link also shows how many requests wait (a number badge).
const INBOX = /^Inbox\s*\d*$/;

const EXPECTED = [
  [USERS.clerk, ["Home","Find a patient","Register a patient","OPD queues","Visits left open","Follow-ups","Referrals","Merge history","Appointments","Reminder calls","To rebook","Doctor schedules","My requests"]],
  [USERS.cashier, ["Home","Find a patient","Discharges","Stay ends","Cashier","Deposits","Inpatient bills","Dues","Insurance cases","Outstanding claims","Deductions by reason","Claim upload days","Discharges","Packages","Refunds","Catalogue and prices"]],
  [USERS.doctor, ["Home","Find a patient","My queue","My appointments","Doctor schedules","Vitals","Inpatients","Discharges","Stay ends","Records to complete","Bed board","OT schedule","Prescriptions","Implant register","Formulary","Vendors","My requests"]],
  [USERS.nurse, ["Home","Find a patient","OPD queues","Visits left open","Vitals","Rosters","Sign off"]],
  [USERS.pharmacist, ["Home","Find a patient","Discharges","Prescriptions","To hand over","Medicine orders","Ward dispensing","Returns","Goods receipt","Stock","Near expiry","Expired","Bounces","H1 register","Narcotic register","Implant register","Formulary","Vendors","Below reorder level","Formulary review",INBOX,"My requests"]],
  [USERS.admission, ["Home","Admission requests","Admissions","Transfers","Discharges","Bed board","Bed operations","Census","Bed setup","My requests"]],
  [USERS.billingExec, ["Home","Discharges","Stay ends","Census","Deposits","Inpatient bills","Dues","Insurance cases","Outstanding claims","Deductions by reason","Claim upload days","Discharges","Packages","Unpaid orders","Discounts","Approval limits","Not billed","Refunds","Catalogue and prices","Propose a price change","Propose a catalogue change","Charge exceptions","Room classes and deposits","My requests"]],
  [USERS.billingHead, ["Home","Discharges","Stay ends","Census","Deposits","Inpatient bills","Dues","Insurance cases","Outstanding claims","Deductions by reason","Claim upload days","Discharges","Packages","Unpaid orders","Discounts","Approval limits","Not billed","Refunds","Day close","Catalogue and prices","Charge exceptions","Room classes and deposits",INBOX,"My requests","Clearance"]],
  [USERS.hr, ["Home",INBOX,"My requests","Rosters","Staffing norms","Attendance","Import punches","Leave","Training calendar","Training due","Courses","Renewals","Exits","Clearance","Staff","Logins"]],
  [USERS.hrExec, ["Home","My requests","Import punches","Leave","Training calendar","Training due","Courses","Renewals","Exits","Clearance","Staff"]],
  [USERS.itOfficer, ["Home",INBOX,"My requests","Exits","Clearance","Staff","Logins","Departments","Background jobs"]],
];

test("each role's navbar shows exactly its items", async ({ browser }) => {
  test.setTimeout(300_000);
  for (const [who, items] of EXPECTED) {
    await test.step(who.username, async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await logIn(page, who);
      await expect(mainNav(page).getByRole("link")).toHaveText(items);
      await context.close();
    });
  }
});
