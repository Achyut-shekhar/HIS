// The demo packages for his_dev (slice 27, E10): three packages with their prices on cash and the panels, a later dated version of one, and one package change left
// waiting for the billing head. Only the demo seed (src/demo-seed.js) calls this, after the demo staff and the catalogue. Everything goes through the real maker-checker
// path: amit.thapa proposes through proposePackageChange, sunita.pant approves through the engine's decide() on a private approvals engine (the API's registry is frozen).
// Re-runs add nothing: each package, each price, the later version and the waiting change is recognised by what is stored, never by a marker alone.
import { randomUUID } from "node:crypto";
import { packageChangeRequest } from "@his/shared/contracts/packages";
import { addDays, hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { packageChangeKind } from "../features/packages/package-change.kind.js";
import { PACKAGE_CHANGE_SCOPE, proposePackageChange } from "../features/packages/packages.service.js";
import { DEMO_GOVT_SCHEME, DEMO_INSURER, DEMO_TPA } from "./synthetic-services.js";

const MAKER = "amit.thapa";
const APPROVER = "sunita.pant";
const reasonOf = (what) => `Opening ${what} agreed with the surgical departments and the payers (synthetic)`;

/** The three packages. Prices are in paise, by price list code. Synthetic. */
export const DEMO_PACKAGES = Object.freeze({
  LAPCHOLE: Object.freeze({
    code: "PKG-LAPCHOLE",
    name: "Laparoscopic cholecystectomy package",
    description: "Keyhole removal of the gallbladder with the stay and the usual tests",
    version: {
      bedDays: 2,
      bedClass: "SEMI_PRIVATE",
      exclusionsNote: "Implants, intensive care and complications are billed separately",
      inclusions: [
        { kind: "SERVICE", serviceCode: "LAB-CBC", quantityLimit: 2 },
        { kind: "CATEGORY", category: "INVESTIGATION", limitPaise: 300_000 },
        { kind: "MEDICINES", limitPaise: 400_000 },
      ],
    },
    prices: { CASH: 6_500_000, [DEMO_TPA]: 6_000_000, [DEMO_INSURER]: 6_200_000 },
  }),
  HERNIA: Object.freeze({
    code: "PKG-HERNIA",
    name: "Hernia repair package",
    description: "Repair of an inguinal hernia with the stay and the usual tests",
    version: {
      bedDays: 2,
      bedClass: "GENERAL",
      exclusionsNote: "Mesh of a special make and complications are billed separately",
      inclusions: [
        { kind: "CATEGORY", category: "INVESTIGATION", limitPaise: 200_000 },
        { kind: "MEDICINES", limitPaise: 250_000 },
      ],
    },
    prices: { CASH: 4_500_000, [DEMO_TPA]: 4_200_000, [DEMO_INSURER]: 4_300_000 },
  }),
  FRACTURE: Object.freeze({
    code: "PKG-FRACTURE-FIX",
    name: "Fracture fixation under the state scheme",
    description: "Fixation of a long bone fracture with the stay, the tests and the medicines",
    version: {
      bedDays: 5,
      bedClass: "GENERAL",
      exclusionsNote: "Implants beyond the scheme's list and intensive care are billed separately",
      inclusions: [
        { kind: "CATEGORY", category: "INVESTIGATION", limitPaise: 400_000 },
        { kind: "MEDICINES", limitPaise: 600_000 },
      ],
    },
    prices: { [DEMO_GOVT_SCHEME]: 5_500_000, CASH: 8_000_000 },
  }),
});

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

async function actorOf(prisma, username, at) {
  const u = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!u) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: u.id, staffId: u.staffId }, at));
  return { userId: u.id, ctx: { userId: u.id, sessionId: null, requestId: null }, actor: actorFromAuth({ userId: u.id, sessionId: null, permissions, reauthAt: at, authenticatedAt: at }) };
}

/**
 * Seeds the packages. Returns { skipped: true, reason } or { skipped: false, created: [package codes made now], prices: n, laterVersion: boolean, pending: boolean }.
 * `now` is the clock; one reading gives the instant and the hospital date.
 */
export async function seedDemoPackages(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const maker = await actorOf(prisma, MAKER, at);
  const approver = await actorOf(prisma, APPROVER, at);
  if (!maker || !approver) return { skipped: true, reason: "NO_DEMO_USER" };
  const lists = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM price_list WHERE active`).map((l) => [l.code, l.id]));
  if (!["CASH", DEMO_TPA, DEMO_INSURER, DEMO_GOVT_SCHEME].every((c) => lists.has(c))) return { skipped: true, reason: "NO_PANELS" };
  const known = new Set((await prisma.$queryRaw`SELECT code FROM billable_service WHERE active AND code = 'LAB-CBC'`).map((s) => s.code));
  if (!known.has("LAB-CBC")) return { skipped: true, reason: "NO_SERVICES" };

  const approvals = createApprovals();
  approvals.registerKind(packageChangeKind);
  const out = { skipped: false, created: [], prices: 0, laterVersion: false, pending: false };

  /** Proposes `body` as the maker and (when `approve`) decides it as the head; returns the approval request id. */
  const change = async (raw, { approve }) => {
    const body = packageChangeRequest.parse(raw);
    const res = await proposePackageChange({ prisma, ctx: maker.ctx, idem: idem(PACKAGE_CHANGE_SCOPE, body), approvals, body, now: at });
    if (approve) {
      const row = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: res.approvalRequestId }, select: { payloadHash: true } });
      await approvals.decide({ prisma, actor: approver.actor, id: res.approvalRequestId, action: "approve", expectedPayloadHash: row.payloadHash, now: at });
    }
    return res.approvalRequestId;
  };
  const packageOf = async (code) => (await prisma.$queryRaw`SELECT id::text AS id, version FROM billing_package WHERE code = ${code}`)[0] ?? null;

  for (const def of Object.values(DEMO_PACKAGES)) {
    let pkg = await packageOf(def.code);
    if (!pkg) {
      const [pending] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_package_change WHERE code = ${def.code} AND status = 'PENDING'`;
      if (pending) continue; // left waiting by an earlier run or in the app: the head decides it
      await change(
        { op: "PACKAGE_CREATE", code: def.code, name: def.name, description: def.description, version: { validFrom: today, ...def.version }, reason: reasonOf(`package ${def.code}`) },
        { approve: true },
      );
      out.created.push(def.code);
      pkg = await packageOf(def.code);
    }
    for (const [listCode, pricePaise] of Object.entries(def.prices)) {
      const [have] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_package_price WHERE package_id = ${pkg.id}::uuid AND price_list_id = ${lists.get(listCode)}::uuid`;
      const [waiting] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_package_change WHERE package_id = ${pkg.id}::uuid AND status = 'PENDING'`;
      if (have || waiting) continue;
      pkg = await packageOf(def.code);
      await change({ op: "PRICE_SET", packageId: pkg.id, packageVersion: pkg.version, priceListId: lists.get(listCode), pricePaise, validFrom: today, validTo: null, reason: reasonOf(`price of ${def.code}`) }, { approve: true });
      out.prices += 1;
    }
  }

  // A later dated version of the keyhole package (one more bed day from a month on), then one price change left waiting for the billing head.
  const lap = await packageOf(DEMO_PACKAGES.LAPCHOLE.code);
  if (lap) {
    const [versions] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM billing_package_version WHERE package_id = ${lap.id}::uuid`;
    const [waiting] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_package_change WHERE package_id = ${lap.id}::uuid AND status = 'PENDING'`;
    if (versions.n < 2 && !waiting) {
      await change(
        { op: "VERSION_ADD", packageId: lap.id, packageVersion: lap.version, version: { validFrom: addDays(today, 30), ...DEMO_PACKAGES.LAPCHOLE.version, bedDays: 3 }, reason: "From next month the package includes three bed days, as the surgeons asked (synthetic)" },
        { approve: true },
      );
      out.laterVersion = true;
    }
    const govt = lists.get(DEMO_GOVT_SCHEME);
    const [asked] = await prisma.$queryRaw`
      SELECT 1 AS one FROM billing_package_change WHERE package_id = ${lap.id}::uuid AND op = 'PRICE_SET' AND body ->> 'priceListId' = ${govt}
      UNION ALL SELECT 1 FROM billing_package_price WHERE package_id = ${lap.id}::uuid AND price_list_id = ${govt}::uuid`;
    const [waitingNow] = await prisma.$queryRaw`SELECT 1 AS one FROM billing_package_change WHERE package_id = ${lap.id}::uuid AND status = 'PENDING'`;
    if (!asked && !waitingNow) {
      const fresh = await packageOf(DEMO_PACKAGES.LAPCHOLE.code);
      await change(
        { op: "PRICE_SET", packageId: fresh.id, packageVersion: fresh.version, priceListId: govt, pricePaise: 5_800_000, validFrom: today, validTo: null, reason: "The state scheme agreed to take the keyhole package at this rate (synthetic)" },
        { approve: false },
      );
      out.pending = true;
    }
  }
  return out;
}
