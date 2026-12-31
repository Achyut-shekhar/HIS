> For every member of staff whose login is linked to a staff record: nurses, doctors, HR, store staff, everyone. Describes the system as of 2026-12-24.

# My incidents and alerts

Two things in the system are for every member of staff and need no special role:

- **Alerts** tell a person that something needs them now, and move up to the next person if nobody answers in time. Today there are four kinds: a critical lab value, a critical imaging finding, a serious incident, and a patient complaint.
- **Incidents** are how you report something that went wrong (a fall, a medication error, a needle-stick, a piece of equipment that failed) so that the quality team can look into it and the hospital can learn from it.

Logging in and out is in [Getting started](getting-started.md). Your shifts and leave are in [My shifts and leave](my-shifts-and-leave.md), your training in [My training](my-training.md), and the faults you report to maintenance in [My maintenance requests](my-maintenance-requests.md). A broken tap or a stuck lift is a maintenance request, not an incident; a complaint about a colleague's conduct goes to HR, not here.

If your login is not linked to a staff record, these pages say so ("Ask HR") and the bell is not shown. HR links the record; IT cannot. The system takes who you are from your login: you can never report or acknowledge in someone else's name.

## The bell and My alerts

At the top right of every screen, next to your name, there is a **bell**. Its number is how many open alerts have reached you. It reads "Alerts: none open" at zero and "Alerts: 3 open" (for example) otherwise, and it is refreshed about every 30 seconds. Select the bell, or choose **My alerts** in the menu under your name (it is not in the left-hand menu), to open **My alerts**.

**Nobody is sent an email or an SMS.** An alert reaches you only as the number on the bell and a row on **My alerts**, so look at the bell. If something is urgent, also tell the person in words.

The page **My alerts** says: "Alerts that have reached you. Acknowledging one stops it going to the next person; the lab, radiology or incident record stays open until it is dealt with there." It has three tabs:

| Tab | What it lists | If empty it says |
|---|---|---|
| **Open** | The alerts that have reached you and are still open. This is the number on the bell. | No alert is open for you. |
| **Acknowledged by me** | The alerts you acknowledged. | You have not acknowledged any alert. |
| **Last 7 days** | Every alert that reached you in the last 7 days, whatever happened to it. | No alert reached you in the last 7 days. |

The table has the columns **Alert**, **Patient**, **Raised**, **Level**, **Due** and **Status**. Each **Alert** cell shows the kind, a badge (**Critical**, **High** or **Normal**) and the title as a link to the alert's own page. A critical value or finding shows the patient as "name (UHID)". **Due** is when the alert moves up a level, with a red badge **Overdue** when that time has passed; "No deadline" means the alert is at its top level. **Show more** loads more rows.

Each row can have two buttons:

- **Acknowledge**: see below.
- **Open**: goes to the screen where the thing itself is dealt with. It is shown only if you may use that screen. A doctor who ordered an outpatient test is taken to that patient's visit, where the result card is. A person who has no screen to go to (for example a head of department) has only **Acknowledge**.

### The kinds of alert

| Kind | Who it goes to first | Then | Time before it moves up |
|---|---|---|---|
| **Lab critical value** | The doctor who ordered the test | After 30 minutes without an acknowledgement, the heads of that doctor's department; after 15 more minutes, the medical superintendent | 30 minutes, then 15 minutes |
| **Radiology critical finding** | The doctor who ordered the study | The same two steps | 30 minutes, then 15 minutes |
| **Serious incident** | The medical superintendent and the quality team | Nobody further | 30 minutes (then it shows **Overdue**) |
| **Complaint** | The heads of the complaint's department | After 1 day (1440 minutes) without an acknowledgement, the medical superintendent and the quality team | 1 day, then no deadline |

The medical superintendent can change the minutes (see [Medical superintendent](roles/medical-superintendent.md)); a change applies only to levels that start after it. A person who is not told (for example a department with no head of department, or a head whose registration has expired) is skipped, and the alert goes on to the next level; the alert page says "Level skipped: nobody to tell". The system checks every 5 minutes, so a move up can come a few minutes after the time.

A **complaint** alert is about a patient complaint (see [Feedback and complaints](feedback-and-complaints.md)); it names the department and carries no patient. Acknowledging it does not answer the complaint: the head of department replies on the complaint's page and closes it; closing (or withdrawing) the complaint settles the alert. A **serious incident** is one whose harm is reported or graded as **Severe harm** or **Death**.

### Acknowledge an alert

Select **Acknowledge** on a row (or on the alert's page). The dialog **Acknowledge alert** shows the title and says: "Acknowledging tells the system you have seen it and stops it going to the next level. It does not close the lab, radiology or incident record." Write an optional **Note** ("Optional: what you did or will do") and select **Acknowledge** (the other button is **Cancel**). The alert becomes **Acknowledged** with your name and the time.

Only a person the alert has **reached so far** can acknowledge it. A person who has read access to every alert (the medical superintendent, the quality team) can see an alert they were not told, but not acknowledge it: "Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right." Anyone else who opens an alert that did not reach them is told "This alert was not found."

**Acknowledging is not the same as closing the record.** For a critical value or finding, the entry stays open on the lab's or radiology's **Critical values** list until the person who was told is recorded there, or the ordering doctor acknowledges it on the result card (for a lab value, the red banner on the **Lab results** card; for imaging, on the **Imaging** card). That step **settles** the alert by itself: its status becomes **Settled by its source**, it leaves your **Open** tab and the bell goes down. A serious incident's alert is not settled by closing the incident: acknowledge it.

### One alert's page

Select the title of an alert to open it. The heading is the alert's title. It shows **Kind**, **Raised**, **Level**, **Due**, **Named**, **Department**, **Unit** and **Patient** (where there is one), and a line for how it stands: "Acknowledged by (name) at (time)", "Settled at (time): the source was closed." or, when no one at a level could be told, "Nobody to tell: no one holds the role this level goes to." Below it:

- **Who it has reached**: the people told, with **Name**, **Designation**, **Level** and **Reached** (your own row ends "(you)").
- **Timeline**: **When**, **What**, **By** and **Note**. The steps are **Raised**, **Moved up a level**, "Level skipped: nobody to tell", **Acknowledged**, **Settled** and **Cancelled**. "The system" is shown when the automatic job moved the alert up.

An alert about a patient shows the patient's name and UHID to the people it reached; opening it is recorded under your name like any other look at a patient's record.

## Report an incident

Report an incident when something happened that harmed, or could have harmed, a patient, a visitor or a member of staff, or that showed a risk: a patient fall, a wrong dose, a wrong patient, a pressure injury, a needle-stick, a faulty device, an infection, aggression, a fire hazard. Write about the **event**, not about who is to blame.

1. Select your name at the top right and choose **Report an incident**. The page says: "Tell the quality team what happened so it can be looked into and learned from." and, in a notice: "Your name is kept confidential: only the quality team and the medical superintendent see it. An incident report is about an event. A complaint about a colleague's conduct goes to HR, not here."
2. **When it happened**: hospital time, "up to 90 days ago, not in the future". An older event cannot be reported by you: ask the quality team to record it.
3. **Where it happened** (option "Choose the unit"): the ward, department or area.
4. **Kind of incident** (option "Choose the kind of incident"): Patient fall, Medication error, Patient identification, Pressure injury, Needle-stick or sharps injury, Equipment failure, Infection, Violence or aggression, Procedure or surgery, Blood transfusion, Diet, Documentation, Security or property, Fire or safety, or Other.
5. **What happened**: "Describe the event. Write what was seen, not who is to blame." (10 to 4000 characters).
6. **What was done at once** (optional): for example, the doctor was called and the patient was checked.
7. **How much harm was done** (option "Choose the harm"): "As you see it. The quality team grades it again." The choices are **Near miss (it did not reach anyone)**, **Reached a person, no harm**, **Mild harm**, **Moderate harm**, **Severe harm** and **Death**. **Severe harm** and **Death** make the incident serious and **raise a Serious incident alert** at once.
8. **Patient UHID** (optional): "Only if a patient was involved." The form never tells you whether the number exists or whose it is, so a typing mistake is not shown to you. It is checked by the quality team. Do not write the patient's name in the text boxes.
9. Select **Report incident**. The incident opens with a number like **IR-2627-000001** and the state **To grade**. If you press the button twice (or the connection drops and you retry) only one incident is made.

### Who sees your report

- **You** see your own report, its state and, once it is closed, what the quality team wrote for you. You do not see the grading, the investigator, the findings or the actions.
- **The quality team and the medical superintendent** see everything, including your name.
- **The investigator** sees the whole incident but **not your name**: your entries on the timeline show as "Confidential".
- **An action owner** sees only the incident's number, kind, place and state, and their own action.
- **Heads of department** see an incident only when they are named as its investigator or an action owner.
- **Nobody else** can find it: a wrong or guessed address gives "not found".

## My incidents

Choose **My incidents** in the menu under your name. The page says: "The incidents you reported, the ones you investigate and the actions you own." The menu item shows a small number: your open work (incidents to investigate plus your open actions). Nobody is messaged when you are named, so look at it from time to time. It has three tabs:

| Tab | What it lists | If empty it says |
|---|---|---|
| **Reported by me** | Your reports: **Number**, **Reported**, **Where**, **Kind of incident**, **Status** and **From the quality team** (the closure note, once closed). | You have not reported an incident. |
| **To investigate** | Incidents named to you that are in **Investigating**: **Number**, **Kind of incident**, **Where**, **Investigation due**, **Status**. | No incident is waiting for your investigation. |
| **My actions** | Your open actions: **Number**, **Kind of incident**, **Where**, **Action**, **Due**, with the button **Mark done**. | You own no open action. |

Overdue investigations and actions carry a red badge **Overdue**. Select a number to open the incident.

### What you see on your own report

The page is titled "Incident IR-..." and says "You see this as: Reporter". It shows what you wrote and the state, which moves like this:

| State | What it means | What you do |
|---|---|---|
| **To grade** | The quality team has not yet graded it. | Wait. You may add a note. |
| **Investigating** | Graded; an investigator was named and given a due date. | Wait. You may add a note. |
| **Findings recorded** | The investigator wrote the findings. | Wait. |
| **Closed** | The quality team closed it. A green box "Closed by the quality team" shows the note written for you. | Nothing. The incident no longer changes. |
| **Declined** | The quality team declined it (for example it repeats another report, or it is not an incident). | Nothing. |

Select **Add note** to tell the quality team something more ("Add a note"; write the **Note** and select **Add note**). You cannot grade, investigate, record findings on, decline or close your own report, even if you are on the quality team: "Nobody grades, investigates, records findings for, declines or closes an incident they reported, and the investigator does not close it. Ask another member of the quality team."

## If you are named as the investigator

The quality team names an investigator when it grades the incident, from the staff on active duty with a login (the person who reported it cannot be named). The incident appears under **To investigate** on **My incidents**, with an **Investigation due** date: 7 days after grading for a serious incident, 30 days otherwise (the quality team may set it up to 90 days ahead). After that date the incident shows **Investigation overdue**.

Open the incident. The page says "You see this as: Investigator" and shows the grading, the patient (if there is one), the investigation due date, the actions and the timeline. **The reporter's name is not shown**: a badge **Confidential** marks where it is hidden. Do not try to find out who reported it, and do not ask for it.

1. Look into the event as the hospital does outside the system (talk to the people involved, read the records).
2. Select **Record findings**. Write the **Findings** (10 to 4000 characters), tick at least one **Contributing factors** (Communication, Training or competence, Staffing or workload, Policy or procedure, Equipment, Environment, Patient factors, Medication supply or labelling, Documentation, Other) and select **Record findings**. The state becomes **Findings recorded**.
3. Select **Add action** for each thing that must be done to stop it happening again: write the **Action**, choose the **Owner** ("The person who will do it and mark it done.") and the **Due** date, and select **Add action**. The owner's list is the staff on active duty with a login; type part of a name.
4. Use **Add note** to record anything else.

You cannot close the incident you investigated: another member of the quality team closes it. Only the quality team changes the investigator or the due date (**Change investigator**, **Change due date**, each with a **Reason**), drops an action (**Drop action**) or declines the incident.

## If you own an action

An action is something an investigation asked a person to do. It appears under **My actions** on **My incidents** with its due date. Open the incident: you see its number, kind, place and state, and the table **My actions**. **You do not see the report, the findings or the reporter.**

1. Do the work.
2. Select **Mark done**, write the **Note** ("What was done.", at least 3 characters) and select **Mark done**.

Only the owner marks an action done (not the investigator, not the quality team). An action not done by its due date shows **Overdue**, with the days it is late, on the quality team's **Overdue incident actions** list. The quality team cannot close the incident until every action is done or dropped.

## Messages you may see

| Message | What to do |
|---|---|
| Your login is not linked to a staff record, so you have no alerts of your own. Ask HR. | HR links your staff record to your login. |
| Your login is not linked to a staff record, so you cannot report an incident here. Ask HR. | The same. |
| This alert was just acknowledged, settled or cancelled. Reload the list. | Someone else acknowledged it, or the lab, radiology or the quality team closed it. Reload. |
| Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right. | Ask the person it reached. |
| This alert was not found. | The alert did not reach you, or the address is wrong. Go back to **My alerts**. |
| Nobody grades, investigates, records findings for, declines or closes an incident they reported, and the investigator does not close it. Ask another member of the quality team. | Ask another member of the quality team. |
| Every action must be done or dropped before the incident is closed. | The quality team waits for the owners. |
| Nobody found: only staff on active duty with a login can be chosen | The person is not on active duty or has no login. Choose someone else. |
| You do not have access to this screen. Ask IT if you need it. | You opened a screen for the quality team or the medical superintendent. Ask IT only if your role should have it. |

## What is not in the system

- **Email and SMS alerts.** Alerts show only on the bell and on **My alerts**. Nobody is messaged when an incident is graded, you are named investigator or owner, an action falls due, or an incident is closed.
- **Anonymous reports.** Every report carries your name. It is kept confidential (see above), but the system records who wrote it. If you fear being blamed, talk to the quality team.
- **Photos or files** on an incident or alert. Do not write patient names in the text.
- **Complaints about a colleague's conduct** go to HR. Patient feedback and complaints have their own guide: [Feedback and complaints](feedback-and-complaints.md).
- **Alerts from other parts of the system** (for example an overdue maintenance request, an expiring licence, a missed dose). Today only the four kinds above use the bell. The others are on their own screens.
