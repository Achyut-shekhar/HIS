// /api/v1/approvals (§4.5): the inbox, my requests, one request, and the
// decisions. Every route needs a live session (and the CSRF token on POSTs);
// which requests a user may see or decide is the engine's business, per kind.
// Approve, reject and withdraw take no Idempotency-Key: they create nothing,
// and a repeat is a 409 that carries the outcome.
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { approvalIdParams, approveRequest, mineQuery, rejectRequest, withdrawRequest } from "@his/shared/contracts/approvals";
import { validate } from "../http/validate.js";
import { decide, getDetail, listInbox, listMine } from "./approvals.engine.js";
import { actorFromAuth } from "./approvals.policy.js";

const DECISION_BODIES = [
  ["approve", approveRequest],
  ["reject", rejectRequest],
  ["withdraw", withdrawRequest],
];

export function approvalsRoutes({ auth, prisma, now, registry }) {
  const router = express.Router();
  router.use(auth.authenticate());

  router.get("/inbox", async (req, res) => {
    const at = now();
    res.json(await listInbox(prisma, registry, actorFromAuth(req.auth), { today: hospitalDate(at), now: at }));
  });

  router.get("/mine", validate({ query: mineQuery }), async (req, res) => {
    const { status, cursor } = res.locals.query;
    const at = now();
    res.json(await listMine(prisma, registry, actorFromAuth(req.auth), { status, cursor, today: hospitalDate(at), now: at }));
  });

  router.get("/:id", validate({ params: approvalIdParams }), async (req, res) => {
    const at = now();
    const request = await getDetail(prisma, registry, actorFromAuth(req.auth), req.params.id, { today: hospitalDate(at), now: at });
    res.json({ request });
  });

  for (const [action, body] of DECISION_BODIES) {
    router.post(`/:id/${action}`, validate({ params: approvalIdParams, body }), async (req, res) => {
      const out = await decide({
        prisma,
        registry,
        auth,
        actor: actorFromAuth(req.auth),
        id: req.params.id,
        action,
        note: req.body.note ?? null,
        expectedPayloadHash: req.body.expectedPayloadHash,
        now: now(),
        ip: req.ip,
        requestId: res.locals.requestId ?? null,
      });
      // Ids, the kind and the action only: never the summary, the note or the payload.
      req.log?.info({ approvalRequestId: out.request.id, kind: out.request.kind, action }, "approval decided");
      if (action === "approve" && out.result?.oneTimePassword) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Pragma", "no-cache");
      }
      res.json(action === "approve" ? { request: out.request, result: out.result } : { request: out.request });
    });
  }
  return router;
}
