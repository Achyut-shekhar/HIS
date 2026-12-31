// The order form's creatinine status (spec R3), served under /api/v1/opd so the screen asks where it orders:
//   GET /opd/visits/:id/contrast-check      opd.order.place (the visit's own doctor; anyone else's visit is a 404)
// It reads the lab's released creatinine through the lab module. Logged as an access to the visit; ids only.
import express from "express";
import { emptyRequest } from "@his/shared/contracts/common";
import { visitIdParams } from "@his/shared/contracts/orders";
import { requirePermission } from "#platform/authz/permissions.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { requestContext } from "#platform/http/context.js";
import { problems } from "#platform/http/problem.js";
import { validate } from "#platform/http/validate.js";
import { contrastCheckFor } from "../../internal/radiology-common.js";

/** The route group mounted at /opd by modules/index.js, composed with the OPD module's own router (createApp allows one router per path). */
export function contrastCheckModule() {
  return {
    path: "/opd",
    router: ({ auth, prisma, now }) =>
      express
        .Router()
        .use(auth.authenticate())
        .get("/visits/:id/contrast-check", requirePermission("opd.order.place"), validate({ params: visitIdParams, query: emptyRequest }), async (req, res) => {
          const staffId = req.auth.staffId ?? null;
          const out = await withTx(prisma, requestContext(req, res), async (tx) => {
            const [visit] = staffId
              ? await tx.$queryRaw`SELECT id::text AS id, patient_id::text AS "patientId" FROM encounter WHERE id = ${req.params.id}::uuid AND doctor_staff_id = ${staffId}::uuid`
              : [];
            if (!visit) throw problems.notFound();
            const check = await contrastCheckFor(tx, visit.patientId, now());
            await recordAccess(tx, "encounter", visit.id);
            return { check: { status: check.status, text: check.text, creatinine: check.creatinine } };
          });
          res.json(out);
        }),
  };
}
