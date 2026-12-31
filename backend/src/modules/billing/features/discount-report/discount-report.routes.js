// The monthly discounts report, under /api/v1/billing (shapes and exact paths in shared/src/contracts/billing-controls.js):
//   GET /discounts/report?month=YYYY-MM          billing.discount.read   the report (or ?from=&to=); opening it writes a security event
//   GET /discounts/report.csv?month=YYYY-MM      billing.discount.read   the same rows as a CSV attachment (no patient names; formula-escaped)
// Registered before the discount routes' /discounts/:id paths so "report" is never read as an id.
import express from "express";
import { discountReportQuery } from "@his/shared/contracts/billing-controls";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { discountReport, reportCsv } from "./discount-report.service.js";

export function discountReportRoutes({ prisma }) {
  const read = requirePermission("billing.discount.read", { hospitalWide: true });
  return express
    .Router()
    .get("/discounts/report", read, validate({ query: discountReportQuery }), async (req, res) => {
      const { answer } = await discountReport({ prisma, ctx: requestContext(req, res), query: res.locals.query });
      req.log?.info({ action: "discount-report-opened", from: answer.from, to: answer.to, rows: answer.rows.length }, "discount report opened");
      res.json(answer);
    })
    .get("/discounts/report.csv", read, validate({ query: discountReportQuery }), async (req, res) => {
      const { answer } = await discountReport({ prisma, ctx: requestContext(req, res), query: res.locals.query, csv: true });
      req.log?.info({ action: "discount-report-downloaded", from: answer.from, to: answer.to, rows: answer.rows.length }, "discount report downloaded");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="discounts-${answer.month ?? `${answer.from}_${answer.to}`}.csv"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(reportCsv(answer));
    });
}
