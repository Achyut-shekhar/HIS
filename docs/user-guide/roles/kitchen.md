> For the hospital kitchen (role "Kitchen"). Describes the system as of 2026-12-22.

# Kitchen guide

Your job in the system: read, before each meal, which tray goes to which bed, with the diet, the food allergies to watch for, the fluid limit and the instructions; see what changed late; and print the list for the kitchen. You see initials, never names. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You prepare and send the patients' meals. In the hospital's workflows document you are the Kitchen in Inpatient care step 7 (Diet): the diet list goes to the kitchen and "diet changes reach the kitchen list at once".
- **You are responsible for:**
  - Reading the **Kitchen list** before each meal and sending each patient the tray the list says.
  - Sending no tray to a patient marked **Nil by mouth: no tray**, and asking the ward about a row marked **No diet order: ask the ward** or **Diet to confirm: ask the ward**.
  - Watching the marks **Late change** and **New**, and changing the tray if you can.
  - Using the **Totals** to cook the right amount of each diet.
  - Selecting **Mark changes seen** once you have read the new changes, so that only later changes show **New**.
  - Printing the list (**Print**) for the kitchen.
- **Your day:** The meals are Breakfast 08:00, Lunch 13:00, Evening tea 16:30 and Dinner 19:30.
  - *Start of the day:* Log in and open **Kitchen list**. It shows the next meal. Read the rows ward by ward.
  - *Before each meal:* Read the list again, select **Mark changes seen**, and select **Print** if the kitchen works from paper. The list reads again every 30 seconds.
  - *End of the day:* Check the list for the first meal of the next morning. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Ward nurses and the Dietician (they order and change each patient's diet; it reaches your list at once).
  - *Your work goes to:* the Ward nurses (the trays you send); the Dietician (reads the same list).
- **Approvals:** None. You neither propose nor approve anything.
- **What the system records under your name:** Each time you select **Mark changes seen**, with the time. Reading the list is not recorded patient by patient, because it shows no name, UHID, diagnosis or allergy list. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - The list shows only what the kitchen needs. Never ask the ward for a patient's name or diagnosis to put on a tray: use the bed.
  - Read **Food allergies** on every row before you send the tray.
  - A **Nil by mouth** patient gets no tray, whatever the meal.
  - A change made after the meal's **cut-off** (06:30 for Breakfast, 11:00 for Lunch, 15:30 for Evening tea, 17:30 for Dinner) shows **Late change**: you may not be able to change the tray in time, so call the ward.
  - Throw away a printed list after the meal: it has patient initials and diets on it.
- **Outside the system today:** Cooking, stock and ordering food, the delivery of the trays to the wards and the paper tray tickets, and a message to the ward when you cannot send a tray (none is sent). Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your kitchen supervisor or department head.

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

- **Menu:** Home; under "Wards and beds": **Kitchen list**.
- **Home tile:** "Kitchen list" (The trays for the next meal, ward by ward, with late changes marked. Print it.).
- You see no patient's name, UHID, diagnosis or allergy list, no chart, and no bill.

## The Kitchen list

Open **Kitchen list**. The **Meal** box shows the next meal, with options "(Meal), HH:mm" for the meals of today. Choose another to read it. The header line reads "(Meal), (date) at HH:mm. Changes after HH:mm are marked Late change." and then "Changes last marked seen at (time)." or "Changes have not been marked seen yet."

There is one card for each ward, with one row for each patient in a bed, in bed order. The columns are **Bed**, **Patient** (initials only), **Diet** (in words, for example "Soft, diabetic, vegetarian"), **Food allergies** (the text the nurse or dietician typed), **Fluid limit** ("N mL a day") and **Instructions**.

Row marks and special rows:

| Mark | Meaning |
|---|---|
| **Late change** (red) | The diet was written after this meal's cut-off and before the meal. |
| **New** (blue) | The diet was written after the list you last marked as seen. **Mark changes seen** covers the list that was on your screen when you selected it, so a diet written after that list was read still shows **New**. |
| **Nil by mouth: no tray** | Send no tray. |
| **No diet order: ask the ward** | Nobody has ordered a diet for this patient: ask the ward before you send a tray. |
| **Diet to confirm: ask the ward** | A nil by mouth time has passed and nobody has ordered a diet: ask the ward. |

**Totals:** shows one badge for each diet, "(words): (count)", to cook from. "No patient is in a bed." means the list is empty. The foot says "Read (time). It updates every 30 seconds." A patient who is moved to another ward moves to that ward's card at once.

### Mark changes seen

Read the rows marked **New**, then select **Mark changes seen**. The line "Changes last marked seen at (time) by (name)." moves, and the **New** marks of the rows you were looking at go. A diet written just before you selected the button may show **New** once more: read it and select the button again. There is no message: the list is just read again. One kitchen serves the whole hospital, so one **Mark changes seen** is shared by everyone who uses the list.

### Print the list

Select **Print**. The printed page is headed "GEIMS kitchen list: (meal), (date) at HH:mm", with "Printed (time). Changes after HH:mm are marked LATE CHANGE." under it. It lists each ward's rows (the marks are written LATE CHANGE and NEW) and ends each ward with "Totals: ...". It never shows a name or UHID.

## Messages you may see

| Message | What to do |
|---|---|
| No patient is in a bed. | Nothing to send. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Kitchen role. |

## Not in the system yet

Food stock, recipes, tray delivery, a message to the ward, and the patient's name or allergy list on the list (by design the kitchen sees initials, bed and diet only) are not in the system. See [Not in the system yet](../README.md#not-in-the-system-yet).
