# LLD: mis (red flags, frozen daily numbers, the 9:00 digest, the monthly pack, scorecards)

Checked against commit `de10916` on 2026-12-24. Route, table, job, kind and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 5.9 and 7.8. Shared rules: `red-flag-rules.js`, `mis-rules.js`, `kpi-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

The mis module produces what the president and the medical superintendent read: red flags with owners, the day's numbers frozen at 00:30, the digest at 09:00, and the monthly pack with quality indicators and doctor scorecards. It owns no hospital work of its own: the modules that own the data register their signals and measures with it. Mounted at `/api/v1/mis`. It adds the role `president` (two-step login required, no patient permission).

| Workflows row | Feature |
|---|---|
| Daily digest (Quality and governance; the daily cycle: Midnight, 9:00) | `snapshots`, `digest`, `red-flags` |
| Monthly MIS (Quality and governance; the daily cycle: day 1 of each month) | `kpis`, `monthly`, `scorecards` |
| Operations board (the morning meeting) | not in this module (the inpatient operations board is in [inpatient.md](inpatient.md)) |

Decision records: [0040 red flags and the digest](../../decisions/0040-red-flags-digest.md), [0041 monthly MIS](../../decisions/0041-monthly-mis.md).

## 2. How the pieces fit

- **Catalogues in shared, definitions in modules.** `shared/src/red-flag-rules.js` (the red-flag signals), `shared/src/mis-rules.js` (the 15 daily measures) and `shared/src/kpi-rules.js` (the 42 provisional KPIs and the 30 monthly measures) hold codes, labels, units and defaults. Each module that owns the data returns `signals`, `measures` and `monthly` definitions on its module object; `backend/src/modules/index.js` collects them and passes them to `createMisModule`. `registry.js` throws at start when a definition has a code that is not in its catalogue, is defined twice or has no function. A catalogue code with no definition is skipped at evaluation and logged as "not registered", and `backend/test/mis-catalogue.test.js` proves that every code has one.
- **No patient data.** Every table has no `patient_id`; a count is a whole number (paise for money), a flag carries a code and up to 50 item ids. Append-only tables: `his_app` has INSERT and SELECT only, and a guard trigger (HIS44) raises on UPDATE and DELETE as a backstop; a signer who proposed a definition or an answerer who asked a query is refused by HIS09.

## 3. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `red-flags` | The red-flag rules (threshold, level, owner, on or off) changed by the medical superintendent as **dated versions** (version 1 of each is the catalogue default, from the platform seed); **Red flags now** evaluates every rule live; each digest flag keeps the rule version it fired under | `listRules`, `newVersion`, `ownerOptions`, evaluation in `evaluate.js` |
| `snapshots` | The job `mis.daily_snapshot` (00:30) freezes the 15 daily numbers of yesterday, inserted once and never changed; a 7-day recount shows a later (back-dated) record as a **restatement**, the frozen value staying; **Daily numbers** (a range of at most 92 days) | `freezeDate`, `recountBefore`, `search` |
| `digest` | The job `mis.digest` (09:00) builds the digest of the date: yesterday's numbers with the average of the 7 days before, the restatements since the previous digest, the red flags that fired. **Shadow** for the medical superintendent until the president's start date is set (**Digest audience**), then live for the president (alert kind `mis.digest`); **Today's digest**, **Past digests** | `buildDigest`, `search`, `getDigest`, `getSetting`, `changeSetting` |
| `kpis` | The **KPI dictionary**: definitions proposed by the quality team and signed by the medical superintendent (kind `mis.kpi_definition`, section 6); every KPI shows a badge `SIGNED`, `UNSIGNED`, `NEEDS_RESIGNING`, `NO_SOURCE` or `NO_DATA`, and **no number is shown without a signed definition** | `listKpis`, `versionsOf`, `propose` |
| `monthly` | The job `mis.monthly_pack` (06:00 on the 1st) builds the frozen **monthly pack** of the month before (once, never rebuilt) with its quality indicators; a pack is `SHADOW` (the medical superintendent only) or `LIVE` (**Monthly audience** sets the first live month); the job `mis.monthly_release` (06:15 daily) announces released packs to the heads of department, the quality team and the president, or the medical superintendent uses **Release now** (early, with a reason) | `getPack`, `search`, `announceRelease`, `releaseNow`, `releaseDuePacks`, `changeSetting` |
| `scorecards` | One scorecard per doctor per pack, built with the pack; the doctor sees theirs first for 3 days (**My scorecard**) and may raise up to 3 queries, answered by the medical superintendent before release; heads of department see their doctors' after release; a department figure is stored only when the department has at least 3 doctors with a scorecard that month and only for a KPI with a signed definition | `searchMine`, `getScorecard`, `raiseQuery`, `answerQuery`, `search` |

Design notes:

- The digest's three derived figures need a signed KPI. Infection rates have no data source yet (badge `NO_SOURCE`). Nothing is sent by email, SMS or PDF: the digest and the pack are read in the portal and announced by portal alerts only.
- Access: `features/access.js` decides who sees a pack, a digest or a scorecard (the president sees live digests only; the medical superintendent sees shadow ones).
- The module's own signals are `platform.alert_unacknowledged` and `platform.job_missed` (an alert nobody acknowledged, a job overdue); its own monthly measures are the critical-value alert counts (`monthly/alerts.monthly.js`).

## 4. Routes

Mounted at `/api/v1/mis`. Generated from the `*.routes.js` files.


#### digest

Source: `backend/src/modules/mis/features/digest/digest.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/mis/digests/search` | mis.digest.read (hospital-wide) | - | - |
| GET | `/mis/digests/:id` | mis.digest.read (hospital-wide) | - | - |
| GET | `/mis/digest-setting` | mis.redflag.manage (hospital-wide) | - | - |
| POST | `/mis/digest-setting` | mis.redflag.manage (hospital-wide) | yes | `mis.digest_setting` |

#### kpis

Source: `backend/src/modules/mis/features/kpis/kpis.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/mis/kpis` | mis.kpi.read (hospital-wide) | - | - |
| GET | `/mis/kpis/:code/versions` | mis.kpi.read (hospital-wide) | - | - |
| POST | `/mis/kpis/:code/proposals` | mis.kpi.propose (hospital-wide) | - | `mis.kpi_proposal` |

#### monthly

Source: `backend/src/modules/mis/features/monthly/monthly.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/mis/monthly/packs/search` | requireAnyOf(["mis.monthly.read", mis.monthly.manage"]) | - | - |
| GET | `/mis/monthly/packs/:id` | requireAnyOf(["mis.monthly.read", mis.monthly.manage"]) | - | - |
| POST | `/mis/monthly/packs/:id/release` | mis.monthly.manage (hospital-wide) | yes | `mis.monthly_release` |
| GET | `/mis/monthly/setting` | mis.monthly.manage (hospital-wide) | - | - |
| POST | `/mis/monthly/setting` | mis.monthly.manage (hospital-wide) | yes | `mis.monthly_setting` |

#### red-flags

Source: `backend/src/modules/mis/features/red-flags/rules.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/mis/red-flags/rules` | mis.redflag.read (hospital-wide) | - | - |
| GET | `/mis/red-flags/owner-options` | mis.redflag.manage (hospital-wide) | - | - |
| POST | `/mis/red-flags/rules/:code/versions` | mis.redflag.manage (hospital-wide) | yes | `mis.rule_version` |
| POST | `/mis/red-flags/now` | mis.redflag.read (hospital-wide) | - | - |

#### scorecards

Source: `backend/src/modules/mis/features/scorecards/scorecards.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/mis/scorecards/mine/search` | mis.scorecard.own (hospital-wide) | - | - |
| POST | `/mis/scorecards/search` | mis.scorecard.all | - | - |
| GET | `/mis/scorecards/:id` | any of: mis.scorecard.all \| mis.scorecard.department | - | - |
| POST | `/mis/scorecards/:id/queries` | mis.scorecard.own (hospital-wide) | - | `mis.scorecard_query` |
| POST | `/mis/scorecard-queries/search` | mis.monthly.manage (hospital-wide) | - | - |
| POST | `/mis/scorecard-queries/:id/answer` | mis.monthly.manage (hospital-wide) | - | `mis.scorecard_answer` |

#### snapshots

Source: `backend/src/modules/mis/features/snapshots/numbers.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/mis/numbers/search` | mis.numbers.read (hospital-wide) | - | - |


## 5. Tables


Schema file `backend/prisma/schema/mis.prisma`; ER diagram: [er/mis.md](../er/mis.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `mis_red_flag_rule_version` | cols: code, threshold, severity, owner_kind | stamp | triggers: `mis_rule_version_guard` (HIS44); 6 CHECKs (`mis_rule_code_shape`, `mis_rule_version`, `mis_rule_threshold`, …) | SELECT, INSERT, no UPDATE |
| `mis_daily_value` | cols: date, measure_code, value, frozen_at | stamp | triggers: `mis_daily_value_guard` (HIS44); 2 CHECKs (`mis_daily_value_measure_shape`, `mis_daily_value_not_negative`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `mis_restatement` | cols: date, measure_code, frozen_value, new_value | stamp | triggers: `mis_restatement_guard` (HIS44); 4 CHECKs (`mis_restatement_measure_shape`, `mis_restatement_differs`, `mis_restatement_not_negative`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `mis_digest_setting` | cols: live_from, reason, set_at, set_by_staff_id | stamp | triggers: `mis_digest_setting_guard` (HIS44); 1 CHECK (`mis_digest_setting_reason`) | SELECT, INSERT, no UPDATE |
| `mis_digest` | cols: date, built_at, audience, late | stamp | triggers: `mis_digest_guard` (HIS44); 2 CHECKs (`mis_digest_audience`, `mis_digest_numbers_shape`) | SELECT, INSERT, no UPDATE |
| `mis_digest_flag` | FK: digest_id→mis_digest, rule_version_id→mis_red_flag_rule_version; cols: signal_code, severity, owner, count | stamp | triggers: `mis_digest_flag_guard` (HIS44); 5 CHECKs (`mis_digest_flag_signal_shape`, `mis_digest_flag_severity`, `mis_digest_flag_count`, …) | SELECT, INSERT, no UPDATE |
| `mis_kpi_proposal` | cols: code, meaning, numerator, denominator | stamp | triggers: `mis_kpi_proposal_frozen` (HIS44), `mis_kpi_proposal_guard` (HIS44); 8 CHECKs (`mis_kpi_proposal_code`, `mis_kpi_proposal_meaning`, `mis_kpi_proposal_numerator`, …) | SELECT, INSERT, no UPDATE |
| `mis_kpi_definition_version` | cols: code, meaning, numerator, denominator | stamp | triggers: `mis_kpi_definition_version_frozen` (HIS44), `mis_kpi_version_guard` (HIS09/HIS44); 9 CHECKs (`mis_kpi_version_code`, `mis_kpi_version_number`, `mis_kpi_version_meaning`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `mis_monthly_setting` | cols: live_from_month, reason, set_at, set_by_staff_id | stamp | triggers: `mis_monthly_setting_frozen` (HIS44), `mis_monthly_setting_guard` (HIS44); 2 CHECKs (`mis_monthly_setting_month`, `mis_monthly_setting_reason`) | SELECT, INSERT, no UPDATE |
| `mis_monthly_pack` | cols: month, built_at, audience, late | stamp | triggers: `mis_monthly_pack_frozen` (HIS44), `mis_monthly_pack_guard` (HIS44); 3 CHECKs (`mis_monthly_pack_month`, `mis_monthly_pack_audience`, `mis_monthly_pack_window`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `mis_monthly_value` | FK: pack_id→mis_monthly_pack; cols: kpi_code, definition_version, status, value | stamp | triggers: `mis_monthly_value_frozen` (HIS44), `mis_monthly_value_guard` (HIS44); 5 CHECKs (`mis_monthly_value_code`, `mis_monthly_value_status`, `mis_monthly_value_number_only_if_signed`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `mis_monthly_release` | FK: pack_id→mis_monthly_pack; cols: released_at, early, reason, released_by_staff_id | stamp | triggers: `mis_monthly_release_frozen` (HIS44), `mis_monthly_release_guard` (HIS44); 3 CHECKs (`mis_monthly_release_reason`, `mis_monthly_release_person_needs_reason`, `mis_monthly_release_early_is_a_person`) | SELECT, INSERT, no UPDATE |
| `mis_scorecard` | FK: pack_id→mis_monthly_pack; cols: staff_id, department_id | stamp | triggers: `mis_scorecard_frozen` (HIS44), `mis_scorecard_guard` (HIS44) | SELECT, INSERT, no UPDATE |
| `mis_scorecard_value` | FK: scorecard_id→mis_scorecard; cols: kpi_code, definition_version, status, value | stamp | triggers: `mis_scorecard_value_frozen` (HIS44), `mis_scorecard_value_guard` (HIS44); 5 CHECKs (`mis_scorecard_value_code`, `mis_scorecard_value_status`, `mis_scorecard_value_number_only_if_signed`, …) | SELECT, INSERT, no UPDATE |
| `mis_scorecard_department_value` | FK: pack_id→mis_monthly_pack; cols: department_id, kpi_code, value, numerator | stamp | triggers: `mis_scorecard_department_value_frozen` (HIS44), `mis_scorecard_department_value_guard` (HIS44); 3 CHECKs (`mis_scorecard_department_value_code`, `mis_scorecard_department_value_doctors`, `mis_scorecard_department_value_not_negative`) | SELECT, INSERT, no UPDATE |
| `mis_scorecard_query` | FK: scorecard_id→mis_scorecard; cols: text, raised_at, raised_by_staff_id | stamp | triggers: `mis_scorecard_query_frozen` (HIS44), `mis_scorecard_query_guard` (HIS44); 1 CHECK (`mis_scorecard_query_text`) | SELECT, INSERT, no UPDATE |
| `mis_scorecard_query_answer` | FK: query_id→mis_scorecard_query; cols: text, answered_at, answered_by_staff_id | stamp | triggers: `mis_scorecard_query_answer_frozen` (HIS44), `mis_scorecard_query_answer_guard` (HIS09/HIS44); 1 CHECK (`mis_scorecard_query_answer_text`) | SELECT, INSERT, no UPDATE |


Guard codes: HIS44 (all mis tables: append-only; five guards for the digest tables and further ones for the monthly tables), HIS09 (the signer of a KPI definition is not its proposer; the answerer of a query is not its asker).

## 6. State machines

The mis tables are append-only, so a record never changes state; the states are in the records. A KPI definition has a status per KPI per pack (`SIGNED`, `UNSIGNED`, `NEEDS_RESIGNING`, `NO_SOURCE`, `NO_DATA`; text with a CHECK). A pack is `SHADOW` or `LIVE`, and a LIVE pack has at most one `mis_monthly_release`. The proposal of a KPI definition follows the approval states (`PENDING`, then `APPROVED`, `REJECTED` or `WITHDRAWN`: [platform.md](platform.md), section 5). A digest is shadow or live by the audience setting in force when it was built.

The life of a pack in time: built on the 1st as `SHADOW` or `LIVE`; a `LIVE` pack is seen by its doctors from the build; after 3 days the release job writes the `mis_monthly_release` row (or the medical superintendent does, early, with a reason) and the readers see it. Released is therefore the existence of that row, not a stored status.

## 7. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `mis.kpi_definition` | KPI definition | `mis.kpi.sign` | `mis.kpi.read` | `mis.kpi` | yes | no | `backend/src/modules/mis/features/kpis/kpi-definition.kind.js` |


`apply` writes the signed version of the KPI definition (`mis_kpi_definition_version`, n following n-1) in the approver's transaction; the signer must be a different person from the proposer (HIS09) and must re-authenticate.

## 8. Jobs, signals, measures and alerts

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `mis.daily_snapshot` | Freeze yesterday's daily numbers | `30 0 * * *` (daily 00:30) | DATE (yesterday) | 08:00 on the day after the key | module `/mis` |
| `mis.digest` | Build the daily digest | `0 9 * * *` (daily 09:00) | DATE | 09:15 on the key's day | module `/mis` |
| `mis.monthly_pack` | Build last month's MIS | `0 6 1 * *` (day 1 of each month 06:00) | MONTH | 12:00 on the key's day | module `/mis` |
| `mis.monthly_release` | Announce released monthly MIS | `15 6 * * *` (daily 06:15) | DATE | 12:00 on the key's day | module `/mis` |


Alert kinds raised here (portal channel only): `mis.digest`, `mis.scorecard_ready`, `mis.monthly_released`, `mis.monthly_built`. The job runs of `mis.digest` are shadow for the medical superintendent until the president's start date is set. Registered with this module by the others (each module file lists its own): 12 red-flag signals, 15 daily measures and 30 monthly measures, all as in the catalogues above.

## 9. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/mis/digest` | `TodaysDigestPage` | Today's digest | `mis.digest.read` (hospital-wide) |
| `/mis/digests` | `PastDigestsPage` | Past digests | `mis.digest.read` (hospital-wide) |
| `/mis/digests/:id` | `DigestPage` | (reached from another page) | `mis.digest.read` (hospital-wide) |
| `/mis/red-flags` | `RedFlagsNowPage` | Red flags now | `mis.redflag.read` (hospital-wide) |
| `/mis/rules` | `RulesPage` | Red-flag rules | `mis.redflag.read` (hospital-wide) |
| `/mis/audience` | `AudiencePage` | Digest audience | `mis.redflag.manage` (hospital-wide) |
| `/mis/numbers` | `NumbersPage` | Daily numbers | `mis.numbers.read` (hospital-wide) |
| `/mis/monthly` | `MonthlyPacksPage` | Monthly MIS | guard RequireAny |
| `/mis/monthly/:id` | `PackPage` | (reached from another page) | guard RequireAny |
| `/mis/kpis` | `KpiDictionaryPage` | KPI dictionary | `mis.kpi.read` (hospital-wide) |
| `/mis/kpis/:code` | `KpiPage` | (reached from another page) | `mis.kpi.read` (hospital-wide) |
| `/mis/scorecards` | `ScorecardsPage` | Scorecards | guard RequireAny |
| `/mis/scorecards/:id` | `ScorecardPage` | (reached from another page) | guard RequireAny |
| `/mis/my-scorecard` | `MyScorecardPage` | My scorecard | `mis.scorecard.own` |
| `/mis/scorecard-queries` | `QueriesPage` | Scorecard queries | `mis.monthly.manage` (hospital-wide) |
| `/mis/monthly-audience` | `MonthlyAudiencePage` | Monthly audience | `mis.monthly.manage` (hospital-wide) |


## 10. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `conflict` | - |
| `digest_audience_date_not_allowed` | 422 { reason: LIVE_FROM_PROBLEMS }: the date the president starts receiving the digest is not a date or is in the past |
| `kpi_definition_unchanged` | 422: the text, target and formula version are the same as the signed version |
| `kpi_proposal_pending` | 409: this KPI already has a proposal waiting for signature |
| `kpi_target_out_of_range` | 422 { min, max, unit }: the target is outside the range this KPI allows |
| `kpi_unknown` | 404: a well-formed KPI code that is not in the catalogue |
| `monthly_audience_month_not_allowed` | 422 { reason: MONTHLY_AUDIENCE_PROBLEMS }: not a month, or before the current month |
| `monthly_pack_released` | 409: the pack is already released |
| `monthly_pack_shadow` | 409: a shadow pack is never released |
| `no_staff_record` | 403: this login is not linked to an active staff record, so there are no shifts or leave of its own |
| `redflag_owner_not_found` | 422: the role does not exist, or the person is not active staff |
| `redflag_rule_stale` | 409: someone else changed this rule first; reload and decide again |
| `redflag_rule_unchanged` | 422: the new version has the same threshold, severity, owner and on or off as the current one |
| `redflag_signal_unknown` | 404: a well-formed signal code that is not in the catalogue |
| `redflag_threshold_out_of_range` | 422 { min, max, unit }: the threshold is outside the range this red flag allows |
| `scorecard_query_answered` | 409: the query already has an answer |
| `scorecard_query_closed` | 409: the pack is released, so queries on its scorecards are closed |
| `scorecard_query_limit` | 409: the scorecard already has 3 queries |
| `self_change_forbidden` | 403: nobody changes their own login or roles through the admin screens |
| `validation_failed` | - |

