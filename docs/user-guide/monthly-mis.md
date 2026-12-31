> For the medical superintendent, the quality team, heads of department, the president and doctors. Describes the system as of 2026-12-24.

# The monthly MIS: KPIs, the monthly pack and doctor scorecards

Once a month the hospital looks back at the month that has closed. On the 1st the system builds the **monthly pack** for the month before: the hospital's activity, finance and quality figures, and one **scorecard** for each doctor who saw patients that month. Each doctor sees their own scorecard first; three days later it is shared with the heads of department and the president.

Logging in and out is in [Getting started](getting-started.md). The daily digest is in [Red flags, daily numbers and the 9:00 digest](red-flags-and-digest.md).

**A number is shown only when its definition is signed.** Every figure is a **KPI** (key performance indicator) with a written definition in the **KPI dictionary**. The quality team proposes the wording, the medical superintendent signs it, and only then does the system show a number for that KPI. Until then the pack shows a badge and no number. The list of KPIs and every definition are provisional until the hospital supplies its KPI document.

No patient's name, UHID or record appears anywhere in the pack, a scorecard, a query or an answer.

## The badges

| Badge | What it means |
|---|---|
| **Not signed** | The KPI has no signed definition, so there is no number. The quality team proposes one and the medical superintendent signs it. |
| **Needs re-signing** | The definition was signed, but the way the system counts the KPI changed after that. No number until the medical superintendent signs again. |
| **No data source** | Nobody records this yet (for example infections), so there is no number. |
| **No data** | The definition is signed, but nothing could be counted that month (for example no stays ended), so there is no number. |

A signed number shows the **Signed v2** (the version of the definition) beside it. **Built late** marks a pack built after 12:00 on the 1st.

## The KPI dictionary

Under "Governance", **KPI dictionary** lists every KPI by group (Activity, Finance, Quality indicators and Doctor scorecard) with its **Status**, the signed version, **What the code counts** (in plain words), its **Target** and a **History** link. A KPI with a proposal waiting shows **Waiting for signature**.

Select **History** (or the KPI's name on the page that opens) to read every signed version, newest first: the meaning, numerator, denominator, exclusions, target, who proposed it and who signed it.

### Propose a definition (quality team)

1. Open **KPI dictionary**, select **History** on the KPI, and select **Propose a definition**. The form starts with the signed wording.
2. Write the **Meaning** (at least 20 characters), and, if useful, the **Numerator**, **Denominator** and **Exclusions**.
3. Where the KPI has a target range, a **Target** field appears. Enter a whole number in the KPI's unit (the line under the field explains: for a percentage, 125 means 12.5%). A target outside the range is refused.
4. Write a **Reason** and select **Send for signature**.

The KPI then shows **Waiting for signature**. Only one proposal can wait for a KPI. If nothing is different from the signed version you are told "Nothing is different from the signed definition".

### Sign a definition (medical superintendent)

A proposal arrives in **Inbox** under "Approvals" as **KPI definition**. Open it: the proposed wording is beside the signed version, with what the code counts, the formula version and the target. Select **Approve** (and confirm with your password) to make it the next version, or **Reject** with a note to leave the dictionary as it was. You cannot sign your own proposal.

## The monthly pack

Under "Governance", **Monthly MIS** lists the packs by month with their audience (Live or Shadow), when they were built, **Built late** if so, when they are or were released, and how many KPIs have no number. Select a month to open it.

The pack page has three sections: **Activity**, **Finance** and **Quality indicators**. Each KPI shows its value, **Last month**, **Target** and **Signed v<n>**, or a badge. At the top is a line such as "5 of 32 KPIs have no number", and below it either "Released on …" or "Shared with heads of department and the president on …". Select **Print** for a paper copy.

### Release now (medical superintendent)

A live pack is released on its own three days after it is built. To release it sooner, open the pack, select **Release now**, write a **Reason** (at least 5 characters), select **Release the pack** and confirm with your password. The heads of department, the quality team and the president then see it, and doctors can no longer raise queries. A pack already released, or a shadow pack, cannot be released.

## Doctor scorecards

A scorecard is built for each doctor who in the month completed outpatient visits, was consultant of an admission or of a stay that ended, or operated. It shows the doctor's own numbers (outpatient consultations, new-patient consultations, admissions, stays ended, average length of stay, deaths, left against medical advice, surgeries, patient feedback average and complaints linked to the doctor's patients) with the same badges. The feedback average appears only from 5 answers.

The **department figure** shows the same numbers for the whole department, and only when the department has at least 3 doctors with a scorecard that month. Otherwise it says "Not shown: fewer than 3 doctors in the department", so that nobody can work out a colleague's numbers. A scorecard never shows another doctor's numbers.

### The doctor's window and queries

The doctor sees their own scorecard from the day it is built: under your name select **My scorecard**, choose the **Month**, and read it. The bell shows "Your scorecard for November 2026 is ready". The page says "Shared with your head of department and the president on …".

If a number looks wrong, before it is shared select **Raise a query**: write what you question (5 to 500 characters; **do not write patient names or numbers**) and select **Raise a query**. You may raise up to 3 queries on one scorecard. After the scorecard is shared the form is gone ("This scorecard was released, so queries can no longer be raised on it"). The medical superintendent answers each query once; the answer appears under the query. An answer does not change a number, and the release does not wait for open queries.

### Reading other doctors' scorecards

Under "Governance", **Scorecards** (heads of department, the president and the medical superintendent): choose a **Month**, then select a doctor. A head of department sees the doctors of their own department (if you do not see **Scorecards**, ask IT: the head-of-department role must be granted for the whole hospital, not for one unit), the president and the medical superintendent every doctor. They are shown only after the pack is released; the medical superintendent sees them from the day the pack is built.

### Answer a query (medical superintendent)

Under "Governance", **Scorecard queries** has the tabs **Open** and **Answered**. Select **Answer** on a query, write the answer (5 to 500 characters) and select **Send the answer**. An answer is kept and cannot be changed; a query already answered is refused.

## Shadow first, then live

At first every pack is built in **shadow**: only the medical superintendent sees it, so it can be checked beside the manual MIS, and no doctor is alerted. Under "Governance", **Monthly audience** (medical superintendent) says "The pack for December 2026 will be built for …". To start the live months, fill in **First live month** (this month or later, as YYYY-MM), write a **Reason**, select **Set the first live month** and confirm with your password. A month in the past is refused ("Choose this month or a later one"). A pack keeps the audience it was built with, and every setting is listed under **Settings**.

## Who sees what

| Role | Sees |
|---|---|
| Medical superintendent | Every pack (shadow too) from the day it is built, every scorecard from the day it is built, **Release now**, **Scorecard queries**, **Monthly audience**; signs definitions. |
| Quality team | The KPI dictionary and **Propose a definition**; released packs. |
| Head of department | The KPI dictionary, released packs, the released scorecards of the doctors of their own department (the department of their staff record), and **My scorecard** if they are a doctor. They need the role granted for the whole hospital: a role granted for one unit only shows none of the monthly MIS. |
| President | The KPI dictionary, released packs, every released scorecard. |
| Doctor | Their own scorecard from the day it is built, and **Raise a query**. |

## Messages you may see

| Message | What to do |
|---|---|
| A definition for this KPI is already waiting for the medical superintendent's signature. Wait for it to be decided. | Only one proposal can wait for a KPI. |
| Nothing is different from the signed definition. Change the text or the target first. | Change the wording or the target. |
| That target is outside the allowed range for this KPI / The target must be from … to … | Enter a target inside the range shown. |
| This is a shadow pack. It is never released: only you see it. | Set **Monthly audience** so that future packs are live. |
| This pack was already released. | Nothing to do. |
| This scorecard was released, so queries can no longer be raised on it. | Speak to the medical superintendent outside the system. |
| You have already raised 3 queries on this scorecard. That is the most. | Wait for the answers. |
| This query was already answered. Reload the page. | Reload. |
| Not done: your password was not confirmed. | Try again and type your password. |

## Not in the system yet

Infection rates (they show **No data source**), correcting a pack after it is built (a pack is never rebuilt), the pack by email, SMS or as a PDF file (use **Print**), targets for each department, and the hospital's own KPI document (the list here is provisional).
