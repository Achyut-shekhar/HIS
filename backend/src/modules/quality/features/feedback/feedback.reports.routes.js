// The scores, comments and complaint-times reports under /api/v1/quality/feedback (the exact list is the header of shared/src/contracts/feedback.js). Reports are POSTs (no date range in a URL); the
// readers are quality.feedback.read (every department) and a head of department (the own department only): the service narrows, a department of another head is 404.
import express from "express";
import { commentsRequest, complaintsReportRequest, scoresRequest } from "@his/shared/contracts/feedback";
import { validate } from "#platform/http/validate.js";
import * as svc from "./feedback.reports.service.js";

const callerOf = (req) => ({ userId: req.auth.userId, staffId: req.auth.staffId ?? null, perms: req.auth.permissions });

export function feedbackReportsRoutes({ prisma }) {
  return express
    .Router()
    .get("/feedback/lookups", async (req, res) => {
      res.json(await svc.lookups({ prisma, caller: callerOf(req) }));
    })
    .post("/feedback/scores", validate({ body: scoresRequest }), async (req, res) => {
      res.json(await svc.scores({ prisma, caller: callerOf(req), body: req.body }));
    })
    .post("/feedback/comments", validate({ body: commentsRequest }), async (req, res) => {
      res.json(await svc.comments({ prisma, caller: callerOf(req), body: req.body }));
    })
    .post("/feedback/complaints-report", validate({ body: complaintsReportRequest }), async (req, res) => {
      res.json(await svc.complaintsReport({ prisma, caller: callerOf(req), body: req.body }));
    });
}
