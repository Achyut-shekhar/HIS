# LLD: frontend (the staff web app)

Checked against commit `de10916` on 2026-12-24. The screen lists are generated from the route tables and the navigation file; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 2 to 5. Deep reference: [architecture.md](../../architecture.md), [user guide](../../user-guide/README.md) (what each screen does for staff).

## 1. Purpose and stack

The staff web app is one React 19 single-page application built with Vite (`frontend/`), with Mantine for components, TanStack Query for every server call and React Router for routing. Plain JavaScript, no TypeScript. In development Vite serves it on port 5173 and forwards `/api` to the API (port 4000), so the browser sees one origin, as it will behind the production reverse proxy (`frontend/vite.config.js`). The patient feedback page is a second, separate small app (`frontend/patient`, port 5175) described in [quality.md](quality.md).

## 2. Folder layout

| Folder | What it holds |
|---|---|
| `frontend/src/main.jsx` | The root: Mantine provider, `AppErrorBoundary`, `QueryClientProvider`, `AuthProvider`, `RouterProvider` |
| `frontend/src/app/` | The composition layer: `routes.jsx` (the route table), `router.jsx`, `AppLayout.jsx` (the frame), `MainNav.jsx`, `UserMenu.jsx`, `navigation.js` (every place the navbar and home page can send a user, with its permission), `approval-kinds.js`, `patient-sections.js`, `query-client.js`, `theme.js` |
| `frontend/src/features/<module>/<feature>/` | One folder per hospital feature (see 3) |
| `frontend/src/features/platform/` | `auth/` (login, second step, change password, security, re-authentication), `approvals/` (inbox, my requests, decision page), `home/` |
| `frontend/src/features/admin/` | Staff, logins, departments, background jobs (the IT and HR screens) |
| `frontend/src/shared/` | `api.js` (the one fetch wrapper), `errors.js`, `Money.jsx`, `PageHeader.jsx`, `ConfirmDialog.jsx`, `ErrorBoundary.jsx`, print helpers, barcode, `search-list.queries.js`, shared master-change screens |
| `frontend/src/test/` | `render.jsx`, the helper that mounts the real route table for component tests |

Feature folders are `patients`, `billing`, `opd`, `emergency`, `inpatient`, `ot`, `lab`, `radiology`, `pharmacy`, `stores`, `records`, `workforce`, `facilities`, `quality`, `mis`, `alerts`, `admin` and `platform`. Inside a feature each screen group has its own folder with page components and tests. The feature root has the same small set of files, for example `frontend/src/features/opd/`:

- `routes.jsx`: the feature's lazy routes with their guards, composed into `app/routes.jsx`.
- `<feature>.queries.js`: the React Query hooks, the only files allowed to call the API.
- `<feature>.keys.js`: the query keys (for example `opdKeys`).
- `words.js`: problem codes turned into plain words for that feature's screens.
- `permissions.js`: the permission codes the feature's guards use (`OPD_PERMISSIONS`), taken from the shared registry.
- `index.js`: the feature's public file; `app/` imports only from it.

## 3. App shell and routing

- `routes.jsx` builds the route table. Every signed-in screen sits inside `AppLayout` (navbar, user menu, alert bell); only the login and its second step (`/login/verify`) sit outside it. `errorElement` on the table shows an error screen instead of a blank page when a page crashes.
- Pages are lazy-loaded (`lazy(() => import(...))`), one chunk per screen.
- Two guards wrap routes. `RequireAuth` (`features/platform/auth/RequireAuth.jsx`) sends a user who is not signed in to the login, a user who must change the password to that screen first, and a user whose role needs two-step login but has none set up to `TWO_STEP_SETUP_PATH` (`/account/two-step`), the only screen open to them. `RequirePermission` (`RequirePermission.jsx`) takes a permission `code` and `hospitalWide` flag, renders the child routes, or shows "You do not have access to this screen. Ask IT if you need it." The server checks the same permission on every request; the guard only keeps screens the user cannot use out of the way.
- `navigation.js` holds the `PLACES` list (179 places). Each place has a label, a path and a `mayOpen(can)` function over the same permission its route checks, so nothing is offered that would answer "no access". The navbar and the home page both read it.
- **Sections other modules add to a patient page** are composed in `app/patient-sections.js` (`PATIENT_SECTIONS`): `opd-new-visit`, `ed-identify`, `opd-visits`, `opd-appointments`. The patients feature never imports another hospital module; this file does, and each entry says who sees it (`mayShow`).

## 4. Server state, keys and the API wrapper

- **One API wrapper** (`frontend/src/shared/api.js`): sends cookies, adds the CSRF header (from the `__Host-his_csrf` cookie) to every state-changing request, turns every failure (problem+json, an HTML error page from the proxy, a dropped network, a 30-second timeout) into an `ApiError` with a stable `code`, and on an expired access token refreshes once (one refresh at a time across browser tabs, using the Web Locks API) and retries. A 401 that only says a typed password or code was wrong (re-authentication) never ends the session. A 401 that ends the session and a 403 `mfa_enrolment_required` are reported to the auth provider.
- **Only `*.queries.js` files call `api()`** (an ESLint rule; `frontend/src/lint-rules.test.js` proves the rule still matches). Screens use the hooks, which return `isPending` and `error`.
- **Query keys** are in one module per feature (for example `opdKeys`, `billingKeys`, `inpatientKeys`), built only from fixed words and random ids, never a name, UHID or anything typed. Everything under a feature's root key is emptied together.
- **Client defaults** (`app/query-client.js`): queries retry (up to 3 times, doubling delay) only for the problem codes in `RETRYABLE` (network trouble, a busy server); a 403 or 422 is not retried. Writes never retry by themselves and are sent when the user asks (`networkMode: "always"`). Unused data is dropped after 5 minutes (`CACHE_GC_MS`). There is no persister.
- **Idempotency keys** for creating POSTs are made once per attempt by `shared/attempt-key.js`, so a double click or a retry after a lost answer repeats the same key and does not create twice.
- **Searches are POSTs** with the criteria in the body, so a name or phone number is never in a URL or the browser history.
- **Ending a session** (`AuthProvider`): `queryClient.clear()` empties every query and mutation, patient data included. `/auth/me` is the source of truth for who is signed in and what they may do; the app never stores tokens or user data.

## 5. Permissions on the client

`useAuth()` (from `AuthProvider`) returns `can(code, { hospitalWide })`, built from the permission map `/auth/me` returns (the same `{ all, units }` shape the server loads from role grants). Guards, navigation places and patient sections all call it. This is convenience only: every route is checked again on the server, and a screen can be hidden from a user without the data being protected by that alone. Re-authentication prompts are raised by `ReauthProvider` (`withReauth`, `useConfirmIdentity`) when the server answers that a recent password and code are needed.

## 6. The approval-kinds registry

`frontend/src/app/approval-kinds.js` exports `APPROVAL_KINDS`, one entry per approval kind the server knows (the 34 kinds are listed in [platform.md](platform.md), section 5, and in each module file). An entry has:

| Field | Meaning |
|---|---|
| `title` | The words shown in the inbox |
| `approvePermission`, `proposePermission` | Who may decide and who may propose (decides what the inbox and My requests offer) |
| `proposerHome` | Where the proposer's screen is |
| `affectedKeys` | The query keys a decision changes, invalidated after it |
| `lineCodeWords`, `outcomeWords` | Plain words for the kind's line codes and for what an approval's result shows |
| `Review` | The lazy-loaded review component the approver sees |

`features/platform/approvals` never imports a hospital module; this file wires each module's part in. A new kind needs its entry here, or the inbox cannot show it.

## 7. No browser storage, and other lint-enforced rules

`frontend/src/lint-rules.test.js` and `eslint.config.js` enforce, with tests that prove each rule still bites:

- `api()` may be imported only by `*.queries.js` files.
- `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` and browser history writes are restricted (ward PCs are shared; nothing patient-related may stay in the browser).
- Component rules for screens (restricted syntax) as listed in the test.

Component tests carry a `// @vitest-environment jsdom` line, mount the real route table through `frontend/src/test/render.jsx`, and fake the API at `fetch`.

## 8. Screens by module

Each module file lists its screens (route, page component, menu label, permission), generated from the route tables (`frontend/src/features/*/routes.jsx`) and `app/navigation.js`. The counts below are the route table entries per feature folder.

| Feature folder | Routes | Screen tables in |
|---|---|---|
| `features/patients` | 6 | [patients.md](patients.md) |
| `features/billing` | 29 | [billing.md](billing.md) |
| `features/opd` | 18 | [opd.md](opd.md) |
| `features/emergency` | 5 | [emergency.md](emergency.md) |
| `features/inpatient` | 30 | [inpatient.md](inpatient.md) |
| `features/ot` | 6 | [inpatient.md](inpatient.md) |
| `features/lab` | 10 | [lab.md](lab.md) |
| `features/radiology` | 11 | [radiology.md](radiology.md) |
| `features/pharmacy` | 18 | [pharmacy.md](pharmacy.md) |
| `features/stores` | 23 | [pharmacy.md](pharmacy.md) |
| `features/records` | 5 | [records.md](records.md) |
| `features/workforce` | 20 | [hr.md](hr.md) |
| `features/admin` | 8 | [hr.md](hr.md) |
| `features/facilities` | 32 | [facilities.md](facilities.md) |
| `features/quality` | 13 | [quality.md](quality.md) |
| `features/mis` | 16 | [mis.md](mis.md) |
| `features/alerts` | 5 | [platform.md](platform.md) |
| `features/platform` | 3 | [platform.md](platform.md) |
