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
7. **The two-step logins never keep the public password.** The demo seed gives `vikas.chauhan` and `sudhir.gairola` the shared `DEMO_PASSWORD` like every other demo login. Leaving them off the list is not enough: their usernames are in the demo script, and the first visitor to try one would set up two-step login on their own phone and own the login (an IT administrator among them). A public copy therefore gives every login with a role needing two-step login, and `itadmin`, the presenter's own password (`PRESENTER_PASSWORD`), or a random one nobody sees. The start-up seed does this itself (`lockTwoStepLogins`). The Neon copy got it when it was loaded.
8. **Seeding at start-up** (`backend/src/demo-seed-on-start.js`, `DEMO_SEED_ON_START=true`): once the server is listening, the API seeds an **empty** demo copy in the background. The steps are the base seed with `itadmin`, the full demo seed, then decision 7. Nothing is written unless every gate holds:
   - the setting is on and `DEMO_PASSWORD` is set (config.js refuses the first without the second);
   - the demo seed's own guard, asked first: `NODE_ENV` not production, the database `his_dev`, the login `his_app`;
   - the demo's first login is missing;
   - no other process holds the seeding lock (a session advisory lock).

   A restart therefore costs one query, and a failure is logged without stopping the API. It does not run the migrations: they need the owner login, which the API never holds. Without `MIGRATION_DATABASE_URL`, the seed skips the cases whose past only the owner can write, and says which.
9. **A demo server runs with `NODE_ENV=development` and `LOG_LEVEL=info`.** The guard refuses `NODE_ENV=production` and stays unchanged. In this codebase `NODE_ENV` only picks the default log level, so nothing else changes.
10. **The free server is asleep at first (added 2027-01-01).** Render's free plan stops the API after about 15 idle minutes. A request then waits while it starts: 31.7 s when measured, longer than the client's 30-second timeout (`api.js`). The panel asked once (`retry: false`), so a visitor who came while it slept saw no list at all. A build for a demo copy now sets `VITE_DEMO_COPY=true` (in `vercel.json`'s build command). There the query asks again after a failure that waking fixes (`network_error`, `service_unavailable` for a gateway's 502 to 504, `try_again`): 3 seconds apart, at most 6 more times (`retryWhileWaking`), so about four minutes at worst. Until the list arrives the panel shows a loader: "Loading the demo logins…", then "Still waking the server up…", with the reason and "Log in once the list appears". If every try fails, or the API answers an error that waking does not fix, it says the list could not be loaded and offers **Try again**. A build without the flag behaves as before: nothing is drawn until there is a list, and a failure is not retried. The flag is not a secret and not a gate.

## Loading the Neon copy (2026-12-31)

The demo seed makes thousands of queries through the real services, and each round trip from here to Neon (us-east-1) takes about 0.35 s. Run directly, it would have taken hours. The copy was therefore built locally and moved in one piece:
1. **On Neon,** as `neondb_owner`: the roles `his_owner` and `his_app` with logins, and `his_report`, `his_maint` and `his_patient` without (no reporting, worker or patient page is deployed). None has BYPASSRLS. Then the database `his_dev`, owned by `his_owner`, with CONNECT limited to the HIS roles and `TimeZone` UTC by default.
2. **Locally,** a throwaway `his_test_e2e_p2_7` made by the Phase 2 harness (migrations, platform seed, full demo seed with `DEMO_PASSWORD`; its seed child answers only the guard's one question). Then decision 7 was applied, and the two MLC tables stopped forcing row security, because the owner cannot read them otherwise (by design).
3. **`pg_dump` as `his_owner` and `pg_restore --no-owner` into Neon.** Then row security was forced again on `mlc_record` and `mlc_record_version`.

**What Neon's copy lacks:** the bootstrap's restriction of advisory locks and large objects to the HIS roles (FC-P2) needs a true superuser, which Neon does not give. That is acceptable while `his_patient` has no login.

## Departures

- **The frontend now reads one build variable** (decision 10), where decision 2 said it reads none. `VITE_DEMO_COPY` carries no secret and changes only the panel's words and retries; the password still comes from the API.
- **The password is public on a demo copy.** The demo script and the README say to keep `DEMO_PASSWORD` out of documents and files. On a hosted demo copy it is shown to anyone who opens the site, and it sits in the API host's settings and in `backend/.env.production` (git-ignored). The rule still holds for any copy that is not meant to be public.

## Costs

- **Anyone with the address can sign in as every listed role**, among them the billing head and the HR manager. They can change the demo's data or a login's own password, which locks out the next visitor. To recover: run `npm run db:seed:demo -- --reset-passwords` with the same `DEMO_PASSWORD` (this also ends those logins' sessions), or reseed a fresh database.
- **One more route that needs no login.** It holds no patient data, and on a hospital's server it does not exist.

## Still open

- The IT administrator and president logins stay with the presenter, who sets up two-step login before the session (demo script).
- Visitors share one copy. Nothing keeps one visitor's changes from another's.
