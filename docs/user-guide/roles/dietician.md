> For dieticians (role "Dietician"). Describes the system as of 2026-12-22.

# Dietician guide

Your job in the system: see the diet of every patient in a bed across the hospital, spot the patients with no diet order or a diet to confirm, and order or change a diet. The kitchen then sees the change at once. You do not see the full chart. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the hospital's dietician. In the hospital's workflows document you are the Dietician in Inpatient care step 7 (Diet): the nurse and the dietician set the diet order, and the diet list goes to the kitchen.
- **You are responsible for:**
  - Reading **Diet orders** each day: every patient in a bed, with the diet and the flags **No diet order**, **Diet to confirm** and **Changed today**.
  - Ordering or changing a diet where the patient needs it (**Order diet**, **Change diet**), with the modifiers, the food preference, the fluid limit and the energy and protein targets.
  - Typing, in **Food allergies for the kitchen**, exactly what the kitchen must know. The kitchen never sees the patient's allergy list.
  - Giving a nil by mouth order a reason, and a time when it ends if you know it.
  - Reading the **Kitchen list** to see what the kitchen sees, including the **Late change** marks.
- **Your day:**
  - *Start of the day:* Log in and open **Diet orders**. Select **No diet order** in **Flag**: these patients need an order. Then **Diet to confirm**.
  - *During the day:* Open a patient with **Open**, read the allergies and the current diet, and select **Change diet** when the patient needs it. Look at **Changed today** to see what the ward nurses changed. The list reads again every 60 seconds.
  - *Before each meal:* A change after the meal's cut-off (06:30 for breakfast, 11:00 for lunch, 15:30 for evening tea, 17:30 for dinner) is marked **Late change** for the kitchen: tell the kitchen by phone if it is urgent.
  - *End of the day:* Check **No diet order** and **Diet to confirm** once more. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Ward nurses (they order the diet the doctor tells them; you see each order and its history); the Doctor (diet instructions reach you outside the system).
  - *Your work goes to:* the Ward nurses (a diet you change shows in the **Diet** column of **My ward** and on the chart's banner, and replaces theirs); the Kitchen (your order is on the **Kitchen list** at once); the Doctor (reads the diet on the chart's **Diet** tab).
- **Approvals:** None. You neither propose nor approve anything.
- **What the system records under your name:** Each diet order you write, with the time and the label "Dietician", and each patient's diet page and list row you open (the system records who read which patient). Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Open only the patients you are caring for. Opening a diet page is recorded under your name.
  - You see no observations, lab results or doctor's notes: ask the doctor or the nurse when you need them.
  - A diet order is never edited: a change is a new order that replaces the old one, and the old one stays in **History**.
  - Write only what the kitchen must know in **Food allergies for the kitchen**, and check it against the **Allergies** on the patient's diet page.
  - You never type a price. Meals are part of the room charge: a diet is not billed separately.
- **Outside the system today:** Your registration as a dietician (the system does not ask for one), the nutrition assessment and counselling notes, the diet charts on paper, a message to the kitchen or the ward, and food stock. Keep doing these as the hospital does today.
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

- **Menu:** Home; under "Wards and beds": **Diet orders** and **Kitchen list**.
- **Home tiles:** "Diet orders" (Every inpatient's diet: who has no diet order or a diet to confirm, and change a diet.) and "Kitchen list" (The trays for the next meal, ward by ward, with late changes marked. Print it.).
- You see every ward. You have no **My ward**, **Chart** or **Bed board**. You never see a bill.

## Diet orders

Open **Diet orders**. The filters are **Ward** (default "All wards") and **Flag** (default "All patients"; the other choices are **No diet order**, **Diet to confirm** and **Changed today**). The table "Diet orders" has the columns **Ward**, **Bed**, **Patient** (name, age, sex and UHID), **Diet**, **Flags**, **Ordered** ("(time), (role)") and a link **Open**. The flags are a red **Nil by mouth** badge, **No diet order**, **Diet to confirm** (the nil by mouth time has passed) and **Changed today**. "No patient is in a bed." and "No patient matches." mean the list is empty. The foot says "Read (time). It updates every 60 seconds." The filters work on the list in your browser.

## A patient's diet page

Select **Open**. The page is titled "Diet of (name)" (breadcrumb **Diet orders**). The patient card shows name, age and sex, UHID, IP number, **Ward and bed** and **Allergies** (**Not reviewed yet**, **No known allergies**, or the list such as "Peanut: Rash", with **Reviewed**). Below it are the cards **Current diet** and **History** and the button **Change diet** (**Order diet** when there is none). "There is no diet page at this address, or the patient is not in a bed. Open it from Diet orders." means the patient left the bed or the address is wrong.

### Order or change a diet

1. On the patient's diet page select **Order diet** or **Change diet**.
2. Choose **Diet**: Normal, Soft, Semi-solid, Full liquid, Clear liquid, Tube feed or Nil by mouth.
3. Tick the **Modifiers** that apply: Diabetic, Low salt, Low fat, Renal, High protein, Bland.
4. Choose the **Food preference**: Not stated, Vegetarian, Vegetarian with egg, Non-vegetarian or Jain.
5. Enter, if needed, **Fluid limit (mL a day)** (100 to 5000), **Energy (kcal)** (500 to 5000) and **Protein (g)** (10 to 300). The message "Enter 100 to 5000 mL a day" (or the energy or protein one) shows when a number is out of range.
6. Under **Food allergies for the kitchen** type what the kitchen must know ("Type what the kitchen must know. The kitchen sees only this text."). The badge **Recorded allergies:** shows the patient's record as a reminder. Write **Instructions** if needed.
7. For **Nil by mouth** the modifiers, preference and numbers are hidden: write **Reason for nil by mouth** ("Say why the patient is nil by mouth") and, if you know, **Nil by mouth until (optional)** (not in the past, at most 72 hours ahead).
8. Select **Save diet** (**Cancel** closes the box). The new order replaces the old one, which stays in **History** as **Replaced**.

If the screen says "The diet was changed on another screen just now. The page has been read again: check the current diet, then change it again.", a nurse changed it first: read it and decide again. "This patient is no longer in a bed of the ward. The page has been read again." means nothing was saved. "Not sure this was saved. Press Save diet again: it will not be saved twice."

## The Kitchen list

You may read the **Kitchen list** as the kitchen does. See the [Kitchen guide](kitchen.md#the-kitchen-list). You may also select **Mark changes seen**, as the kitchen does, but that is the kitchen's step: do it only if you are the one who has read the changes for them. It marks the list on your screen as seen, and the line "Changes last marked seen at (time) by (name)." shows who did it. A diet written after that list was read still shows **New** to the kitchen.

## Messages you may see

| Message | What to do |
|---|---|
| The diet was changed on another screen just now. The page has been read again: check the current diet, then change it again. | Read the current diet and change it again if still needed. |
| This patient is no longer in a bed of the ward. The page has been read again. | The patient left the ward: nothing was saved. |
| Say why the patient is nil by mouth | Write the reason. |
| Choose a time that has not passed | The **Nil by mouth until** time must be in the future. |
| There is no diet page at this address, or the patient is not in a bed. Open it from Diet orders. | Go back to **Diet orders**. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Dietician role. |

## Not in the system yet

Your registration as a dietician, nutrition assessment notes, the patient's observations and lab results (you do not read the chart), OT fasting rules, diet charges and food stock are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
