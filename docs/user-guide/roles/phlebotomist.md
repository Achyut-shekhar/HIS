> For phlebotomists (role "Phlebotomist"), and for anyone else who collects lab samples. Describes the system as of 2026-12-22.

# Phlebotomist guide

**A phlebotomist collects the blood and urine samples for the lab tests doctors ordered, after checking who the patient is, and prints the sample label.** Patients pay at the cashier before a sample is taken. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You take the blood and urine samples for the lab tests that doctors order for outpatients, emergency patients and admitted patients (on the ward). Laboratory step 3 (sample collection) is yours. The lab technician receives the samples you collect (step 4).
- **You are responsible for:**
  - Checking who the patient is, by name and UHID, before every collection.
  - Collecting only tests that are ready to collect, and one sample for each container.
  - Printing the label and sticking it on the tube at the bedside, before you leave the patient.
  - Collecting again when the lab rejected a sample.
  - Sending outpatients who have not paid to the cashier. An admitted patient's test is never held for payment: collect it on the ward.
- **Your day:**
  - *Start of the day:* Log in. Open **Sample collection** and read the list of today's patients, urgent first.
  - *During the day:* For each patient, check the name and UHID, tick the tests, tick **Name and UHID confirmed with the patient**, select **Collect**, then **Print label** for each sample and label the tubes. Send unpaid patients to the cashier. Collect again the tests shown as "Recollect".
  - *End of the day:* Check that no patient on the list still has a test that is **Ready to collect** or a recollection. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Doctor, who orders the tests (including the tests ordered on an admitted patient: the card shows the ward and bed, for example "Ward (name), bed (code)"; you go to the ward); the Emergency doctor, whose urgent orders for an emergency patient are collected before the patient pays; the Cashier, whose payment makes a test ready to collect; the Lab technician, whose rejection makes a recollection.
  - *Your work goes to:* the Lab technician, who receives the labelled sample in the lab.
- **Approvals:** None. You propose nothing and approve nothing.
- **What the system records under your name:** Who confirmed the patient's name and UHID, when, and who collected each sample and at what time. Use only your own login, never share your password, and log out (or lock the screen) on a shared computer.
- **Rules you must follow:**
  - Confirm the patient's name and UHID with the patient before collecting. The label cannot be printed before you do.
  - Never collect an outpatient's test that is **Waiting for payment**. An inpatient's test (ward and bed on the card) is never held for payment: it goes on the admission's account, and you collect it.
  - Collect the sample at the bed of the patient named on the card, and print the label there.
  - Label the tube at the bedside, straight after collecting.
- **Outside the system today:** A lost label cannot be printed again. Emergency patients' samples are collected here, like the others.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Laboratory": **Sample collection** and **Test setup** (read only: you can see which tests are set up; the lab technician and pathologist propose and approve changes).
- **Inpatients on the list:** the patient's card shows "Ward (name), bed (code)" under the name, and the list does not limit an admitted patient to today's visits: an order for an admitted patient stays until it is collected. Collect, confirm and print as for any patient.
- **Home tiles:** **Sample collection** ("Today's patients with lab tests to collect: confirm who they are, collect, print the label.") and **Test setup** ("Every lab test and whether it is set up: parameters, ranges and who releases the result."). **My requests** is in the user menu (every login has it), but you propose nothing, so it stays empty.
- You do not see results, reports or critical values.

## Collect a sample

Open **Sample collection**. It lists today's patients with lab tests to collect, urgent first, and updates every 30 seconds (select **Refresh** to read it at once). Each patient has a card: name, UHID, age and sex, the doctor and the visit number. The tests are grouped by container: **EDTA (lavender)**, **Fluoride (grey)**, **Plain / serum (red)** and **Urine container**. Each test shows its state:

| State | What it means |
|---|---|
| **Ready to collect** | Paid (or a panel or no-charge visit). You can collect it. |
| **Waiting for payment** | A cash test the patient has not paid. It is greyed and cannot be ticked. Send the patient to the cashier. |
| **Recollect: haemolysed** (or clotted, mislabelled, insufficient, other) | The lab rejected the earlier sample. Collect it again. |
| **Collected** | Already taken. |
| **Pay later** (orange) | An emergency patient's test that is not paid yet. You can collect it: nothing in the emergency waits for payment. |

An emergency patient's card has a red **Emergency** badge beside the name, the **Urgent** tests in it, and the doctor shows "No doctor yet" until a doctor takes the case. Emergency patients are listed with the urgent tests first, and their tests are shown as **Pay later** instead of **Waiting for payment**: collect them at once, and the patient pays at the cashier later. The emergency patient's visit stays on the list whatever day it began.

1. Check who the patient is: ask for their name and look at the UHID on the card.
2. Tick the tests you are taking (every collectable test is ticked to start; clear any you are not taking).
3. Tick **Name and UHID confirmed with the patient**. **Collect** stays off until you do, and the system records who confirmed and when.
4. Select **Collect**. One sample is made for each container, with its number (for example SM-2627-000001). The samples appear under **Just collected**.
5. Select **Print label** beside each sample and stick the label on the tube **at the bedside, before you leave the patient**. The label has the barcode, the sample number, the patient's name and UHID, the container, the tests and the collection time.

Rules, and why:

- **No label before the identity check.** The label can be printed only after you confirm the patient, so a tube is never labelled for the wrong person.
- **A test the patient has not paid for cannot be collected** ("This test is not paid yet, so no sample can be collected."). The database refuses it too. The one exception is an emergency patient's test, which shows **Pay later** and is never held for payment.
- **One sample per container.** Tests that need the same container share one tube.
- **Print the label now.** **Just collected** and its **Print label** buttons stay only until you leave or reload the page. A tube already collected shows **Collected** on the list, but there is no button to print its label again (a reprint is not built). If you lose the label, tell the lab technician.
- If the answer to **Collect** is lost, the system says "Not sure the samples were collected" and **Retry** will not collect them twice.

## Messages you may see

| Message | What to do |
|---|---|
| Confirm the patient's name and UHID with the patient first. | Tick the confirmation box. |
| This test is not paid yet, so no sample can be collected. | The patient pays at the cashier first. |
| One of these tests cannot be collected now ... The list has been read again. | The test was cancelled or already collected. Check the list. |
| No lab test is waiting for collection. | Nothing to collect now. |

## Not in the system yet

Reprinting a label after the page was reloaded, and sending results to patients by SMS are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
