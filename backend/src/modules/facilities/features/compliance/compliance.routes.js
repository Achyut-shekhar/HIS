// Licences, statutory duties, the calendar, alerts and the pickers under /facilities (the paths and shapes are the header of shared/src/contracts/facilities-compliance.js).
//   POST /licences (IK)  POST /licences/search  GET /licences/expired  GET /licences/:id  PATCH /licences/:id  POST /licences/:id/owner
//   POST /licences/:id/renewals (IK)  POST /licences/:id/terms (IK)  POST /licences/renewals/:id/abandon  POST /licences/:id/surrender
//   POST /duties (IK)  POST /duties/search  GET /duties/:id  PATCH /duties/:id  POST /duties/:id/owner  POST /duties/:id/done (IK)  POST /duties/:id/deactivate
//   POST /compliance/calendar  POST /compliance/alerts/search  GET /compliance/mine  GET /compliance/counts  GET /compliance/lookups  POST /compliance/lookups/assets
// Fixed words (/licences/search, /licences/expired, /licences/renewals/:id/abandon) are mounted before the routes with an :id. Every permission here is held hospital-wide: the route admits a holder of
// any of the permissions it names hospital-wide, and the service then decides by ownership (the owner with facilities.compliance.work acts on their own licence or duty only).
import express from "express";
import {
  abandonRenewalRequest,
  alertsSearchRequest,
  assetPickerRequest,
  calendarRequest,
  changeOwnerRequest,
  createDutyRequest,
  createLicenceRequest,
  deactivateDutyRequest,
  dutiesSearchRequest,
  dutyIdParams,
  licenceIdParams,
  licencesSearchRequest,
  recordDutyDoneRequest,
  recordTermRequest,
  renewalIdParams,
  startRenewalRequest,
  surrenderLicenceRequest,
  updateDutyRequest,
  updateLicenceRequest,
} from "@his/shared/contracts/facilities-compliance";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import { COMPLIANCE_WORK, LICENCE_MANAGE, LICENCE_READ } from "./compliance-scope.js";
import * as compliance from "./compliance.service.js";
import * as duties from "./duties.service.js";
import * as licences from "./licences.service.js";

const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");
const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};
/** The caller holds one of the permissions hospital-wide (the codes are checked against the registry when the router is built). */
const anyWide = (...codes) => {
  for (const code of codes) requirePermission(code, { hospitalWide: true });
  return (req, res, next) => {
    if (!codes.some((c) => req.auth?.permissions?.get(c)?.all === true)) throw problems.forbidden();
    next();
  };
};

export function complianceRoutes({ prisma, now }) {
  const manage = anyWide(LICENCE_MANAGE);
  const read = anyWide(LICENCE_READ, LICENCE_MANAGE);
  const act = anyWide(LICENCE_MANAGE, COMPLIANCE_WORK);
  const open = anyWide(LICENCE_READ, LICENCE_MANAGE, COMPLIANCE_WORK);
  const work = anyWide(COMPLIANCE_WORK);
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  const ctxOf = (req, res) => ({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, now });
  const created = (res, out, key) => {
    replay(res, out);
    res.status(out.status).json({ [key]: out[key] });
  };
  return express
    .Router()
    // ---- Licences
    .post("/licences", manage, validate({ body: createLicenceRequest }), requireIdempotencyKey(licences.LICENCE_SCOPE), caller, async (req, res) => {
      const out = await licences.createLicence({ ...ctxOf(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "facilities-licence-added", licenceId: out.licence.id, kind: out.licence.kind, replayed: out.replayed }, "Licence added");
      created(res, out, "licence");
    })
    .post("/licences/search", read, validate({ body: licencesSearchRequest }), async (req, res) => {
      res.json(await licences.searchLicences({ prisma, body: req.body, now }));
    })
    .get("/licences/expired", read, async (req, res) => {
      res.json(await licences.expired({ prisma, now }));
    })
    .post("/licences/renewals/:id/abandon", act, validate({ params: renewalIdParams, body: abandonRenewalRequest }), caller, async (req, res) => {
      const out = await licences.abandonRenewal({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-renewal-abandoned", renewalId: req.params.id }, "Renewal abandoned");
      res.json(out);
    })
    .get("/licences/:id", open, validate({ params: licenceIdParams }), caller, async (req, res) => {
      res.json(await licences.getLicence({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .patch("/licences/:id", manage, validate({ params: licenceIdParams, body: updateLicenceRequest }), caller, async (req, res) => {
      const out = await licences.updateLicence({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-licence-changed", licenceId: req.params.id }, "Licence changed");
      res.json(out);
    })
    .post("/licences/:id/owner", manage, validate({ params: licenceIdParams, body: changeOwnerRequest }), caller, async (req, res) => {
      const out = await licences.changeOwner({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-licence-owner-changed", licenceId: req.params.id }, "Licence owner changed");
      res.json(out);
    })
    .post(
      "/licences/:id/renewals",
      act,
      validate({ params: licenceIdParams, body: startRenewalRequest }),
      requireIdempotencyKey(licences.RENEWAL_SCOPE),
      withPathInFingerprint(licences.RENEWAL_SCOPE),
      caller,
      async (req, res) => {
        const out = await licences.startRenewal({ ...ctxOf(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
        req.log.info({ action: "facilities-renewal-started", licenceId: req.params.id, replayed: out.replayed }, "Renewal started");
        created(res, out, "licence");
      },
    )
    .post(
      "/licences/:id/terms",
      act,
      validate({ params: licenceIdParams, body: recordTermRequest }),
      requireIdempotencyKey(licences.TERM_SCOPE),
      withPathInFingerprint(licences.TERM_SCOPE),
      caller,
      async (req, res) => {
        const out = await licences.recordTerm({ ...ctxOf(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
        req.log.info({ action: "facilities-licence-term-recorded", licenceId: req.params.id, replayed: out.replayed }, "Licence term recorded");
        created(res, out, "licence");
      },
    )
    .post("/licences/:id/surrender", manage, validate({ params: licenceIdParams, body: surrenderLicenceRequest }), caller, async (req, res) => {
      const out = await licences.surrender({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-licence-surrendered", licenceId: req.params.id }, "Licence surrendered");
      res.json(out);
    })
    // ---- Statutory duties
    .post("/duties", manage, validate({ body: createDutyRequest }), requireIdempotencyKey(duties.DUTY_SCOPE), caller, async (req, res) => {
      const out = await duties.createDuty({ ...ctxOf(req, res), idem: res.locals.idempotency, body: req.body });
      req.log.info({ action: "facilities-duty-added", dutyId: out.duty.id, kind: out.duty.kind, replayed: out.replayed }, "Statutory duty added");
      created(res, out, "duty");
    })
    .post("/duties/search", read, validate({ body: dutiesSearchRequest }), async (req, res) => {
      res.json(await duties.searchDuties({ prisma, body: req.body, now }));
    })
    .get("/duties/:id", open, validate({ params: dutyIdParams }), caller, async (req, res) => {
      res.json(await duties.getDuty({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .patch("/duties/:id", manage, validate({ params: dutyIdParams, body: updateDutyRequest }), caller, async (req, res) => {
      const out = await duties.updateDuty({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-duty-changed", dutyId: req.params.id }, "Statutory duty changed");
      res.json(out);
    })
    .post("/duties/:id/owner", manage, validate({ params: dutyIdParams, body: changeOwnerRequest }), caller, async (req, res) => {
      const out = await duties.changeOwner({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-duty-owner-changed", dutyId: req.params.id }, "Statutory duty owner changed");
      res.json(out);
    })
    .post(
      "/duties/:id/done",
      act,
      validate({ params: dutyIdParams, body: recordDutyDoneRequest }),
      requireIdempotencyKey(duties.DONE_SCOPE),
      withPathInFingerprint(duties.DONE_SCOPE),
      caller,
      async (req, res) => {
        const out = await duties.recordDone({ ...ctxOf(req, res), idem: res.locals.idempotency, id: req.params.id, body: req.body });
        req.log.info({ action: "facilities-duty-done", dutyId: req.params.id, replayed: out.replayed }, "Statutory duty recorded done");
        created(res, out, "duty");
      },
    )
    .post("/duties/:id/deactivate", manage, validate({ params: dutyIdParams, body: deactivateDutyRequest }), caller, async (req, res) => {
      const out = await duties.deactivate({ ...ctxOf(req, res), id: req.params.id, body: req.body });
      req.log.info({ action: "facilities-duty-deactivated", dutyId: req.params.id }, "Statutory duty made inactive");
      res.json(out);
    })
    // ---- The calendar, alerts, my items, counts and pickers
    .post("/compliance/calendar", read, validate({ body: calendarRequest }), async (req, res) => {
      res.json(await compliance.calendar({ prisma, body: req.body }));
    })
    .post("/compliance/alerts/search", anyWide(LICENCE_READ, LICENCE_MANAGE, COMPLIANCE_WORK), validate({ body: alertsSearchRequest }), caller, async (req, res) => {
      res.json(await compliance.searchAlerts({ prisma, caller: res.locals.caller, body: req.body }));
    })
    .get("/compliance/mine", work, caller, async (req, res) => {
      res.json(await compliance.mine({ prisma, caller: res.locals.caller, now }));
    })
    .get("/compliance/counts", caller, async (req, res) => {
      res.json(await compliance.counts({ prisma, caller: res.locals.caller, now }));
    })
    .get("/compliance/lookups", read, async (req, res) => {
      res.json(await compliance.lookups({ prisma }));
    })
    .post("/compliance/lookups/assets", manage, validate({ body: assetPickerRequest }), async (req, res) => {
      res.json(await compliance.assetPicker({ prisma, body: req.body }));
    });
}
