// The patient server's database access: one small pool as his_patient, a login that may call exactly two SQL functions (his_feedback_open and
// his_feedback_submit) and nothing else. The token is hashed (SHA-256) here, before any call; the database never sees it.
import { createHash } from "node:crypto";
import pg from "pg";
import { PatientProblem, problems } from "./http.js";
import { PROBLEM } from "@his/shared/problems";

/** The pool: at most 5 connections, every session in UTC. An idle connection that drops is logged by code and replaced on the next call. */
export function createPool({ url, logger }) {
  const pool = new pg.Pool({ connectionString: url, max: 5, options: "-c TimeZone=UTC", connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000 });
  pool.on("error", (err) => logger.warn({ pgCode: typeof err?.code === "string" ? err.code : undefined }, "an idle database connection failed"));
  return pool;
}

/** SHA-256 of the token as the bytea the functions take. */
export const hashToken = (token) => createHash("sha256").update(token, "utf8").digest();

// The refusals the submit function raises (SQLSTATE HIS43, message = the code).
const REFUSALS = {
  feedback_link_not_found: () => problems.linkNotFound(),
  feedback_already_answered: () => new PatientProblem(409, PROBLEM.FEEDBACK_ALREADY_ANSWERED, "This feedback was already sent"),
  feedback_link_expired: () => new PatientProblem(409, PROBLEM.FEEDBACK_LINK_EXPIRED, "This link has expired"),
  feedback_answers_invalid: () => problems.validation([{ field: "answers", message: "Some answers are not valid" }]),
};

/** A HIS43 refusal as its problem; any other error as itself (the driver error is never wrapped). */
function refused(err) {
  if (err?.code === "HIS43" && Object.hasOwn(REFUSALS, err.message)) return REFUSALS[err.message]();
  return err;
}

/** The link as its holder sees it: { state, kind, departmentName, serviceDate, expiresOn }, or null for an unknown or void link. */
export async function openLink(pool, token) {
  const { rows } = await pool.query("SELECT state, kind, department_name, service_date::text AS service_date, expires_on::text AS expires_on FROM his_feedback_open($1::bytea)", [hashToken(token)]);
  const r = rows[0];
  return r ? { state: r.state, kind: r.kind, departmentName: r.department_name, serviceDate: r.service_date, expiresOn: r.expires_on } : null;
}

/** Records the answers and returns the number of the complaint they opened, or null. Throws the problem for a refusal. */
export async function submitAnswers(pool, token, answers) {
  try {
    const { rows } = await pool.query("SELECT his_feedback_submit($1::bytea, $2::jsonb) AS number", [hashToken(token), JSON.stringify(answers)]);
    return rows[0].number ?? null;
  } catch (err) {
    throw refused(err);
  }
}
