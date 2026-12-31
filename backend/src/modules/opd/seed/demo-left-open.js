// Demo visits left open from yesterday for his_dev (spec slice 9, section 6).
// Only the demo seed (demo-seed.js) calls this, after the billing seed. They
// go through the real services as the demo users, with "today" = yesterday's
// hospital date for the new visits and the real today for closing one.
//
// The seed runs as his_app and the database stamps the receipt, the call-in and
// the tariff dates with its own clock, so yesterday's visits can only be ones
// that need none of them: the unpriced consultation CONS-EVENING has no price
// on any date, so a visit for it is WAITING at once (a charge exception, no
// fee to collect). Three visits of yesterday:
//   1 cash, WAITING             -> left open: front office closes it as not seen
//   2 corporate panel, WAITING  -> left open
//   3 cash, WAITING             -> closed as not seen by the clerk (a reason, a token kept)
// A REGISTERED visit with an unpaid fee, one with a paid fee and one still IN_CONSULTATION from yesterday
// cannot be planted for the same reason; they exist once a day has passed after a normal day's visits.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { closeNotSeen, createVisit } from "../features/visits/visits.service.js";

const DOCTOR = "EMP-1003";
const UNPRICED = "CONS-EVENING";
const CORPORATE = "CORP-RAJPUR";
const REASON = "Patient left the hospital before the doctor called";

/** Seeds them. Returns { skipped: true } when the demo not-seen visit exists, else { skipped: false, visits, leftOpen, notSeen }. */
export async function seedDemoLeftOpen(prisma, { now = () => new Date() } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const yesterday = addDays(today, -1);
  if ((await prisma.encounter.count({ where: { status: "NOT_SEEN", notSeenReason: REASON } })) > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const clerk = await userOf("kavita.rawat");
  const doctorStaff = await prisma.staff.findUnique({ where: { employeeNo: DOCTOR }, select: { id: true } });
  const department = await prisma.department.findUnique({ where: { code: "MEDICINE" }, select: { id: true } });
  const service = await prisma.billableService.findUnique({ where: { code: UNPRICED }, select: { id: true } });
  const corporate = await prisma.priceList.findUnique({ where: { code: CORPORATE }, select: { id: true } });
  if (!doctorStaff || !department || !service || !corporate) throw new Error("seedDemoLeftOpen: the demo staff, department, services and panels must be seeded first");
  const patients = await prisma.patient.findMany({ where: { deceasedAt: null }, orderBy: { uhid: "asc" }, take: 3, select: { id: true } });
  if (patients.length < 3) throw new Error("seedDemoLeftOpen: the demo patients must be seeded first");

  const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
  const make = async (patientId, payer) => {
    const body = { departmentId: department.id, doctorStaffId: doctorStaff.id, serviceId: service.id, visitType: "NEW", payer };
    const created = await createVisit({ prisma, ctx: clerk, idem: idem("opd.visit_create", { patientId, ...body, yesterday }), patientId, body, now: at, today: yesterday, withAmount: true });
    if (created.visit.status !== "WAITING") throw new Error("seedDemoLeftOpen: the unpriced consultation should have been WAITING at once");
    return created.visit;
  };

  await make(patients[0].id, { kind: "CASH" });
  await make(patients[1].id, { kind: "PANEL", priceListId: corporate.id, reference: "RJP-EMP-0003" });
  const unseen = await make(patients[2].id, { kind: "CASH" });
  const body = { version: unseen.version, reason: REASON };
  await closeNotSeen({ prisma, ctx: clerk, id: unseen.id, body, today, withAmount: false });
  return { skipped: false, visits: 3, leftOpen: 2, notSeen: 1 };
}
