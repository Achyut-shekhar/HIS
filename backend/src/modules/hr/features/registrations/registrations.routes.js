// Professional registrations under /hr/staff/:id/registrations (spec section
// 4, docs/decisions/0005-professional-registration.md), all hospital-wide:
//   GET  /hr/staff/:id/registrations                              hr.staff.read
//   GET  /hr/staff/:id/registrations/:registrationId              hr.staff.read
//   POST /hr/staff/:id/registrations                              hr.staff.manage (+ read), Idempotency-Key
//   POST /hr/staff/:id/registrations/:registrationId/revoke       hr.staff.manage (+ read), recent re-authentication (D6):
//        { registration, revoked: [ids], stillCurrent }
// Verifying one is POST /approvals/:id/approve (registration.kind.js).
// Checks that need no data (your own staff record, the dates) run before the
// Idempotency-Key and the re-authentication, so a mistake never costs a key
// or asks for the password. The log lines carry ids only: never a council or
// a registration number.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { createRegistrationRequest, revokeRegistrationRequest, staffIdParams, staffRegistrationParams } from "@his/shared/contracts/hr";
import { requireRecentAuth } from "#platform/auth/index.js";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { checkNewRegistration, CREATE_REGISTRATION_SCOPE } from "./registration.policy.js";
import { createRegistration, getRegistration, listRegistrations, ownRegistration, revokeRegistration } from "./registrations.service.js";

/** 403 on your own staff record (R2, R8), from the session alone: before the key and the re-authentication. */
const notYourOwn = (what) => (req, res, next) => {
  if (req.auth.staffId && req.auth.staffId === req.params.id) throw ownRegistration(what);
  next();
};

/**
 * The staff member's id is in the URL, not the body, so it is part of the
 * fingerprint: the same key and body for another staff member is a different
 * request (422), never a replay of the first.
 */
const withStaffInFingerprint = (req, res, next) => {
  const idem = res.locals.idempotency;
  res.locals.idempotency = Object.freeze({ ...idem, requestHash: fingerprint(CREATE_REGISTRATION_SCOPE, { staffId: req.params.id, ...req.body }) });
  next();
};

export function registrationsRoutes({ prisma, auth, now, approvals }) {
  const read = requirePermission("hr.staff.read", { hospitalWide: true });
  const manage = requirePermission("hr.staff.manage", { hospitalWide: true });
  const fresh = requireRecentAuth();
  const today = () => hospitalDate(now());
  return express
    .Router()
    .get("/staff/:id/registrations", read, validate({ params: staffIdParams }), async (req, res) => {
      res.json(await listRegistrations(prisma, req.params.id, today()));
    })
    .get("/staff/:id/registrations/:registrationId", read, validate({ params: staffRegistrationParams }), async (req, res) => {
      res.json({ registration: await getRegistration(prisma, { staffId: req.params.id, registrationId: req.params.registrationId }, today()) });
    })
    .post(
      "/staff/:id/registrations",
      manage,
      read,
      validate({ params: staffIdParams, body: createRegistrationRequest }),
      notYourOwn("add"),
      (req, res, next) => {
        checkNewRegistration(req.body, today()); // touches no data: before the key
        next();
      },
      requireIdempotencyKey(CREATE_REGISTRATION_SCOPE),
      withStaffInFingerprint,
      async (req, res) => {
        const out = await createRegistration({
          prisma,
          approvals,
          ctx: requestContext(req, res),
          idem: res.locals.idempotency,
          staffId: req.params.id,
          body: req.body,
          today: today(),
        });
        req.log.info(
          { action: "registration-entered", staffId: req.params.id, registrationId: out.registration.id, approvalId: out.approval.id, replayed: out.replayed },
          "professional registration sent for verification",
        );
        res.setHeader("Location", `/api/v1/hr/staff/${req.params.id}/registrations/${out.registration.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ registration: out.registration, approval: out.approval });
      },
    )
    .post(
      "/staff/:id/registrations/:registrationId/revoke",
      manage,
      read,
      validate({ params: staffRegistrationParams, body: revokeRegistrationRequest }),
      notYourOwn("revoke"),
      fresh,
      async (req, res) => {
        const out = await revokeRegistration({
          prisma,
          auth,
          ctx: requestContext(req, res),
          staffId: req.params.id,
          registrationId: req.params.registrationId,
          body: req.body,
          today: today(),
        });
        if (out.changed) {
          // Ids only (test/logs.test.js); the audit trail has one row per registration revoked.
          req.log.info({ action: "registration-revoked", staffId: req.params.id, registrationId: req.params.registrationId }, "professional registration revoked");
        }
        res.json({ registration: out.registration, revoked: out.revoked, stillCurrent: out.stillCurrent });
      },
    );
}
