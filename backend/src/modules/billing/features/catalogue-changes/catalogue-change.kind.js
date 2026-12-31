// The billing.catalogue_change approval kind (spec section 3.8). Its apply is
// the only writer of services and panels; the triggers
// billable_service_before_write and price_list_before_write refuse any row or
// change that an APPROVED catalogue line does not say (HIS06), and refuse a
// deactivation while the target has a current or future price.
//
// It uses the same lock as billing.tariff_change (billing.tariff), for
// decisions as well as proposals: a deactivation and a price approval for the
// same service or list must never interleave, because each one's database
// check reads only committed rows.
//
// apply runs in the approving transaction (the engine has set the request
// APPROVED, so the triggers see it), holding the billing.tariff lock:
//   1. the lines; the UPDATE and DEACTIVATE targets locked FOR UPDATE;
//   2. every line re-checked (section 3.8 steps 1 to 5) against the locked
//      rows, and each target's version still the basis the maker saw: any
//      failure is 409 catalogue_change_stale { lines } (changed_since_proposed
//      for a version that moved), and nothing is written;
//   3. writes in a fixed order: panels created, services created, service
//      updates, then deactivations. Each UPDATE requires the basis version and
//      an active row, and the counts must match the plan (else a 500: the
//      rows were locked).
// A 23505 (a code taken by a writer outside the lock) and an HIS06 propagate
// as they are: the error handler answers 409 duplicate and 500 (logged as the
// SQLSTATE only). Any refusal rolls the decision back too: the request stays
// PENDING. There is no annotate: nothing makes a catalogue request
// unapprovable with time.
import { PROBLEM } from "@his/shared/problems";
import { lockByName } from "#platform/db/locks.js";
import { HttpProblem } from "#platform/http/problem.js";
import { BILLING_LIMITS } from "../../billing.limits.js";
import { BILLING_LOCK } from "../tariff-changes/tariff-changes.service.js";
import { OP } from "./catalogue-change.policy.js";
import * as repo from "./catalogue-changes.repo.js";
import { CATALOGUE_CHANGE_KIND, recheckCatalogueChange } from "./catalogue-changes.service.js";

async function loadChange(db, id) {
  const change = await repo.findChange(db, id);
  if (!change) throw new Error("billing.catalogue_change: no such catalogue change"); // changes are never deleted: a bug
  return change;
}

/** What the approver signs: the header and every line, ordered by line_no (plain JSON). */
async function payload(db, id) {
  const change = await loadChange(db, id);
  const lines = await repo.linesOfChange(db, id);
  return {
    note: change.note ?? null,
    source: change.source,
    fileSha256: change.fileSha256 ?? null,
    lines: lines.map((l) => ({
      lineNo: l.lineNo,
      op: l.op,
      code: l.code,
      serviceId: l.serviceId ?? null,
      priceListId: l.priceListId ?? null,
      basisVersion: l.basisVersion ?? null,
      name: l.name ?? null,
      category: l.category ?? null,
      departmentId: l.departmentId ?? null,
      doctorPricing: l.doctorPricing ?? null,
      payerType: l.payerType ?? null,
      fallbackToCash: l.fallbackToCash ?? null,
    })),
  };
}

/**
 * The detail GET /approvals/:id shows: the header, every line as a
 * CataloguePreview whose `before` is the target as it is now, and staleLines:
 * the lines apply would refuse now (only while the request is PENDING; once
 * decided, `before` is the row as it is now, after the change).
 */
async function describe(db, request, { today }) {
  const change = await loadChange(db, request.subjectId);
  const lines = await repo.linesOfChange(db, change.id);
  const { stale, previews } = await recheckCatalogueChange(db, { lines, today });
  return {
    note: change.note ?? null,
    source: change.source,
    fileName: change.fileName ?? null,
    fileSha256: change.fileSha256 ?? null,
    lineCount: change.lineCount,
    lines: previews,
    staleLines: request.status === "PENDING" ? stale : [],
  };
}

/** Writes the approved change. Returns { servicesCreated, servicesUpdated, servicesDeactivated, panelsCreated, panelsDeactivated }. */
async function apply(tx, request, { today }) {
  // The engine already holds it (lockName); taken again here so this writer
  // serialises with tariff changes whatever the registration says.
  await lockByName(tx, BILLING_LOCK);
  const change = await loadChange(tx, request.subjectId);
  const lines = await repo.linesOfChange(tx, change.id);
  const { stale, plans } = await recheckCatalogueChange(tx, { lines, today, lock: true });
  if (stale.length > 0) {
    throw new HttpProblem(409, PROBLEM.CATALOGUE_CHANGE_STALE, "The catalogue changed since this was proposed; reject this change so it is proposed again", {
      lines: stale,
    });
  }

  const of = (op) => plans.filter((p) => p.plan.store.op === op).map((p) => p.plan.store);
  const panels = of(OP.PRICE_LIST_CREATE);
  const services = of(OP.SERVICE_CREATE);
  const updates = of(OP.SERVICE_UPDATE).map((s) => ({ ...s, id: s.serviceId }));
  const serviceEnds = of(OP.SERVICE_DEACTIVATE).map((s) => ({ id: s.serviceId, basisVersion: s.basisVersion }));
  const panelEnds = of(OP.PRICE_LIST_DEACTIVATE).map((s) => ({ id: s.priceListId, basisVersion: s.basisVersion }));

  const counted = (n, expected, what) => {
    if (n !== expected) throw new Error(`billing.catalogue_change: ${what} did not apply as planned`); // the targets were locked: a bug
    return n;
  };
  const panelsCreated = counted(await repo.insertPanels(tx, panels), panels.length, "a panel creation");
  const servicesCreated = counted(await repo.insertServices(tx, services), services.length, "a service creation");
  const servicesUpdated = counted(await repo.updateServices(tx, updates), updates.length, "a service update");
  const servicesDeactivated = counted(await repo.deactivateServices(tx, serviceEnds), serviceEnds.length, "a service deactivation");
  const panelsDeactivated = counted(await repo.deactivatePanels(tx, panelEnds), panelEnds.length, "a panel deactivation");
  return { servicesCreated, servicesUpdated, servicesDeactivated, panelsCreated, panelsDeactivated };
}

/** The kind createBillingModule registers (after billing.tariff_change). */
export const catalogueChangeKind = Object.freeze({
  kind: CATALOGUE_CHANGE_KIND,
  title: "Catalogue change",
  approvePermission: "billing.catalogue.approve",
  readPermission: "billing.tariff.read",
  lockName: BILLING_LOCK,
  txTimeoutMs: BILLING_LIMITS.bulkTxTimeoutMs,
  payload,
  describe,
  apply,
});
