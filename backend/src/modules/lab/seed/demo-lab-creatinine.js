// A released kidney function report for one patient, made through the lab's own services as the people the workflow names (the
// doctor orders, the cashier pays, the phlebotomist collects, the technician receives, enters and verifies, the pathologist
// releases). The radiology demo seed uses it so a contrast study has a creatinine within 30 days (spec slice 12, Seed).
// His_dev only, behind assertDemoDatabase. `clinic` is demoClinic's kit (opd), `who` the ordering doctor's key in it.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { collect } from "../features/collection/collection.service.js";
import { receive } from "../features/receiving/receiving.service.js";
import { release, saveResult, verify } from "../features/results/results.service.js";

const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** Returns the visit made. `creatinine` is the text value of CREAT, in mg/dL. */
export async function seedDemoLabCreatinine(prisma, { clinic, who = "anil", patientId, creatinine = "1.0", now = () => new Date() }) {
  const today = hospitalDate(now());
  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const phlebotomist = await userOf("suresh.kunwar");
  const technician = await userOf("kiran.mamgain");
  const pathologist = await userOf("shalini.raturi");

  const visit = await clinic.consult(who, patientId);
  const [item] = await clinic.order(who, visit, [{ code: "LAB-KFT" }]);
  await clinic.payItems(visit, [item.id]);
  await clinic.conclude(who, visit);

  const body = { idChecked: true, containers: [{ container: "PLAIN", orderItemIds: [item.id] }] };
  const { samples } = await collect({ prisma, ctx: phlebotomist, idem: idem("lab.collect", { visitId: visit.id, ...body }), encounterId: visit.id, body, today });
  await receive({ prisma, ctx: technician, sampleNo: samples[0].sampleNo, today });
  const values = Object.entries({ UREA: "30", CREAT: creatinine, K: "4.2", NA: "140" }).map(([parameter, value]) => ({ parameter, value }));
  const saved = (await saveResult({ prisma, ctx: technician, orderItemId: item.id, body: { version: 0, values }, today })).test;
  const verified = await verify({ prisma, ctx: technician, orderItemId: item.id, body: { version: saved.version }, today });
  await release({ prisma, ctx: pathologist, idem: idem("lab.release", { orderItemId: item.id, version: verified.test.version }), orderItemId: item.id, body: { version: verified.test.version }, today });
  return visit;
}
