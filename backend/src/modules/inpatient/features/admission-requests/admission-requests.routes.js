// Admission requests (spec slice 7, section 4). The admission desk sees the
// requests and records the outcome on the current process (the patient is
// admitted outside the portal). Hospital-wide grants. Logged: ids and the
// action, never names, diagnoses or reasons.
//   GET  /inpatient/admission-requests?status=  inpatient.admission_request.read    the list, urgent first then oldest
//   GET  /inpatient/admission-requests/:id      inpatient.admission_request.read    one request (an access row)
//   POST /inpatient/admission-requests/:id/admitted  inpatient.admission_request.handle  { version, externalIpNumber? }
//   POST /inpatient/admission-requests/:id/cancel    inpatient.admission_request.handle  { version, reason }
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { admissionRequestIdParams, admissionRequestsQuery, admittedRequest, cancelAdmissionRequest } from "@his/shared/contracts/outcome";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { cancelRequest, getRequest, listRequests, markAdmitted } from "./admission-requests.service.js";

export function admissionRequestsRoutes({ prisma, now }) {
  const read = requirePermission("inpatient.admission_request.read", { hospitalWide: true });
  const handle = requirePermission("inpatient.admission_request.handle", { hospitalWide: true });

  return express
    .Router()
    .get("/admission-requests", read, validate({ query: admissionRequestsQuery }), async (req, res) => {
      const at = now();
      res.json(await listRequests(prisma, { status: res.locals.query.status, now: at, today: hospitalDate(at) }));
    })
    .get("/admission-requests/:id", read, validate({ params: admissionRequestIdParams }), async (req, res) => {
      const at = now();
      res.json(await getRequest({ prisma, ctx: requestContext(req, res), id: req.params.id, now: at, today: hospitalDate(at) }));
    })
    .post("/admission-requests/:id/admitted", handle, validate({ params: admissionRequestIdParams, body: admittedRequest }), async (req, res) => {
      const at = now();
      const out = await markAdmitted({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, now: at, today: hospitalDate(at) });
      req.log.info({ action: "admission-request-admitted", requestId: req.params.id }, "admission request marked admitted");
      res.json(out);
    })
    .post("/admission-requests/:id/cancel", handle, validate({ params: admissionRequestIdParams, body: cancelAdmissionRequest }), async (req, res) => {
      const at = now();
      const out = await cancelRequest({ prisma, ctx: requestContext(req, res), id: req.params.id, body: req.body, now: at, today: hospitalDate(at) });
      req.log.info({ action: "admission-request-cancelled", requestId: req.params.id }, "admission request cancelled");
      res.json(out);
    });
}
