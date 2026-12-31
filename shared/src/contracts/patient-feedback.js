// Request schemas and answer shapes for the PATIENT feedback server (Phase 2 slice 35, E3): the only process patients reach, on its own host and port, with no
// login, no cookie and no route to the staff API. Shared by that server (backend/src/patient) and the patient page (frontend/patient). Keep this file free of
// anything that is not a plain zod schema or a pure rule: both sides import it.
// The pure rules are ../feedback-rules.js, re-exported here. Every request object is strict. Messages never repeat a typed value, and the token is never echoed.
//
// ROUTES. All under /papi/v1 (the patient server). No login: the token IS the credential (32 random bytes, base64url, 43 characters), sent in a POST body only
// (never in a URL, a header, a cookie or a log); the server hashes it (SHA-256) before any database call. Every response carries Cache-Control: no-store.
// Every POST needs an allowed Origin. Rate limits (FC6): 30 requests and 5 submits per client per 10 minutes, 600 requests a minute overall: 429 rate_limited.
// Errors are RFC 9457 problem+json with a code from problems.js.
//
//   GET  /papi/v1/health            -> { ok: true }                                                                              [no login: the patient server]
//   POST /papi/v1/feedback/open     openRequest -> openAnswer                                                                    [no login: the patient server]
//                                       404 feedback_link_not_found for an unknown or void link (the same answer for both). Nothing about the patient is ever answered:
//                                       no name, no UHID, no doctor. Changes nothing (opening a link does not use it).
//   POST /papi/v1/feedback/submit   submitRequest -> 201 submitAnswer                                                           [no login: the patient server]
//                                       404 feedback_link_not_found; 409 feedback_already_answered; 409 feedback_link_expired; 422 validation (also an aspect the link's kind
//                                       does not ask); 429 rate_limited. Not an Idempotency-Key route: the link is used once, so a repeat is feedback_already_answered.
// Shapes.
//   openAnswer:   { state: "OPEN"|"ANSWERED"|"EXPIRED", kind: "OPD_VISIT"|"DISCHARGE", departmentName, serviceDate: date, expiresOn: date, aspects: [{ key, label }] }
//                 (aspects: those of the kind, in the order to ask; [] is never sent for OPEN; the page shows the form only for state OPEN)
//   submitAnswer: { complaintNumber: string|null } (the number of the complaint the answer opened, else null)
//   submitRequest.answers: the feedback answers of ./feedback.js (overall 1..5 required; aspects; comment; wantsContact; complaint; complaintText).
//   The patient server never answers the doctor, UHID, name, visit id or admission id of the link.
import { z } from "zod";
import { FEEDBACK_ASPECT_KEYS, FEEDBACK_OPEN_STATES, FEEDBACK_SOURCE_KINDS, FEEDBACK_TOKEN_PATTERN } from "../feedback-rules.js";
import { feedbackAnswers } from "./feedback.js";

export * from "../feedback-rules.js";
export { answersFor, feedbackAnswers } from "./feedback.js";

/** The token: 43 characters of base64url. A wrong shape is the same 404 as an unknown token on the server (the server never says which). */
export const feedbackToken = z.string({ error: "This link is not valid" }).regex(FEEDBACK_TOKEN_PATTERN, "This link is not valid");

export const openRequest = z.object({ token: feedbackToken }).strict();
export const submitRequest = z.object({ token: feedbackToken, answers: feedbackAnswers }).strict();

export const openAnswer = z.object({
  state: z.enum(FEEDBACK_OPEN_STATES),
  kind: z.enum(FEEDBACK_SOURCE_KINDS),
  departmentName: z.string(),
  serviceDate: z.string(),
  expiresOn: z.string(),
  aspects: z.array(z.object({ key: z.enum(FEEDBACK_ASPECT_KEYS), label: z.string() })),
});
export const submitAnswer = z.object({ complaintNumber: z.string().nullable() });
export const healthAnswer = z.object({ ok: z.literal(true) });
