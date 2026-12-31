// Staff records under /hr/staff (spec section 4, HR), all hospital-wide:
//   GET  /hr/staff?q=&status=&cursor=  hr.staff.read
//   GET  /hr/staff/:id                 hr.staff.read
//   POST /hr/staff                     hr.staff.manage (+ read), Idempotency-Key
//   PATCH /hr/staff/:id                hr.staff.manage (+ read); the version makes a repeat fail safely
// A staff member's login (id, username, status) is shown only to a caller
// who also holds platform.users.read hospital-wide (D1). The search text is
// an employee number or a staff name, never patient data, so it may travel
// in the URL (the logs keep only the path).
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { createStaffRequest, staffIdParams, staffListQuery, updateStaffRequest } from "@his/shared/contracts/hr";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { checkNewStaff, CREATE_STAFF_SCOPE, createStaff, getStaff, listStaff, updateStaff } from "./staff.service.js";

/** Whether the caller may see logins: platform.users.read, hospital-wide. */
const seesLogins = (req) => req.auth?.permissions?.get("platform.users.read")?.all === true;

export function staffRoutes({ prisma, auth, now }) {
  const read = requirePermission("hr.staff.read", { hospitalWide: true });
  const manage = requirePermission("hr.staff.manage", { hospitalWide: true });
  return express
    .Router()
    .get("/staff", read, validate({ query: staffListQuery }), async (req, res) => {
      const { q, status, cursor } = res.locals.query;
      res.json(await listStaff(prisma, { q, status, cursor, withLogin: seesLogins(req) }));
    })
    .get("/staff/:id", read, validate({ params: staffIdParams }), async (req, res) => {
      res.json({ staff: await getStaff(prisma, req.params.id, { withLogin: seesLogins(req) }) });
    })
    .post(
      "/staff",
      manage,
      read,
      validate({ body: createStaffRequest }),
      (req, res, next) => {
        checkNewStaff(req.body, hospitalDate(now())); // touches no data: before the key
        next();
      },
      requireIdempotencyKey(CREATE_STAFF_SCOPE),
      async (req, res) => {
        const out = await createStaff({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, withLogin: seesLogins(req) });
        res.setHeader("Location", `/api/v1/hr/staff/${out.staff.id}`);
        if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
        res.status(out.status).json({ staff: out.staff });
      },
    )
    .patch("/staff/:id", manage, read, validate({ params: staffIdParams, body: updateStaffRequest }), async (req, res) => {
      const out = await updateStaff({ prisma, auth, ctx: requestContext(req, res), id: req.params.id, body: req.body, now, withLogin: seesLogins(req) });
      res.json({ staff: out.staff });
    });
}
