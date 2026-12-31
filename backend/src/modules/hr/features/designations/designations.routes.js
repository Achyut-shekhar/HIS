// GET /hr/designations and GET /hr/departments (spec section 4, HR), under
// hr.staff.read hospital-wide: the lists the staff form and the grant screen use.
// POST /hr/departments adds an active department under hr.department.manage hospital-wide.
import express from "express";
import { createDepartmentRequest } from "@his/shared/contracts/hr";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { CREATE_DEPARTMENT_SCOPE, createDepartment, listDepartments, listDesignations } from "./designations.service.js";

export function designationsRoutes({ prisma }) {
  const read = requirePermission("hr.staff.read", { hospitalWide: true });
  const manageDepartments = requirePermission("hr.department.manage", { hospitalWide: true });
  return express
    .Router()
    .get("/designations", read, async (req, res) => {
      res.json({ data: await listDesignations(prisma) });
    })
    .get("/departments", read, async (req, res) => {
      res.json({ data: await listDepartments(prisma) });
    })
    .post("/departments", manageDepartments, validate({ body: createDepartmentRequest }), requireIdempotencyKey(CREATE_DEPARTMENT_SCOPE), async (req, res) => {
      const out = await createDepartment({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body });
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ department: out.department });
    });
}
