# 0001 Phase 0 foundation: versions, tooling and the week 1–2 spikes

Date: 2026-12-12. Status: accepted.

The plan asks for each Phase 0 spike to be recorded as a decision. This is that record.

## Language and tooling

| Decision | Why | Cost |
| --- | --- | --- |
| Plain JavaScript (ES modules), no TypeScript | Team choice | No compile-time type checks. zod validates every request at runtime, shared schemas keep API and screens in step, and tests cover the rules. |
| npm workspaces (`backend`, `frontend`, `shared`), not pnpm | Team choice; npm ships with Node | Slower installs; undeclared dependencies are not caught. npm 11 hit an internal error on `npm uninstall -w` twice: edit `package.json` and run `npm install` instead. |
| Exact versions (`save-exact`), Node 24 | Reproducible installs | Upgrades are deliberate |
| Install scripts allowed only for `prisma@7.10.1` and `@prisma/engines@7.10.1` (`allowScripts`) | Supply-chain hygiene | Approve again on every Prisma upgrade |
| `effect` overridden to 3.22.6 | Prisma 7.10.1 pins 3.20.0, which has a ReDoS advisory (GHSA-7589-6fvf-x4pw). It is only used by the Prisma CLI, but `npm audit` should stay clean | Remove the override when Prisma updates it |

## Pinned versions

Prisma 7.10.1 (8.0 was only a release candidate), Express 5.3.0, pg 8.23.1, jose 6.3.1,
@node-rs/argon2 2.2.2, zod 4.6.7, rate-limiter-flexible 11.7.1, pino 10.4.0, React 19.3.1,
React Router 8.5.4, TanStack Query 5.108.7, Mantine 9.9.1, Vite 8.4.2, Vitest 5.1.2, ESLint 10.17.0.

## Spike results

**Prisma Migrate alongside hand-written SQL: works.**
- The audit log is a partitioned table (`PARTITION BY RANGE`). Its partitions live in a separate
  schema, `his_partitions`, which Prisma does not inspect. Prisma sees only the parent table and
  reports no drift.
- Triggers, CHECK constraints, grants, functions and the system user sit in the same migration
  file as the generated SQL. They are invisible to Prisma's diff and are never proposed for removal.
- Prisma 7.10 supports partial unique indexes with the `partialIndexes` preview feature
  (`@@unique([...], where: raw("..."))`). They are written in the schema, not in SQL.
- `npm run db:check` verifies both directions: replaying the migrations gives exactly the schema,
  and the database matches the schema.

**Prisma 7 with plain JavaScript: use `prisma-client-js`.** The newer `prisma-client` generator
emits TypeScript files only. `prisma-client-js` still works in 7.10.1 with the required driver
adapter (`@prisma/adapter-pg`). It is deprecated, so revisit at Prisma 8.

**Transactions.** Prisma's interactive transactions default to a 5-second timeout. `withTx`
sets it explicitly: 5 s timeout and 2 s wait for a connection.

**argon2 on Windows.** `@node-rs/argon2` ships prebuilt binaries, so no compiler is needed. argon2id
with 64 MiB, 3 passes and parallelism 1 takes about 90 ms per hash on a developer laptop.

**Connection budget per API process.** Prisma pool 10, login-counter pool 2, and 1 LISTEN
connection for session revocation, so 13 per process.

## Departures from the plan

| Plan | Now | Why, and when to revisit |
| --- | --- | --- |
| Testcontainers for database tests | Tests rebuild a local `his_test` database from the migrations on every run | Docker is not installed on the development machine. The guarantee is the same: a real Postgres with the real migrations. |
| pnpm monorepo, `apps/api`, `apps/web` | npm workspaces, `backend/`, `frontend/`, `shared/` | Team preference; module and feature folders are unchanged |
| TypeScript | JavaScript | Team preference (see above) |
| CI on every push and pull request | No CI for now (removed 2026-12-13); `npm run check` and `npm run db:check` are run by hand before each commit | Team decision, to keep the early phases simple. Revisit before more than one person commits, or before any deployment. Restore with `git show 966284e:.github/workflows/ci.yml`. |
| `__Host-` cookies over HTTPS | The same in development over `http://localhost` | Browsers treat localhost as a secure context. Any other development host needs HTTPS. |

## Security choices made by default

The team asked for the option most robust against attackers whenever a choice was open.

- Random UUIDv4 keys (`gen_random_uuid()`), never sequential or time-ordered.
- The app role cannot read or write `audit_event` at all. A `SECURITY DEFINER` trigger owned by
  `his_owner` writes it.
- The audit log stores changed field names and a SHA-256 of the row, never values.
- Each session records the user's token version. "Log out everywhere", a password change and staff
  exit end every older session, even one that has not refreshed yet.
- Both login cookies (access and refresh) are browser-session cookies (no `Max-Age`), so closing the browser logs the user out.
- Two cookies with the same name in one request are refused.

## Two token secrets; the rest derived

`.env` holds two token secrets: `JWT_PRIVATE_KEY` (Ed25519, signs access tokens) and `CSRF_SECRET` (HMAC, signs CSRF tokens). The public key is derived from the private key at start-up, and the key id is its RFC 7638 thumbprint. Issuer and audience are built-in defaults. config.js refuses a private key that is not Ed25519.

Why not one HS256 secret: with HMAC, anything that can verify a token can also forge one. That is equal today, with one API process, and worse once the planned worker or live-update server checks tokens. Why not one secret for both jobs: a leak of one should not be a leak of both, and each should rotate alone. Details: [configuration.md](../configuration.md#why-two-token-secrets).

## Database sessions run in UTC

Prisma 7's Postgres adapter assumes the connection's time zone is UTC. It sends a `Date` as
UTC wall-clock time without an offset, and reads `timestamptz` the same way. A PostgreSQL
server installed on a Windows PC in India defaults to `Asia/Calcutta`. On such a server, every
time Prisma writes is stored 5h30m early, and every time the database generates (`now()`,
the audit stamps) is read 5h30m late. The app looked correct only because the two errors
cancel when Prisma both writes and reads a value.

Decision: UTC is enforced in three places, and the hospital's local date is always computed
explicitly with `hospital_date(ts)` (SQL) or `hospitalDate()` (shared), never from the
session time zone.
- Each connection sets `TimeZone=UTC`: the Prisma adapter and the login-limiter pool.
- The database default is UTC (migration `utc_sessions`), for reports, psql and scripts.
- `assertUtcSessions` at server start-up refuses to run otherwise.

