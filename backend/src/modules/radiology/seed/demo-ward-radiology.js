// Demo radiology step on an inpatient's order (slice 19, W13): the chest X-ray placed from the round on a patient in the ward is booked by the
// radiology desk for tomorrow, through the real booking service (the study is never held for payment). Only the demo seed calls this, with the
// orders seedDemoWardCare placed (the ones planned "BOOK"). Re-runs add nothing: an item that is already booked is left alone.
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate } from "@his/shared/dates";
import { HttpProblem } from "#platform/http/problem.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { book } from "../features/booking/booking.service.js";
import { getMachines } from "../features/machines/machines.service.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const SLOTS = ["16:40", "16:10", "15:40", "15:10", "14:40", "14:10", "13:40", "13:10", "12:40"]; // late in the day: the radiology cases take the morning

/** items: [{ itemId, plan }]. Returns { booked: n }. */
export async function seedDemoWardRadiology(prisma, { now = () => new Date(), items = [] } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const date = addDays(today, 1);
  const desk = await prisma.user.findUnique({ where: { username: "lalit.badoni" }, select: { id: true } });
  if (!desk) throw new Error("The demo user lalit.badoni is missing: run the demo seed from the start");
  const machine = (await getMachines(prisma)).machines.find((m) => m.code === "XR-1");
  if (!machine) return { booked: 0 };
  let booked = 0;
  for (const item of items.filter((i) => i.plan === "BOOK")) {
    const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM rad_booking WHERE order_item_id = ${item.itemId}::uuid`;
    if (n > 0) continue;
    for (const hhmm of SLOTS) {
      const body = { orderItemId: item.itemId, machineId: machine.id, startsAt: `${date}T${hhmm}:00+05:30` };
      try {
        await book({ prisma, ctx: { userId: desk.id, sessionId: null, requestId: null }, idem: idem("radiology.booking_create", body), body, now: at, today });
        booked += 1;
        break;
      } catch (e) {
        if (!(e instanceof HttpProblem) || e.code !== "slot_taken") throw e; // a taken slot: try the next; anything else is a real failure
      }
    }
  }
  return { booked };
}
