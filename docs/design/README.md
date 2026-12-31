# Design pack: HLD, LLD and ER diagrams

Checked against commit `de10916` on 2026-12-24.

## What this is

The design of the HIS hospital ERP in three levels:

- **High-level design (HLD)**: what the system is made of and why: purpose, context, processes and database roles, the module structure and its dependency rules, the cross-cutting design (login, permissions, approvals, audit, idempotency, numbering, jobs, alerts), the data design, eight key flows as sequence diagrams, quality attributes and trade-offs, risks.
- **Low-level design (LLD)**: one file for each module, plus the platform, the frontend and the shared package: the routes (method, path, permission, re-authentication, idempotency key), the service functions that matter, the tables with their database guards, the state machines, the jobs, alerts, signals and measures, the approval kinds, the screens and the problem codes.
- **Entity-relationship (ER) diagrams**: every table and foreign key, one file for each Prisma schema file.

Everything in the pack was read from the code and the migrated database at the commit above. The older documents ([architecture.md](../architecture.md), [database.md](../database.md), [security.md](../security.md), [configuration.md](../configuration.md), the [decision records](../decisions/)) stay the deep references; the HLD and LLD are the structured views and link to them instead of repeating them.

## Who it is for

- **The hospital's IT team and the developers who take the system over**: to find where a rule lives (the route, the service, the database guard) before changing it.
- **The project's evaluators**: to check that the design matches the workflows document and that the controls are real (every route, table, job, permission, state and approval kind named in the pack exists in the code).

The pack assumes the reader knows software but not this codebase.

## Reading order

1. [hld.md](hld.md): all of it (about an hour).
2. [er/README.md](er/README.md): the overview diagram, then the ER file of the module you work on.
3. [lld/platform.md](lld/platform.md): the engines every module uses (login, permissions, approvals, audit, jobs, alerts).
4. [lld/shared.md](lld/shared.md) and [lld/frontend.md](lld/frontend.md): the package both sides import, and the web app.
5. The module files in workflow order: patients, opd, billing, emergency, inpatient, lab, radiology, pharmacy, records, hr, facilities, quality, mis.

## Files

| File | What it holds |
|---|---|
| [hld.md](hld.md) | The high-level design |
| [lld/platform.md](lld/platform.md) | Auth, authz, admin, approvals, audit, db, http, idempotency, numbering, jobs and worker, alerts, masters, settings, seed |
| [lld/shared.md](lld/shared.md) | Contracts, permission registry, problem codes, dates, money, UHID, the rules modules |
| [lld/frontend.md](lld/frontend.md) | App shell, routing, features layout, query keys, client permissions, the approval-kinds registry, no browser storage |
| [lld/patients.md](lld/patients.md) | Registration, search, duplicates, allergies, identify, merge |
| [lld/opd.md](lld/opd.md) | Appointments, visits, queue, vitals, consultation, orders, prescriptions, outcome |
| [lld/billing.md](lld/billing.md) | Tariffs, charges, receipts, deposits, discounts, refunds, day close, inpatient bill, packages, insurance |
| [lld/emergency.md](lld/emergency.md) | Arrival, triage, medico-legal cases, treatment, disposition, hand-over |
| [lld/inpatient.md](lld/inpatient.md) | Wards and beds, admission, census, ward care, handover and diet, medication, OT, ICU, discharge, stay ends |
| [lld/lab.md](lld/lab.md) | Collection, receiving, results, reports, critical values, test setup |
| [lld/radiology.md](lld/radiology.md) | Booking, machines, studies, reporting, critical findings, study setup |
| [lld/pharmacy.md](lld/pharmacy.md) | Formulary, dispensing, stores, purchasing, indents, counts |
| [lld/records.md](lld/records.md) | Medical records: charts, coding, closing, retention, releases |
| [lld/hr.md](lld/hr.md) | Staff, registrations, roster, attendance, leave, training, renewals, exit |
| [lld/facilities.md](lld/facilities.md) | Maintenance, equipment, cleaning, waste, licences |
| [lld/quality.md](lld/quality.md) | Incidents, reviews, feedback, complaints, the patient feedback server |
| [lld/mis.md](lld/mis.md) | Red flags, daily numbers, the digest, the monthly pack, scorecards |
| [er/README.md](er/README.md) | The ER overview and the index of the per-schema files |
| `er/<schema file>.md` | One Mermaid ER diagram for each of the 39 Prisma schema files, named like the file (for example [er/inpatient.md](er/inpatient.md), [er/workforce-roster.md](er/workforce-roster.md)) |

## How each LLD file is laid out

Purpose and the workflow steps it implements; the decision records that built it; the features with their key service functions; the routes (generated from the `*.routes.js` files: "any of" means any one of the listed permissions; "hospital-wide" means the route needs a grant that is not limited to a unit; a route with no permission listed is checked in the service, see the file header named under it); the tables with key columns, audit mode, triggers with their `HIS` code, CHECK and UNIQUE names and `his_app` grants (read from the migrated database); state machines; the approval kinds; jobs, signals and measures; the screens (route, page component, menu label, permission); and the problem codes the module raises.

The top of each file says the commit it was checked against.

## Regenerating and keeping it current

- **ER diagrams** are generated from the Prisma schema: `npm run docs:er -w backend` (from the repository root). Do not edit the files in `er/` by hand; they are overwritten. See [er/README.md](er/README.md) for what the script does.
- **The HLD and LLD** are written files. Their route, table, job, approval-kind and screen lists were produced from the code by one-off scripts that are not in the repository, so they are not regenerated by a command. To bring a file up to date, take the commit named at its top and look at what changed: `git diff <commit>..HEAD -- backend/src/modules/<module> shared/src backend/prisma`, then edit the affected lines. The code wins if it differs from this pack.
- A change to a route, a permission, a table or a state belongs in the LLD file of its module in the same pull request, as the user guide already does for screens.

## The PDF

`npm run docs:design:pdf -w backend` (from the repository root) builds `docs/design/HIS-design-pack.pdf`: a cover, the contents, this README, the HLD, every LLD file and every ER page, with the diagrams as vector graphics, links between the files kept as links inside the PDF, and a bookmark outline. Each ER diagram has a page of its own sized to the diagram, so it prints at full size: zoom to 100% to read it, or use "fit page" to see it whole. Rebuild it after changing the pack (and after `npm run docs:er -w backend` when the schema changed). It uses Playwright's Chromium and loads the Markdown and Mermaid libraries from the internet. PNG images of the ER diagrams are in [er/png/](er/png/) (`npm run docs:er:png -w backend`).

## Viewing the diagrams

The diagrams are Mermaid blocks. GitHub renders them in the file view. In Visual Studio Code, use the built-in Markdown preview with a Mermaid extension (for example "Markdown Preview Mermaid Support"). Editors without Mermaid support show the diagram source, which is still readable as a list of boxes and arrows.
