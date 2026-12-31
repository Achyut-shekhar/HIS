# LLD: quality (incidents, death/LAMA/referral reviews, feedback and complaints, the patient page)

Checked against commit `de10916` on 2026-12-24. Route, table, job, signal and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 5.9 and 7.7. Shared rules: `incident-rules.js`, `feedback-rules.js`, `stay-end-rules.js` (review rules), `alert-rules.js` ([shared.md](shared.md)). The alert engine itself is in [platform.md](platform.md), section 13.

## 1. Purpose and workflow steps

The quality module owns the Quality and governance rows that are cases with an owner and a deadline: incident reports, the death, LAMA and referral reviews, patient feedback and complaints. It is mounted at `/api/v1/quality`. The patient feedback page is a second process in the same backend package (section 10).

| Workflows row (Quality and governance) | Feature |
|---|---|
| Incident reporting | `incidents` |
| Death and LAMA review | `reviews` (cases opened by the inpatient and emergency modules through `openReviewCase`) |
| Feedback and complaints | `feedback`, `complaints`, the patient server |
| Alerts | the platform engine; this module raises `quality.serious_incident` and `quality.complaint` |
| Daily digest, Monthly MIS | [mis.md](mis.md); this module registers signals and monthly measures |
| Discharge 7 (feedback after departure by SMS) | **not built**: needs patient SMS; the printed QR slip is the way in |

Decision records: [0029 stay ends](../../decisions/0029-stay-ends.md) (reviews), [0038 incidents and alerts](../../decisions/0038-incidents-alerts.md), [0039 feedback and complaints](../../decisions/0039-feedback-complaints.md).

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `incidents` | Any staff login reports an incident (**Report an incident**, **My incidents**); the quality team grades severity, names an investigator and a due date; the investigator records findings and gives actions to owners; the quality team closes with a note the reporter reads, or declines. An incident is confidential: the reporter's name is shown only to readers; a guessed id is a 404. A serious incident raises an alert | `report`, `grade`, `changeInvestigator`, `changeDueDate`, `recordFindings`, `addAction`, `addNote`, `close`, `decline` |
| `reviews` | Each death, LAMA or referral (from the inpatient end record or the emergency disposition) opens a review case automatically (`openReviewCase`, in the event's own transaction); the committee reviews within 7 days, records findings and actions, adds addenda, and closes; a review of a withdrawn end is voided. The case carries only the medico-legal flag, never any MLC detail | `listReviews`, `getReview`, `addAddendum`, `markDone`, `listActions` |
| `feedback` | The QR **feedback slip** printed on a completed OPD visit and at discharge (valid to the 7th day after the service date, no patient data on it); the **paper form** entered by staff; the state of a visit or stay; reports **Feedback scores** (by department and by doctor from 5 answers), **Feedback comments**, **Complaint times** | `makeLink`, `enterPaper`, `sourceStatus`, `scores`, `comments`, `complaintsReport` |
| `complaints` | Complaints from the patient form, from a low score (overall 1 or 2, `LOW_SCORE_MAX`) or recorded by staff; routed to the head of the department with a reply due date 7 days later and an alert; reply, close, reassign, change due date, withdraw, add note; numbers from the gap-free series `quality.complaint`; the job `quality.complaint_intake` brings in what the patient page stored | `record`, `reply`, `close`, `reassign`, `changeDueDate`, `withdraw`, `addNote` |

Design notes:

- **Confidentiality and scope**: incidents and complaints are visible to the roles named in their permissions; services narrow by department or ownership, so a guessed id outside scope is a 404.
- **Dependencies.** Quality imports only patients (through its `index.js`) and the platform alert engine and numbering. It is called by inpatient and emergency (`openReviewCase`, voiding a review).

## 3. Routes

Mounted at `/api/v1/quality`. Generated from the `*.routes.js` files.


#### complaints

Source: `backend/src/modules/quality/features/complaints/complaints.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/quality/complaints` | quality.complaint.record | - | `quality.complaint_record` |
| POST | `/quality/complaints/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/complaints/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/complaints/lookups` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/complaints/:id` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/complaints/:id/reply` | quality.complaint.manage (hospital-wide) | - | `quality.complaint_note` |
| POST | `/quality/complaints/:id/close` | quality.complaint.manage (hospital-wide) | - | `quality.complaint_note` |
| POST | `/quality/complaints/:id/reassign` | quality.complaint.manage (hospital-wide) | - | `quality.complaint_note` |
| POST | `/quality/complaints/:id/due-date` | quality.complaint.manage (hospital-wide) | - | `quality.complaint_note` |
| POST | `/quality/complaints/:id/withdraw` | quality.complaint.manage (hospital-wide) | - | `quality.complaint_note` |
| POST | `/quality/complaints/:id/notes` | signed in only at route level (own records, or checked in the service; see the file header) | - | `quality.complaint_note` |

#### feedback

Source: `backend/src/modules/quality/features/feedback/feedback.reports.routes.js`, `backend/src/modules/quality/features/feedback/feedback.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/quality/feedback/lookups` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/feedback/scores` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/feedback/comments` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/feedback/complaints-report` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/feedback/links` | quality.feedback.slip | - | `quality.feedback_link` |
| POST | `/quality/feedback/paper` | quality.feedback.slip | - | `quality.feedback_paper` |
| POST | `/quality/feedback/sources/status` | quality.feedback.slip | - | - |

#### incidents

Source: `backend/src/modules/quality/features/incidents/incidents.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/quality/incidents` | signed in only at route level (own records, or checked in the service; see the file header) | - | `quality.incident.report` |
| POST | `/quality/incidents/mine/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/incidents/work/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/incidents/search` | quality.incident.read (hospital-wide) | - | - |
| GET | `/quality/incidents/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/incidents/lookups` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/incident-people` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/incident-actions/search` | quality.incident.read (hospital-wide) | - | - |
| GET | `/quality/incidents/:id` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/incidents/:id/grade` | quality.incident.manage (hospital-wide) | - | - |
| POST | `/quality/incidents/:id/investigator` | quality.incident.manage (hospital-wide) | - | `scope` |
| POST | `/quality/incidents/:id/due-date` | quality.incident.manage (hospital-wide) | - | `scope` |
| POST | `/quality/incidents/:id/findings` | quality.incident.manage (hospital-wide) | - | `scope` |
| POST | `/quality/incidents/:id/actions` | quality.incident.manage (hospital-wide) | - | `scope` |
| POST | `/quality/incidents/:id/notes` | quality.incident.manage (hospital-wide) | - | `scope` |
| POST | `/quality/incidents/:id/close` | quality.incident.manage (hospital-wide) | - | - |
| POST | `/quality/incidents/:id/decline` | quality.incident.manage (hospital-wide) | - | - |
| POST | `/quality/incident-actions/:id/done` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/quality/incident-actions/:id/drop` | quality.incident.manage (hospital-wide) | - | - |

#### reviews

Source: `backend/src/modules/quality/features/reviews/reviews.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/quality/reviews` | quality.review.read (hospital-wide) | - | - |
| GET | `/quality/review-owners` | quality.review.write (hospital-wide) | - | - |
| GET | `/quality/reviews/:id` | quality.review.read (hospital-wide) | - | - |
| PUT | `/quality/reviews/:id/draft` | quality.review.write (hospital-wide) | - | - |
| POST | `/quality/reviews/:id/close` | quality.review.write (hospital-wide) | - | - |
| POST | `/quality/reviews/:id/addendum` | quality.review.write (hospital-wide) | - | `quality.review.addendum` |
| POST | `/quality/review-actions/:id/done` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/quality/review-actions` | quality.review.read (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/quality.prisma`; ER diagram: [er/quality.md](../er/quality.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `case_review` | FK: ed_disposition_id→ed_disposition, patient_id→patient, department_id→department, end_record_id→ip_end_record +1; cols: kind, status, event_at, due_date | full | triggers: `case_review_guard` (HIS33), `case_review_close_after_end` (HIS33); 1 CHECK (`case_review_shape`) | SELECT, INSERT, UPDATE(14 columns) |
| `case_review_action` | FK: review_id→case_review, owner_staff_id→staff; cols: text, due_date, status, done_at | full | triggers: `case_review_action_guard` (HIS33); 1 CHECK (`case_review_action_shape`) | SELECT, INSERT, UPDATE(5 columns) |
| `case_review_addendum` | FK: review_id→case_review, added_by_staff_id→staff; cols: text, added_at | full | triggers: `case_review_addendum_guard` (HIS33); 1 CHECK (`case_review_addendum_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/incidents.prisma`; ER diagram: [er/incidents.md](../er/incidents.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `qa_incident` | FK: reported_by_staff_id→staff, unit_id→unit, patient_id→patient, graded_by_staff_id→staff +4; cols: number, reported_at, occurred_at, category | full | triggers: `qa_incident_guard` (HIS42); 1 CHECK (`qa_incident_shape`) | SELECT, INSERT, UPDATE(18 columns) |
| `qa_incident_action` | FK: incident_id→qa_incident, owner_staff_id→staff, dropped_by_staff_id→staff; cols: description, due_on, status, done_note | full | triggers: `qa_incident_action_guard` (HIS42); 1 CHECK (`qa_incident_action_shape`) | SELECT, INSERT, UPDATE(6 columns) |
| `qa_incident_event` | FK: incident_id→qa_incident, by_staff_id→staff; cols: kind, at, note | full | triggers: `qa_incident_event_guard` (HIS42); 1 CHECK (`qa_incident_event_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/feedback.prisma`; ER diagram: [er/feedback.md](../er/feedback.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `qa_feedback_link` | FK: encounter_id→encounter, admission_id→admission, patient_id→patient, department_id→department +2; cols: token_hash, kind, service_date, expires_on | full | triggers: `qa_feedback_link_guard` (HIS43); 1 CHECK (`qa_feedback_link_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `qa_feedback_response` | FK: link_id→qa_feedback_link, encounter_id→encounter, admission_id→admission, patient_id→patient +2; cols: kind, service_date, channel, overall | full | triggers: `qa_feedback_response_guard` (HIS43); 1 CHECK (`qa_feedback_response_shape`) | SELECT, INSERT, no UPDATE |
| `qa_complaint` | FK: department_id→department, patient_id→patient, encounter_id→encounter, admission_id→admission +5; cols: number, source, received_via, category | full | triggers: `qa_complaint_guard` (HIS43); 1 CHECK (`qa_complaint_shape`) | SELECT, INSERT, UPDATE(15 columns) |
| `qa_complaint_event` | FK: complaint_id→qa_complaint, by_staff_id→staff; cols: kind, at, note | full | triggers: `qa_complaint_event_guard` (HIS43); 1 CHECK (`qa_complaint_event_shape`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|


Guard codes: HIS33 (review cases tied to stay ends), HIS42 (incidents), HIS43 (complaints, feedback links and responses: four guards).

## 5. State machines

**Incident** (`INCIDENT_TRANSITIONS` in `shared/src/incident-rules.js`: each action with the states it may come from):

```mermaid
stateDiagram-v2
  [*] --> REPORTED
  REPORTED --> INVESTIGATING: GRADE
  INVESTIGATING --> FINDINGS_RECORDED: RECORD_FINDINGS
  FINDINGS_RECORDED --> CLOSED: CLOSE
  REPORTED --> DECLINED: DECLINE
  INVESTIGATING --> DECLINED: DECLINE
  CLOSED --> [*]
  DECLINED --> [*]
```


**Complaint** (`COMPLAINT_TRANSITIONS` in `feedback-rules.js`):

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> REPLIED
  OPEN --> CLOSED
  OPEN --> WITHDRAWN
  REPLIED --> CLOSED
  REPLIED --> WITHDRAWN
  CLOSED --> [*]
  WITHDRAWN --> [*]
```


**Review case**: `OPEN`, then `CLOSED` or `VOID`; each review action is `OPEN` or `DONE`. **Feedback link**: `OPEN`, then `USED` (one submission) or `VOID`.

## 6. Approval kinds

None.

## 7. Jobs, signals, measures and alerts

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `quality.complaint_intake` | Alert heads of department to new complaints | `*/5 * * * *` (every 5 min) | TICK | overdue after 30 min without a success | module `/quality` |


Alert kinds raised here (portal channel only): `quality.serious_incident` and `quality.complaint` (see [platform.md](platform.md), section 13, for the levels and timing). Signals and monthly measures:

| Kind | Code |
|---|---|
| red-flag signal | `quality.review_overdue` |
| red-flag signal | `quality.incident_overdue` |
| red-flag signal | `quality.complaint_overdue` |
| monthly measure | `qa.incidents` (hospital) |
| monthly measure | `qa.incidents_serious` (hospital) |
| monthly measure | `qa.falls` (hospital) |
| monthly measure | `qa.medication_errors` (hospital) |
| monthly measure | `qa.pressure_injuries` (hospital) |
| monthly measure | `qa.reviews_due` (hospital) |
| monthly measure | `qa.reviews_on_time` (hospital) |
| monthly measure | `qa.complaints_due` (hospital) |
| monthly measure | `qa.complaints_replied_on_time` (hospital) |
| monthly measure | `qa.complaints_linked` (hospital and per doctor) |
| monthly measure | `qa.feedback_answers` (hospital and per doctor) |
| monthly measure | `qa.feedback_score_sum` (hospital and per doctor) |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/quality/incidents/report` | `ReportIncidentPage` | Report an incident | any signed-in login |
| `/quality/incidents/mine` | `MyIncidentsPage` | My incidents | any signed-in login |
| `/quality/incidents` | `IncidentsPage` | Incidents | `quality.incident.read` (hospital-wide) |
| `/quality/incidents/overdue-actions` | `OverdueActionsPage` | Overdue incident actions | `quality.incident.read` (hospital-wide) |
| `/quality/incidents/:incidentId` | `IncidentPage` | (reached from another page) | any signed-in login |
| `/quality/complaints` | `ComplaintsPage` | Complaints / My department's complaints | guard RequireAnyPermission |
| `/quality/complaints/:id` | `ComplaintPage` | (reached from another page) | any signed-in login |
| `/quality/feedback/scores` | `ScoresPage` | Feedback scores | guard RequireAnyPermission |
| `/quality/feedback/comments` | `CommentsPage` | Feedback comments | guard RequireAnyPermission |
| `/quality/feedback/complaint-times` | `ComplaintTimesPage` | Complaint times | guard RequireAnyPermission |
| `/quality/complaints/new` | `RecordComplaintPage` | Record a complaint | `quality.complaint.record` |
| `/quality/reviews` | `ReviewsPage` | Reviews | `quality.review.read` |
| `/quality/reviews/:reviewId` | `ReviewPage` | (reached from another page) | `quality.review.read` |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `action_not_open` | 409: the action is done or dropped already |
| `action_owner_not_allowed` | 422 { reason: PERSON_REFUSALS }: this person cannot own an action (not on active duty with a login) |
| `actions_open` | 409 { count }: closing needs every action done or dropped |
| `complaint_due_not_allowed` | 422 { reason: DUE_DATE_PROBLEMS }: before it was received, or over 30 days after |
| `complaint_not_open` | 409: the complaint is closed or withdrawn, so it no longer changes |
| `complaint_reply_first` | 409: a complaint whose patient wanted contact is replied to before it is closed |
| `complaint_wrong_state` | 409: the complaint is not in a state that allows this (replied already, or another person moved it first); reload |
| `conflict` | - |
| `feedback_already_received` | 409: the visit or stay already has an answer, so it gets no slip and no paper form |
| `feedback_date_not_allowed` | 422 { reason: PAPER_DATE_PROBLEMS }: the date on the paper form is in the future, over 30 days old, or before the visit or the end of the stay |
| `feedback_not_allowed` | 422 { reason: SLIP_REFUSALS }: this visit or stay gets no slip or paper form |
| `incident_due_not_allowed` | 422 { reason: DUE_DATE_PROBLEMS }: the investigation due date is before today or more than 90 days ahead |
| `incident_not_open` | 409: the incident is CLOSED or DECLINED, so it no longer changes |
| `incident_time_not_allowed` | 422 { reason: INCIDENT_TIME_PROBLEMS }: the time of the event is in the future or more than 90 days before the report |
| `incident_wrong_state` | 409: the incident is not in a state that allows this (another person moved it first); reload |
| `investigator_not_allowed` | 422 { reason: PERSON_REFUSALS }: this person cannot be the investigator (the reporter, or not on active duty with a login) |
| `no_staff_record` | 403: this login is not linked to an active staff record, so there are no shifts or leave of its own |
| `not_action_owner` | 403: only the action's owner marks it done |
| `note_version_stale` | 409: another nurse saved this note since you opened it; reload |
| `own_incident` | 403 { reason: OWN_INCIDENT_REASONS }: the reporter never grades, investigates, records findings, declines or closes their own report; the investigator |
| `review_action_done` | 409: the action is marked done already |
| `review_closed` | 409: a closed or void review is frozen; only an addendum is added to a closed one |
| `review_not_closable` | 409 { missing: [{ code, text }] } (REVIEW_CLOSE_BLOCK_CODES): the meeting date, findings or classification is missing |


## 10. The patient feedback server

A patient reaches only this process (`backend/src/patient-server.js`, code in `backend/src/patient/`; port 4200 by default, `/papi/v1`), with no login and no cookie. Its page is `frontend/patient` (Vite on 5175 in development; built to `frontend/dist-patient`).

- It loads its own configuration first, which deletes every environment variable it does not need (`patient/config.js`), and connects as the database login `his_patient`.
- It imports nothing from `platform/` or `modules/` (an ESLint rule): there is no code path from it to the staff API.
- `his_patient` has no table grants. It may only execute two `SECURITY DEFINER` SQL functions, `his_feedback_open` (checks the slip token and returns what the page may show) and `his_feedback_submit` (stores the answers).
- Routes: `GET /papi/v1/health`, `POST /papi/v1/feedback/open`, `POST /papi/v1/feedback/submit` (origin check on POST, a 12 kB JSON body, rate limits in `patient/limits.js`). The slip token is in the address fragment (`#t=<token>`), which the page removes from the address bar and the history before anything else happens; it is sent in the request body, never in a cookie, and the database sees only its hash. Schemas: `shared/src/contracts/patient-feedback.js`.
- The worker's job `quality.complaint_intake` (every 5 minutes) turns a low score or a complaint stored by the patient page into a staff-side complaint.
