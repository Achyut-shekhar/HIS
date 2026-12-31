// The package master (slice 27, E3, BI4 to BI6): packages with dated versions (included bed days in a class or lower, inclusions), one price per payer list per
// day, every change proposed by the billing executive and approved by the billing head (kind billing.package_change). A change is stale at decision when the package
// moved after the proposer saw it (the package's row version). Old bills keep their version and price (an admission's package is frozen on attach).
import { hospitalDate } from "@his/shared/dates";
import { PACKAGE_CHANGE_OP_LABELS } from "@his/shared/package-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { approvalIdOf } from "../../internal/proposal.js";
import * as repo from "./packages.repo.js";

export const PACKAGE_CHANGE_KIND = "billing.package_change";
export const PACKAGE_CHANGE_SCOPE = "billing.package_change_propose";
export const PACKAGE_CHANGE_LOCK = "billing.package_change";
const LOCK_TIMEOUT = "3s";
const held = (caller, code) => caller?.permissions?.get(code)?.all === true;

/** GET /billing/packages?status= -> { packages }. */
export async function listPackages({ prisma, query, now }) {
  return { packages: await repo.listPackages(prisma, { status: query.status, today: hospitalDate(now) }) };
}

/** GET /billing/packages/:id -> { package: PackageView }; 404 when there is none. */
export async function getPackage({ prisma, caller, id, now }) {
  const row = await repo.packageById(prisma, id, hospitalDate(now));
  if (!row) throw problems.notFound();
  const [versions, prices, pending] = await Promise.all([repo.versionsOf(prisma, id), repo.pricesOf(prisma, id), repo.pendingChangeOf(prisma, id)]);
  return { package: { ...row, versions, prices, pending, youCan: { propose: held(caller, "billing.package.change.propose") } } };
}

const conflict = (message, extra = {}) => new HttpProblem(409, PROBLEM.CONFLICT, message, extra);

/** The service codes of a version's inclusions that are not active services: refuses with a 422 naming nothing but the field. */
async function checkServices(db, version) {
  const codes = [...new Set(version.inclusions.filter((i) => i.kind === "SERVICE").map((i) => i.serviceCode))];
  if (codes.length === 0) return new Map();
  const found = await repo.servicesByCode(db, codes);
  const byCode = new Map(found.map((s) => [s.code, s]));
  if (codes.some((c) => !byCode.get(c)?.active)) throw problems.validation([{ field: "version.inclusions", message: "Every service in the package must be an active service of the catalogue" }]);
  return new Map(found.map((s) => [s.code, s.id]));
}

const todayRule = (field, date, today) => {
  if (date < today) throw problems.validation([{ field, message: "The date cannot be in the past" }]);
};

/** What is stored of a request (everything but the op, the ids and the reason). */
function bodyOf(request) {
  switch (request.op) {
    case "PACKAGE_CREATE":
      return { name: request.name, description: request.description, version: request.version };
    case "VERSION_ADD":
      return { version: request.version };
    case "PRICE_SET":
      return { priceListId: request.priceListId, pricePaise: request.pricePaise, validFrom: request.validFrom, validTo: request.validTo };
    default:
      return {};
  }
}

function summaryOf(request, pkg, list) {
  switch (request.op) {
    case "PACKAGE_CREATE":
      return `New package ${request.code}`;
    case "VERSION_ADD":
      return `New version of package ${pkg.code}`;
    case "PRICE_SET":
      return `Price of package ${pkg.code} for ${list.name}`.slice(0, 200);
    default:
      return `Deactivate package ${pkg.code}`;
  }
}

/**
 * POST /billing/package-changes -> { status: 201, replayed, changeId, approvalRequestId }. 404 no such package; 409 package_code_exists, package_pending { approvalRequestId },
 * conflict (the package moved since it was read), package_not_allowed { reason: PACKAGE_NOT_ACTIVE }; 422 an unknown or inactive service or payer, a past date.
 */
export async function proposePackageChange({ prisma, ctx, idem, approvals, body, now }) {
  const today = hospitalDate(now);
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, async () => {
      let pkg = null;
      let list = null;
      if (body.op === "PACKAGE_CREATE") {
        if (await repo.codeInUse(tx, body.code)) throw new HttpProblem(409, PROBLEM.PACKAGE_CODE_EXISTS, "That package code is in use");
        const pending = await repo.pendingCreateOfCode(tx, body.code);
        if (pending) throw new HttpProblem(409, PROBLEM.PACKAGE_PENDING, "A new package with that code already waits for the billing head", { approvalRequestId: pending.approvalRequestId });
        await checkServices(tx, body.version);
        todayRule("version.validFrom", body.version.validFrom, today);
      } else {
        pkg = await repo.lockPackage(tx, body.packageId);
        if (!pkg) throw problems.notFound();
        if (pkg.version !== body.packageVersion) throw conflict("The package changed since you read it: reload it");
        const pending = await repo.pendingChangeOf(tx, pkg.id);
        if (pending) throw new HttpProblem(409, PROBLEM.PACKAGE_PENDING, "A change to this package already waits for the billing head", { approvalRequestId: pending.approvalRequestId });
        if (pkg.status !== "ACTIVE") throw new HttpProblem(409, PROBLEM.PACKAGE_NOT_ALLOWED, "That package is not active", { reason: "PACKAGE_NOT_ACTIVE" });
        if (body.op === "VERSION_ADD") {
          await checkServices(tx, body.version);
          todayRule("version.validFrom", body.version.validFrom, today);
        }
        if (body.op === "PRICE_SET") {
          list = await repo.priceListById(tx, body.priceListId);
          if (!list || !list.active) throw problems.validation([{ field: "priceListId", message: "Choose an active payer" }]);
          todayRule("validFrom", body.validFrom, today);
        }
      }
      const id = await repo.insertChange(tx, {
        op: body.op,
        packageId: pkg?.id ?? null,
        code: body.op === "PACKAGE_CREATE" ? body.code : null,
        packageVersion: pkg ? body.packageVersion : null,
        body: bodyOf(body),
        reason: body.reason,
      });
      await approvals.requestApproval(tx, { kind: PACKAGE_CHANGE_KIND, subjectId: id, summary: summaryOf(body, pkg, list) });
      return { status: 201, resourceId: id };
    });
  });
  return { status: out.status, replayed: out.replayed, changeId: out.resourceId, approvalRequestId: await approvalIdOf(prisma, PACKAGE_CHANGE_KIND, out.resourceId) };
}

export { PACKAGE_CHANGE_OP_LABELS };
