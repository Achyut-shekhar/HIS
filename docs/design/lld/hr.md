# LLD: hr (staff, registrations, roster, attendance, leave, training, renewals, exit)

Checked against commit `de10916` on 2026-12-24. Route, table, kind, job and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 5.1 to 5.3. Shared rules: `roster-rules.js`, `attendance-rules.js`, `training-rules.js`, `exit-rules.js`, `shifts.js` ([shared.md](shared.md)). The login and role-grant side of HR 2 (portal access) is the platform admin API ([platform.md](platform.md), section 4).

## 1. Purpose and workflow steps

The hr module keeps the staff record, designations, professional registrations (needed before a clinical role can be granted), rosters and attendance, leave and shift swaps, training, renewal alerts and exit.

| Workflows step | Feature |
|---|---|
| Hospital HR 1 (onboarding: staff record, designation, department) | `staff`, `designations` (`createDepartment`) |
| HR 2 (portal access) | platform admin API; HR and IT separation of duties |
| Clinical roles need a verified professional registration | `registrations` |
| HR 3 (roster) | `workforce` (roster, staffing norms) |
| HR 4 (attendance) | `workforce` (attendance: punch import, mark by hand) |
| HR 5 (leave and swaps) | `workforce` (leave, swaps) |
| HR 6 (training) | `training` |
| HR 7 (renewals) | `renewals` |
| HR 8 (exit) | `exits` |

Decision records: [0004 staff logins and two-step login](../../decisions/0004-staff-logins-and-two-step-login.md), [0005 professional registration](../../decisions/0005-professional-registration.md), [0034 roster, attendance, leave](../../decisions/0034-roster-attendance-leave.md), [0035 training, renewals, exit](../../decisions/0035-training-renewals-exit.md). Mounted at `/api/v1/hr`. The frontend puts these screens in `features/workforce` and `features/admin` (staff, logins, departments).

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `staff` | Staff records (employee number, name, designation, department, status `ACTIVE`, `NOTICE`, `SUSPENDED`, `EXITED`); create and update with a version check; moving a person away (to `SUSPENDED`) ends every session of that login | `createStaff`, `updateStaff`, `listStaff`, `getStaff` |
| `designations` | Designations and departments (the lists the staff form and the grant screen use); IT adds departments directly (`hr.department.manage`) | `listDesignations`, `createDepartment` |
| `registrations` | A professional registration (council, number, validity) is entered by one person and verified by an HR manager (kind in section 6); a clinical role grant needs a current verified registration (database guard HIS10); revoke with a reason | `enterRegistration`, `createRegistration`, `revokeRegistration` |
| `workforce` (roster) | Staffing norms (target staff per shift), the weekly roster per unit or department (`DRAFT` then `PUBLISHED`), copy last week, amend with a reason, a note for each short shift at publishing, warnings for rest, hours and registration, no double booking across rosters | `createRoster`, `addEntries`, `copyFromPrevious`, `publishRoster`, `amendRoster`, `setNorm` |
| `workforce` (attendance) | Attendance from a punch file imported by HR (re-importing adds 0) or a mark by hand (nobody marks their own), matched to the roster as Present, Late, Absent, Not yet in, On leave, Left early; the card **Staff this shift** on the ward, ICU and emergency boards | `importPunches`, `markByHand`, `shiftStaff` |
| `workforce` (leave and swaps) | Leave with named covers (the reason is private to the person, HR and the decider); shift swaps agreed by both people then decided (kinds in section 6) | `requestLeave`, `recordLeave`, `cancelLeave`, `proposeSwap`, `agreeSwap` |
| `training` | Courses (eight starting courses) and the mandatory list per job title; sessions with seats, booking, attendance and results from the start until 7 days after, a completion made by the database, certificates from outside, void; **Training due**; **My training** | `createCourse`, `createRequirement`, `createSession`, `bookAttendees` |
| `renewals` | Renewal alerts (registrations at 60, 30 and 7 days and expired; mandatory certificates at 30 days and expired), **Expired registrations** (to the medical superintendent, acknowledged with a note) | `searchRenewals`, `searchAlerts`, `acknowledgeAlert` |
| `exits` | **Record exit** (re-authentication, never about oneself), change the last working day, withdraw, end access now, clearance items by owner; the nightly job completes the exit and ends access for good | `recordExit`, `changeLastWorkingDate`, `withdrawExit`, `endAccessNow`, `clearItem`, `reopenItem` |

Design notes:

- **Separation of duties.** HR creates staff records; IT creates logins and grants roles; nobody changes their own access; the database refuses the combinations (HIS07, HIS08, HIS09). Details: [decision 0004](../../decisions/0004-staff-logins-and-two-step-login.md).
- **Access ends at the exit time whatever the job does.** `access_ends_at` is checked on every request; the job `hr.staff_exit` (00:01) makes it final: completes the exit, sets the staff record to `EXITED`, revokes sessions, refresh tokens and every role grant, and sends the access `NOTIFY`. If the person was the last IT administrator the run ends `NEEDS_REVIEW` and a security event is written.
- **Lock order** for exit: `platform.admins`, the staff row, the exit row.
- **Dependencies.** hr uses the platform's admin and jobs engines and the approvals engine; billing and opd import hr's `index.js` for staff facts.

## 3. Routes

Mounted at `/api/v1/hr`. Generated from the `*.routes.js` files. Many roster, attendance, leave and training routes check the permission at the route and narrow the scope (a unit, or one's own records) in the service.


#### designations

Source: `backend/src/modules/hr/features/designations/designations.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/hr/designations` | hr.staff.read (hospital-wide) | - | - |
| GET | `/hr/departments` | hr.staff.read (hospital-wide) | - | - |
| POST | `/hr/departments` | hr.department.manage (hospital-wide) | - | `hr.department_create` |

#### exits

Source: `backend/src/modules/hr/features/exits/exits.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/hr/exits` | hr.exit.manage (hospital-wide) | yes | `hr.exit_record` |
| POST | `/hr/exits/search` | hr.exit.read (hospital-wide) | - | - |
| GET | `/hr/exits/:id` | hr.exit.read (hospital-wide) | - | - |
| POST | `/hr/exits/:id/last-working-date` | hr.exit.manage (hospital-wide) | - | - |
| POST | `/hr/exits/:id/withdraw` | hr.exit.manage (hospital-wide) | - | - |
| POST | `/hr/exits/:id/end-access` | hr.exit.manage (hospital-wide) | yes | - |
| POST | `/hr/exits/:id/clearance/:itemId/clear` | hr.exit.clear (hospital-wide) | - | - |
| POST | `/hr/exits/:id/clearance/:itemId/reopen` | hr.exit.manage (hospital-wide) | - | - |
| POST | `/hr/clearance/search` | hr.exit.clear (hospital-wide) | - | - |
| GET | `/hr/staff/:id/exit` | hr.exit.read (hospital-wide) | - | - |

#### registrations

Source: `backend/src/modules/hr/features/registrations/registrations.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/hr/staff/:id/registrations` | hr.staff.read (hospital-wide) | - | - |
| GET | `/hr/staff/:id/registrations/:registrationId` | hr.staff.read (hospital-wide) | - | - |
| POST | `/hr/staff/:id/registrations` | hr.staff.manage (hospital-wide); hr.staff.read (hospital-wide) | - | - |
| POST | `/hr/staff/:id/registrations/:registrationId/revoke` | hr.staff.manage (hospital-wide); hr.staff.read (hospital-wide) | yes | - |

#### renewals

Source: `backend/src/modules/hr/features/renewals/renewals.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/hr/renewals/search` | hr.renewal.read | - | - |
| POST | `/hr/renewals/alerts/search` | hr.renewal.read | - | - |
| GET | `/hr/renewals/expired-count` | hr.renewal.acknowledge | - | - |
| POST | `/hr/renewals/alerts/:id/acknowledge` | hr.renewal.acknowledge | - | - |

#### staff

Source: `backend/src/modules/hr/features/staff/staff.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/hr/staff` | hr.staff.read (hospital-wide) | - | - |
| GET | `/hr/staff/:id` | hr.staff.read (hospital-wide) | - | - |
| POST | `/hr/staff` | hr.staff.manage (hospital-wide); hr.staff.read (hospital-wide) | - | - |
| PATCH | `/hr/staff/:id` | hr.staff.manage (hospital-wide); hr.staff.read (hospital-wide) | - | - |

#### training

Source: `backend/src/modules/hr/features/training/training.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/hr/training/courses` | hr.training.read | - | - |
| POST | `/hr/training/courses` | hr.training.manage | - | `hr.training_course_create` |
| PATCH | `/hr/training/courses/:id` | hr.training.manage | - | - |
| GET | `/hr/training/requirements` | hr.training.read | - | - |
| POST | `/hr/training/requirements` | hr.training.manage | - | `hr.training_requirement_create` |
| POST | `/hr/training/requirements/:id/remove` | hr.training.manage | - | - |
| GET | `/hr/training/lookups` | hr.training.read | - | - |
| GET | `/hr/training/sessions` | hr.training.read | - | - |
| POST | `/hr/training/sessions` | hr.training.manage | - | `hr.training_session_create` |
| GET | `/hr/training/sessions/:id` | hr.training.read | - | - |
| PATCH | `/hr/training/sessions/:id` | hr.training.manage | - | - |
| POST | `/hr/training/sessions/:id/attendees` | hr.training.manage | - | `hr.training_attendee_book` |
| POST | `/hr/training/sessions/:id/attendees/remove` | hr.training.manage | - | - |
| POST | `/hr/training/sessions/:id/attendance` | hr.training.manage | - | - |
| POST | `/hr/training/sessions/:id/cancel` | hr.training.manage | - | - |
| POST | `/hr/training/due/search` | hr.training.read | - | - |
| POST | `/hr/training/completions` | hr.training.manage | - | `hr.training_completion_record` |
| POST | `/hr/training/completions/:id/void` | hr.training.manage | - | - |
| POST | `/hr/training/people/search` | any of: hr.training.manage \| hr.exit.manage | - | - |
| GET | `/hr/staff/:id/training` | hr.training.read | - | - |
| GET | `/hr/me/training` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |

#### workforce

Source: `backend/src/modules/hr/features/workforce/attendance.routes.js`, `backend/src/modules/hr/features/workforce/leave.routes.js`, `backend/src/modules/hr/features/workforce/roster.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/hr/attendance/search` | hr.attendance.read | - | - |
| POST | `/hr/attendance/imports` | hr.attendance.import | - | `hr.attendance_import` |
| GET | `/hr/attendance/imports` | hr.attendance.import | - | - |
| POST | `/hr/attendance/punches` | hr.attendance.mark | - | `hr.attendance_punch` |
| GET | `/hr/units/:unitId/shift-staff` | any of: hr.roster.read \| hr.attendance.read | - | - |
| GET | `/hr/me/leave` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/me/leave` | signed in only at route level (own records, or checked in the service; see the file header) | - | `hr.leave_request` |
| POST | `/hr/me/leave/cover-options` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/leave` | hr.leave.record (hospital-wide) | - | `hr.leave_record` |
| POST | `/hr/leave/cover-options` | hr.leave.record (hospital-wide) | - | - |
| POST | `/hr/leave/search` | any of: hr.leave.record \| hr.leave.approve \| hr.roster.write | - | - |
| GET | `/hr/leave/:id` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/leave/:id/cancel` | any of: hr.leave.record \| hr.roster.write | - | - |
| GET | `/hr/me/swaps` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/swaps/options` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/swaps` | signed in only at route level (own records, or checked in the service; see the file header) | - | `hr.swap_propose` |
| POST | `/hr/swaps/:id/agree` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/swaps/:id/decline` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/hr/swaps/:id/withdraw` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/hr/roster-scopes` | any of: hr.roster.read \| hr.staffing_norm.set | - | - |
| GET | `/hr/staffing-norms` | any of: hr.roster.read \| hr.staffing_norm.set | - | - |
| POST | `/hr/staffing-norms` | hr.staffing_norm.set | - | `hr.staffing_norm_set` |
| GET | `/hr/rosters` | hr.roster.read | - | - |
| POST | `/hr/rosters` | hr.roster.write | - | `hr.roster_create` |
| GET | `/hr/rosters/:id` | hr.roster.read | - | - |
| GET | `/hr/rosters/:id/candidates` | hr.roster.write | - | - |
| POST | `/hr/rosters/:id/entries` | hr.roster.write | - | `hr.roster_entries_add` |
| POST | `/hr/rosters/:id/entries/remove` | hr.roster.write | - | - |
| POST | `/hr/rosters/:id/copy-from-previous` | hr.roster.write | - | `hr.roster_copy` |
| POST | `/hr/rosters/:id/publish` | hr.roster.write | - | - |
| POST | `/hr/rosters/:id/amend` | hr.roster.write | - | `hr.roster_amend` |
| GET | `/hr/me/shifts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/hr.prisma`; ER diagram: [er/hr.md](../er/hr.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `designation` | cols: code, name, active | full | - | SELECT, INSERT, UPDATE; his_report SELECT |
| `designation_role` | FK: designation_id→designation, role_id→role | full | - | SELECT, INSERT, no UPDATE; his_report SELECT |
| `staff` | FK: designation_id→designation, department_id→department; state: status (hr_staff_status); cols: employee_no, full_name, joined_on, last_working_date | full | triggers: `staff_exit_guard` (HIS40) | SELECT, INSERT, UPDATE(6 columns); his_report SELECT |
| `professional_registration` | FK: staff_id→staff, verified_by_id→app_user, revoked_by_id→app_user; cols: council, registration_no, registered_on, valid_until | full | triggers: `professional_registration_guard` (HIS08); 9 CHECKs (`professional_registration_council_clean`, `professional_registration_number_shape`, `professional_registration_dates`, …) | SELECT, INSERT, UPDATE(6 columns); his_report SELECT |

Schema file `backend/prisma/schema/workforce-roster.prisma`; ER diagram: [er/workforce-roster.md](../er/workforce-roster.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_staffing_norm` | FK: unit_id→unit, department_id→department; cols: seq, patients_per_staff, minimum_staff, valid_from | full | triggers: `hr_staffing_norm_guard` (HIS39); 6 CHECKs (`hr_staffing_norm_one_scope`, `hr_staffing_norm_unit_shift`, `hr_staffing_norm_ratio`, …) | SELECT, INSERT, no UPDATE |
| `hr_roster` | FK: unit_id→unit, department_id→department; state: status (hr_roster_status); cols: week_start, published_at, published_by_id | full | triggers: `hr_roster_guard` (HIS39); 4 CHECKs (`hr_roster_one_scope`, `hr_roster_monday`, `hr_roster_published_shape`, …) | SELECT, INSERT, UPDATE(4 columns) |
| `hr_roster_entry` | FK: roster_id→hr_roster, staff_id→staff, leave_id→hr_leave; state: status (hr_roster_entry_status); cols: date, starts_at, ends_at, note | full | triggers: `hr_roster_entry_guard` (HIS39), `hr_roster_entry_bump_insert`, `hr_roster_entry_bump_update`; EXCLUDE: `hr_roster_entry_no_double_booking`; 4 CHECKs (`hr_roster_entry_removed_shape`, `hr_roster_entry_times`, `hr_roster_entry_note`, …) | SELECT, INSERT, UPDATE(7 columns) |
| `hr_roster_ack` | FK: roster_id→hr_roster; cols: date, required, rostered, note | full | triggers: `hr_roster_ack_guard` (HIS39); 2 CHECKs (`hr_roster_ack_note`, `hr_roster_ack_counts`) | SELECT, INSERT, no UPDATE |
| `hr_roster_amendment` | FK: roster_id→hr_roster; cols: reason | full | triggers: `hr_roster_amendment_guard` (HIS39); 1 CHECK (`hr_roster_amendment_reason`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/workforce-attendance.prisma`; ER diagram: [er/workforce-attendance.md](../er/workforce-attendance.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_attendance_import` | cols: file_name, added, already_there, refused | full | triggers: `hr_attendance_import_guard` (HIS39); 3 CHECKs (`hr_attendance_import_name`, `hr_attendance_import_counts`, `hr_attendance_import_refused_rows`) | SELECT, INSERT, no UPDATE |
| `hr_attendance_punch` | FK: staff_id→staff, import_id→hr_attendance_import; cols: punched_at, device_code, reason, recorded_by_id | stamp | triggers: `hr_attendance_punch_guard` (HIS39); 3 CHECKs (`hr_attendance_punch_device`, `hr_attendance_punch_reason`, `hr_attendance_punch_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/workforce-leave.prisma`; ER diagram: [er/workforce-leave.md](../er/workforce-leave.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_leave` | FK: staff_id→staff; state: type (hr_leave_type), status (hr_leave_status); cols: from_date, to_date, reason, decided_by_id | full | triggers: `hr_leave_guard` (HIS39); EXCLUDE: `hr_leave_no_overlap`; 5 CHECKs (`hr_leave_dates`, `hr_leave_reason`, `hr_leave_cancel_reason`, …) | SELECT, INSERT, UPDATE(6 columns) |
| `hr_leave_cover` | FK: leave_id→hr_leave, entry_id→hr_roster_entry, cover_staff_id→staff | full | triggers: `hr_leave_cover_guard` (HIS39) | SELECT, INSERT, no UPDATE |
| `hr_shift_swap` | FK: give_entry_id→hr_roster_entry, take_entry_id→hr_roster_entry, proposer_staff_id→staff, partner_staff_id→staff; state: status (hr_swap_status); cols: decline_note, agreed_at, agreed_by_id, decided_by_id | full | triggers: `hr_shift_swap_guard` (HIS39); 5 CHECKs (`hr_shift_swap_two_people`, `hr_shift_swap_two_shifts`, `hr_shift_swap_note`, …) | SELECT, INSERT, UPDATE(6 columns) |

Schema file `backend/prisma/schema/workforce-exit.prisma`; ER diagram: [er/workforce-exit.md](../er/workforce-exit.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_staff_exit` | FK: staff_id→staff; state: kind (hr_exit_kind), status (hr_exit_status); cols: notice_given_on, last_working_date, note, access_ends_at | full | triggers: `hr_staff_exit_guard` (HIS40); 5 CHECKs (`hr_staff_exit_reasons`, `hr_staff_exit_dates`, `hr_staff_exit_note`, …) | SELECT, INSERT, UPDATE(10 columns) |
| `hr_exit_clearance` | FK: exit_id→hr_staff_exit; state: outcome (hr_clearance_outcome); cols: cleared_at, cleared_by_id, note, reopen_reason | full | triggers: `hr_exit_clearance_guard` (HIS40); 4 CHECKs (`hr_exit_clearance_note`, `hr_exit_clearance_cleared_shape`, `hr_exit_clearance_dues_note`, …) | SELECT, INSERT, UPDATE(7 columns) |

Schema file `backend/prisma/schema/workforce-renewals.prisma`; ER diagram: [er/workforce-renewals.md](../er/workforce-renewals.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_renewal_alert` | FK: staff_id→staff; state: kind (hr_renewal_kind); cols: subject_id, valid_until, raised_on, resolved_on | full | triggers: `hr_renewal_alert_guard` (HIS40); 3 CHECKs (`hr_renewal_alert_threshold_kind`, `hr_renewal_alert_ack_whole`, `hr_renewal_alert_ack_only_expired_registration`) | SELECT, INSERT, UPDATE(4 columns) |

Schema file `backend/prisma/schema/workforce-training.prisma`; ER diagram: [er/workforce-training.md](../er/workforce-training.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `hr_training_course` | cols: code, name, validity_months, active | full | triggers: `hr_training_course_guard` (HIS40); 3 CHECKs (`hr_training_course_code`, `hr_training_course_name`, `hr_training_course_validity`) | SELECT, INSERT, UPDATE(4 columns) |
| `hr_training_requirement` | FK: course_id→hr_training_course, designation_id→designation; cols: active, starting_value | full | triggers: `hr_training_requirement_guard` (HIS40) | SELECT, INSERT, UPDATE(1 column) |
| `hr_training_session` | FK: course_id→hr_training_course; state: status (hr_training_session_status); cols: starts_at, ends_at, place, trainer | full | triggers: `hr_training_session_guard` (HIS40); 4 CHECKs (`hr_training_session_times`, `hr_training_session_capacity`, `hr_training_session_text`, …) | SELECT, INSERT, UPDATE(10 columns) |
| `hr_training_attendee` | FK: session_id→hr_training_session, staff_id→staff; state: result (hr_training_result); cols: marked_by_id, marked_at, removed_at, removed_by_id | full | triggers: `hr_training_attendee_guard` (HIS40), `hr_training_attendee_complete`; 3 CHECKs (`hr_training_attendee_result`, `hr_training_attendee_marked`, `hr_training_attendee_removed`) | SELECT, INSERT, UPDATE(6 columns) |
| `hr_training_completion` | FK: staff_id→staff, course_id→hr_training_course, session_id→hr_training_session, attendee_id→hr_training_attendee; cols: completed_on, valid_until, issuer, certificate_no | full | triggers: `hr_training_completion_guard` (HIS40); 3 CHECKs (`hr_training_completion_source`, `hr_training_completion_valid`, `hr_training_completion_void`) | SELECT, INSERT, UPDATE(3 columns) |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `hr_staff_status` | `ACTIVE`, `NOTICE`, `SUSPENDED`, `EXITED` |
| `hr_profession` | `MEDICAL`, `NURSING`, `PHARMACY` |
| `hr_registration_revoke_reason` | `ENTERED_IN_ERROR`, `SUSPENDED_BY_COUNCIL`, `REMOVED_FROM_REGISTER`, `OTHER` |
| `hr_roster_shift` | `MORNING`, `EVENING`, `NIGHT`, `GENERAL` |
| `hr_roster_status` | `DRAFT`, `PUBLISHED` |
| `hr_roster_entry_status` | `ON_DUTY`, `ON_LEAVE` |
| `hr_roster_entry_source` | `PLANNED`, `COVER`, `SWAP`, `AMENDED` |
| `hr_punch_source` | `DEVICE_FILE`, `MANUAL` |
| `hr_leave_type` | `CASUAL`, `SICK`, `EARNED`, `MATERNITY`, `OTHER` |
| `hr_leave_status` | `WAITING`, `APPROVED`, `REJECTED`, `WITHDRAWN`, `CANCELLED` |
| `hr_swap_status` | `PROPOSED`, `AGREED`, `DECLINED`, `WITHDRAWN`, `APPROVED`, `REJECTED` |
| `hr_exit_kind` | `RESIGNATION`, `RETIREMENT`, `TERMINATION`, `END_OF_CONTRACT`, `DEATH`, `OTHER` |
| `hr_exit_status` | `OPEN`, `COMPLETED`, `WITHDRAWN` |
| `hr_clearance_item` | `DEPARTMENT`, `IT`, `STORES`, `ACCOUNTS`, `HR` |
| `hr_clearance_outcome` | `CLEAR`, `DUES_NOTED` |
| `hr_renewal_kind` | `REGISTRATION`, `CERTIFICATE` |
| `hr_renewal_threshold` | `D60`, `D30`, `D7`, `EXPIRED` |
| `hr_training_session_status` | `SCHEDULED`, `HELD`, `CANCELLED` |
| `hr_training_attendance` | `NOT_MARKED`, `ATTENDED`, `ABSENT` |
| `hr_training_result` | `PASSED`, `FAILED` |
| `hr_completion_source` | `SESSION`, `EXTERNAL` |


Guard codes on these tables (read from the migrated database): HIS08 (the professional registration guard: frozen or owner-only changes), HIS39 (roster, attendance, leave and swaps), HIS40 (the staff record, training, renewals, exit). HIS10 (a clinical role needs a current verified registration) sits on `user_role` ([platform.md](platform.md), section 16); HIS40 also guards the end of access on `app_user`.

## 5. State machines

**Staff status**: a person is `ACTIVE`; recording an exit makes `ACTIVE` become `NOTICE` (`SUSPENDED` stays `SUSPENDED`); withdrawing the exit returns `NOTICE` to `ACTIVE`; the nightly job sets `EXITED` after the last working date (`exit-rules.js`). `EXITED` is final: a person who left is not reopened.

```mermaid
stateDiagram-v2
    [*] --> ACTIVE
    ACTIVE --> NOTICE : exit recorded
    NOTICE --> ACTIVE : exit withdrawn
    ACTIVE --> SUSPENDED : set by HR
    NOTICE --> SUSPENDED : set by HR
    NOTICE --> EXITED : last working date passed
    SUSPENDED --> EXITED : last working date passed
    EXITED --> [*]
```

**Exit**:

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> COMPLETED
  OPEN --> WITHDRAWN
  COMPLETED --> [*]
  WITHDRAWN --> [*]
```


**Roster**:

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PUBLISHED
  PUBLISHED --> [*]
```


**Leave** and **shift swap** (also guarded in the database, HIS39):

```mermaid
stateDiagram-v2
  [*] --> WAITING
  WAITING --> APPROVED
  WAITING --> REJECTED
  WAITING --> WITHDRAWN
  APPROVED --> CANCELLED
  REJECTED --> [*]
  WITHDRAWN --> [*]
  CANCELLED --> [*]
```


```mermaid
stateDiagram-v2
  [*] --> PROPOSED
  PROPOSED --> AGREED
  PROPOSED --> DECLINED
  PROPOSED --> WITHDRAWN
  AGREED --> APPROVED
  AGREED --> REJECTED
  AGREED --> WITHDRAWN
  DECLINED --> [*]
  WITHDRAWN --> [*]
  APPROVED --> [*]
  REJECTED --> [*]
```


**Training session**:

```mermaid
stateDiagram-v2
  [*] --> SCHEDULED
  SCHEDULED --> HELD
  SCHEDULED --> CANCELLED
  HELD --> [*]
  CANCELLED --> [*]
```


## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `hr.professional_registration` | Professional registration | `hr.registration.verify` | `hr.staff.read` | `hr.registration` | yes | no | `backend/src/modules/hr/features/registrations/registration.kind.js` |
| `hr.leave` | Leave | `hr.leave.approve` | `hr.leave.record` | `hr.roster` | yes | no | `backend/src/modules/hr/features/workforce/leave.kind.js` |
| `hr.shift_swap` | Shift swap | `hr.swap.approve` | `hr.swap.approve` | `hr.roster` | yes | no | `backend/src/modules/hr/features/workforce/swap.kind.js` |


`apply` in short: `hr.professional_registration` marks the registration verified (the second person must not be the one who entered it; HR manager); `hr.leave` approves leave (nursing superintendent, head of department or HR manager decide); `hr.shift_swap` approves a swap both people agreed to.

## 7. Jobs, signals and measures

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `hr.renewal_alerts` | Raise renewal alerts | `15 0 * * *` (daily 00:15) | DATE | 03:00 on the key's day | module `/hr` |
| `hr.staff_exit` | End access of staff who have left | `1 0 * * *` (daily 00:01) | DATE | 02:00 on the key's day | module `/hr` |


| Kind | Code |
|---|---|
| red-flag signal | `hr.registration_expired` |


`hr.renewal_alerts` raises renewal alerts for registrations and mandatory certificates (60, 30, 7 days and expired). The signal `hr.registration_expired` feeds the president's red flags ([mis.md](mis.md)).

## 8. Frontend screens

HR work is in `features/workforce` (roster, attendance, leave, swaps, training, renewals, exit) and `features/admin` (staff, logins, departments, background jobs, approvals inbox pages).

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/admin/staff` | `StaffListPage` | Staff | `hr.staff.read` (hospital-wide) |
| `/admin/staff/:staffId` | `StaffPage` | (reached from another page) | `hr.staff.read` (hospital-wide) |
| `/admin/staff/new` | `NewStaffPage` | New staff | `hr.staff.read` (hospital-wide) + `hr.staff.manage` (hospital-wide) |
| `/admin/staff/:staffId/edit` | `EditStaffPage` | (reached from another page) | `hr.staff.read` (hospital-wide) + `hr.staff.manage` (hospital-wide) |
| `/admin/departments` | `DepartmentsPage` | Departments | `hr.staff.read` (hospital-wide) + `hr.department.manage` (hospital-wide) |
| `/admin/logins` | `LoginsListPage` | Logins | `platform.users.read` (hospital-wide) |
| `/admin/logins/:loginId` | `LoginDetailPage` | (reached from another page) | `platform.users.read` (hospital-wide) |
| `/admin/jobs` | `JobsPage` | Background jobs | `platform.jobs.read` (hospital-wide) |
| `/workforce/rosters` | `RostersPage` | Rosters | `hr.roster.read` |
| `/workforce/rosters/:rosterId` | `RosterPage` | (reached from another page) | `hr.roster.read` |
| `/workforce/staffing-norms` | `NormsPage` | Staffing norms | guard RequireNormsReader |
| `/workforce/attendance` | `AttendancePage` | Attendance | guard RequireAny |
| `/workforce/attendance/import` | `ImportPunchesPage` | Import punches | guard RequireAny |
| `/workforce/me` | `MyShiftsPage` | My shifts and leave | any signed-in login |
| `/workforce/leave` | `LeaveListPage` | Leave | guard RequireAnyPermission |
| `/workforce/leave/:leaveId` | `LeavePage` | (reached from another page) | guard RequireAnyPermission |
| `/workforce/leave/new` | `RecordLeavePage` | (reached from another page) | guard RequireAnyPermission + `hr.leave.record` |
| `/workforce/my-training` | `MyTrainingPage` | My training | any signed-in login |
| `/workforce/training` | `CalendarPage` | Training calendar | `hr.training.read` |
| `/workforce/training/sessions/:sessionId` | `SessionPage` | (reached from another page) | `hr.training.read` |
| `/workforce/training/due` | `DuePage` | Training due | `hr.training.read` |
| `/workforce/training/people/:staffId` | `PersonTrainingPage` | (reached from another page) | `hr.training.read` |
| `/workforce/training/courses` | `CoursesPage` | Courses | `hr.training.read` |
| `/workforce/renewals` | `RenewalsPage` | Renewals | `hr.renewal.read` (hospital-wide) |
| `/workforce/expired-registrations` | `ExpiredRegistrationsPage` | Expired registrations | `hr.renewal.read` (hospital-wide) |
| `/workforce/exits` | `ExitsPage` | Exits | `hr.exit.read` (hospital-wide) |
| `/workforce/exits/:exitId` | `ExitPage` | (reached from another page) | `hr.exit.read` (hospital-wide) |
| `/workforce/clearance` | `ClearancePage` | Clearance | `hr.exit.clear` (hospital-wide) |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `access_already_ended` | 409: the login's access has already ended, so the date cannot change and the exit cannot be withdrawn |
| `attendance_window_closed` | 409 { opensAt, closesAt }: attendance is recorded after the session starts and within 7 days after it ends |
| `clearance_not_yours` | 403: this clearance item is cleared by another function |
| `conflict` | - |
| `cover_unavailable` | 409 { shifts: [entryId] }: a named cover is no longer free, rosterable or has an overlapping duty; approval is refused |
| `double_booked` | 409 { entries: [{ index, staffId, date, shift }] }: the person is already on duty on an overlapping shift (any roster) |
| `duplicate` | a record with the same unique value exists |
| `exit_not_allowed` | 409 { reason: "STAFF_EXITED" }: a person who has left is never given another exit (a new staff record is made, TE12) |
| `exit_not_open` | 409: the exit is completed or withdrawn, so it cannot be changed, withdrawn or have access ended |
| `exit_open` | 409 { exitId }: this person already has an open exit |
| `forbidden` | - |
| `last_working_date_not_allowed` | 422 { reason: "BEFORE_NOTICE" \| "BEFORE_TODAY" } |
| `leave_dates_not_allowed` | 422 { reason: "TO_BEFORE_FROM" \| "TOO_LONG" \| "TOO_EARLY" }: the dates break a leave rule (leaveDateProblem) |
| `leave_not_cancellable` | 409: only approved leave can be cancelled, and only before its first day |
| `leave_overlaps` | 409 { leaveId }: this person already has leave (waiting or approved) on some of these days |
| `no_staff_record` | 403: this login is not linked to an active staff record, so there are no shifts or leave of its own |
| `not_rosterable` | 409 { entries: [{ index, reason: NOT_ROSTERABLE_REASONS }] }: this person cannot be rostered on that date and shift |
| `own_attendance` | 403: nobody marks their own attendance |
| `own_record` | 403: nobody records training attendance or a certificate, an exit, a clearance or an acknowledgement about themselves |
| `punch_file_too_large` | 413 { reason: "TOO_LARGE" \| "TOO_MANY_ROWS", limit }: the punch file is over 2 MB or 20,000 rows; nothing was read |
| `punch_not_allowed` | 422 { reason: "IN_THE_FUTURE" \| "TOO_OLD" \| "AFTER_LAST_WORKING_DAY" }: the manual punch's time is not allowed |
| `registration_expired` | 409 { validUntil, today }: its last valid day has passed; reject it, and HR enters the renewed one |
| `roster_exists` | 409 { rosterId }: this unit or department already has a roster for that week |
| `roster_not_draft` | 409: the roster is published; change it by amending, leave or a swap |
| `roster_shortfall` | 409 { shortfalls: [{ date, shift, required, rostered }] }: publishing or amending needs each of these acknowledged with a note |
| `roster_week_not_allowed` | 422: the week is not a Monday, or is before this week or more than 8 weeks ahead |
| `self_change_forbidden` | 403: nobody changes their own login or roles through the admin screens |
| `session_full` | 409 { seatsLeft }: the session has no seat for everyone asked for |
| `session_not_open` | 409: the session is cancelled, already started (for booking and cancelling) or not scheduled |
| `swap_not_open` | 409: the swap is not in a state that allows this (already agreed, declined, withdrawn or decided) |
| `swap_unavailable` | 409 { reason: SWAP_REFUSALS }: the swap can no longer be done (a shift changed, a person on leave or not active, overlapping duty) |
| `training_not_bookable` | 409 { staffIds }: those people are not active, leave before the session, or are already booked |

