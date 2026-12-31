// Demo laboratory steps on an inpatient's order (slice 19, W13): the blood count placed from the round on a patient in the ward is collected
// by the phlebotomist on the ward, received and resulted by the technician and released by the pathologist, all through the real services.
// Only the demo seed calls this, with the orders seedDemoWardCare placed (the ones planned "RELEASE"). Re-runs add nothing: an item that
// already has a sample is left alone.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { collect } from "../features/collection/collection.service.js";
import { receive } from "../features/receiving/receiving.service.js";
import { release, saveResult, verify } from "../features/results/results.service.js";
import { LAB_DEMO_DEFINITIONS } from "./lab-masters.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const VALUES = { "LAB-CBC": { HB: "13.2", TLC: "8.4", PLT: "262" } };

/** items: [{ itemId, encounterId, code, plan }]. Returns { released: n }. */
export async function seedDemoWardLab(prisma, { now = () => new Date(), items = [] } = {}) {
  const today = hospitalDate(now());
  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const phlebotomist = await userOf("suresh.kunwar");
  const technician = await userOf("kiran.mamgain");
  const pathologist = await userOf("shalini.raturi");
  let released = 0;
  for (const item of items.filter((i) => i.plan === "RELEASE")) {
    const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM lab_sample_item WHERE order_item_id = ${item.itemId}::uuid`;
    if (n > 0) continue;
    const body = { idChecked: true, containers: [{ container: LAB_DEMO_DEFINITIONS[item.code].container, orderItemIds: [item.itemId] }] };
    const { samples } = await collect({ prisma, ctx: phlebotomist, idem: idem("lab.collect", { visitId: item.encounterId, ...body }), encounterId: item.encounterId, body, today });
    await receive({ prisma, ctx: technician, sampleNo: samples[0].sampleNo, today });
    const values = Object.entries(VALUES[item.code]).map(([parameter, value]) => ({ parameter, value }));
    const saved = await saveResult({ prisma, ctx: technician, orderItemId: item.itemId, body: { version: 0, values }, today });
    const v = await verify({ prisma, ctx: technician, orderItemId: item.itemId, body: { version: saved.test.version }, today });
    await release({ prisma, ctx: pathologist, idem: idem("lab.release", { orderItemId: item.itemId, version: v.test.version }), orderItemId: item.itemId, body: { version: v.test.version }, today });
    released += 1;
  }
  return { released };
}
