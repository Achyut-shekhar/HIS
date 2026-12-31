# 0043 Demo logins on the login screen

Date: 2026-12-31. Status: accepted.

The user asked for every demo credential on the login screen, so that people shown a hosted demo copy (the staff app on Vercel, the API on Render, the database on Neon) can sign in as any role without being sent the seed's printed table. Built directly from the request; there was no spec.

## What was built

- **`GET /api/v1/demo-logins`** (`backend/src/demo-logins.js`), no login needed: `{ password, logins: [{ username, name, roles }] }`.
- **The panel "Demo logins"** under the login form (`frontend/src/features/platform/auth/DemoLoginsPanel.jsx`): the badge **Demonstration copy**, the password with a copy button, **Find a login** (by name, username or role), and a table of logins with a **Use** button each. **Use** fills the username and password; the visitor still selects **Log in**.
- **The setting `DEMO_PASSWORD` in the API** (`config.js`): the same name and rule as the demo seed's (12 to 256 characters). An empty value counts as unset.

## Decisions

1. **Two gates, both needed.** `server.js` mounts the route only when `DEMO_PASSWORD` is set. The route then answers only if the connection's `current_database()` is exactly `his_dev`, the only database the demo seed writes to (`demo-guard.js`). Otherwise it is the same 404 as any unknown path. A hospital's server leaves `DEMO_PASSWORD` unset, and its database is never `his_dev`.
2. **The API serves the password; the frontend build reads nothing.** A Vite build variable would have put the password in git or in every bundle, and the staff app reads no environment variables (configuration.md). The password changes with a reseed and a restart of the API, without a new frontend build.
3. **The list comes from the seed's own lists, checked against a real run.** `DEMO_LOGIN_CANDIDATES` is `DEMO_STAFF` followed by every later list's entries without `hidePassword`, in the seed's printed order. The full-seed test in `demo-seed.test.js` asserts that it equals the logins the seed prints (`printedDemoLogins`, now shared with `demoSeedSummary`), so a new demo login added to a list but not to the page, or the reverse, fails a test.
4. **Only logins that sign in with the password alone.** The database is asked which candidates pass `userAccessProblem` (the login check), need no password change, hold at least one live role, hold no role that needs two-step login, and have not set up two-step login. The IT administrator `vikas.chauhan` and the president `sudhir.gairola` are left out: the first visitor would set up two-step login on their own phone and lock everyone else out. The panel says so. The four HR cases nobody has the password of are never candidates.
5. **One answer for 30 seconds** (`DEMO_LOGINS_CACHE_MS`): the route needs no login, so a burst of requests costs at most one query each 30 seconds.
6. **The Neon database is named `his_dev`**, so the unchanged demo seed guard accepts it. That name marks it as a demo copy: it must never hold a real patient.

## Departures

- **The password is public on a demo copy.** The demo script and the README say to keep `DEMO_PASSWORD` out of documents and files. On a hosted demo copy it is shown to anyone who opens the site, and it sits in the API host's settings and in `backend/.env.production` (git-ignored). The rule still holds for any copy that is not meant to be public.

## Costs

- **Anyone with the address can sign in as every listed role**, among them the billing head and the HR manager. They can change the demo's data or a login's own password, which locks out the next visitor. To recover: run `npm run db:seed:demo -- --reset-passwords` with the same `DEMO_PASSWORD` (this also ends those logins' sessions), or reseed a fresh database.
- **One more route that needs no login.** It holds no patient data, and on a hospital's server it does not exist.

## Still open

- The IT administrator and president logins stay with the presenter, who sets up two-step login before the session (demo script).
- Visitors share one copy. Nothing keeps one visitor's changes from another's.
