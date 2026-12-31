// Demo laboratory cases for his_dev (spec slice 11, Seed). Only the demo seed (demo-seed.js) calls this, after the
// OPD seeds, the billing prices, the lab staff and the pathologist's registration. Everything goes through the real
// services as the person the workflow names (the front office registers the visit, the cashier takes the money, the
// doctor orders, the phlebotomist collects, the technician receives and enters, the pathologist releases), so every
// guard and audit row is the real one. Fifteen visits for today, each a different patient without a visit today:
//   1  three tests: lipid and CRP (urgent) paid and waiting for collection, ESR waiting for payment
//   2  collected, not received            3  received, no result
//   4  rejected (haemolysed), recollection due    5  resulted, not verified
//   6  verified, waiting for the pathologist
//   7  released, normal                   8  released with HIGH and LOW flags
//   9  Dr Priya Semwal's earlier fasting glucose (released by the technician alone), then
//   10 Dr Anil Joshi's fasting glucose for the same patient with a DELTA flag
//   11 a child's thyroid test: No range  12 an amended report (version 2, with its reason)
//   13 a critical potassium, told to the doctor and closed
//   14 a critical haemoglobin, still open (turns Overdue 30 minutes after seeding)
//   15 a test cancelled by the doctor after its sample was collected (insurer panel, so it was never paid)
// Every visit is finished (a signed note) once its orders are made, so no doctor is left with a queue of "in consultation".
import { hospitalDate } from "@his/shared/dates";
import { randomUUID } from "node:crypto";
import { demoClinic } from "#modules/opd/index.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { communicate } from "../features/critical/critical.service.js";
import { collect } from "../features/collection/collection.service.js";
import { receive, reject } from "../features/receiving/receiving.service.js";
import { amend, release, saveResult, verify } from "../features/results/results.service.js";
import { LAB_DEMO_DEFINITIONS, seedLabMasters } from "./lab-masters.js";

const ADULTS_NEEDED = 13;
const idem = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });

/** Seeds the cases. Returns { skipped: true } when a sample exists, else { skipped: false, masters, visits, encounterIds, criticals }. */
export async function seedDemoLab(prisma, { now = () => new Date() } = {}) {
  const today = hospitalDate(now());
  const masters = await seedLabMasters(prisma, { now });
  const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM lab_sample`;
  if (n > 0) return { skipped: true };

  const userOf = async (username) => {
    const u = await prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (!u) throw new Error(`The demo user ${username} is missing: run the demo seed from the start`);
    return { userId: u.id, sessionId: null, requestId: null };
  };
  const phlebotomist = await userOf("suresh.kunwar");
  const technician = await userOf("kiran.mamgain");
  const pathologist = await userOf("shalini.raturi");
  const clinic = await demoClinic(prisma, { now });

  const adults = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.sex IN ('MALE', 'FEMALE') AND p.birth_date <= (${today}::date - interval '30 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT ${ADULTS_NEEDED}`;
  if (adults.length < ADULTS_NEEDED) throw new Error(`seedDemoLab: ${ADULTS_NEEDED} demo patients without a visit today are needed`);
  const [child] = await prisma.$queryRaw`
    SELECT p.id::text AS id FROM patient p
     WHERE p.status = 'ACTIVE' AND p.deceased_at IS NULL AND p.birth_date > (${today}::date - interval '12 years') AND p.birth_date <= (${today}::date - interval '2 years')
       AND NOT EXISTS (SELECT 1 FROM encounter e WHERE e.patient_id = p.id AND e.service_date = ${today}::date)
     ORDER BY p.uhid LIMIT 1`;
  const next = (() => {
    let i = 0;
    return () => adults[i++].id;
  })();

  const encounterIds = [];
  const at = () => now();
  /** A visit with orders; the cash ones paid, the visit finished. { visit, items: Map code -> item }. */
  async function visitWith(who, patientId, codes, { pay = codes.map((c) => (typeof c === "string" ? c : c.code)), panel = null, finish = true } = {}) {
    const visit = await clinic.consult(who, patientId, { panel });
    encounterIds.push(visit.id);
    const items = await clinic.order(who, visit, codes.map((c) => (typeof c === "string" ? { code: c } : c)));
    const byCode = new Map(items.map((i) => [i.code, i]));
    if (pay.length > 0) await clinic.payItems(visit, pay.map((c) => byCode.get(c).id));
    if (finish) await clinic.conclude(who, visit);
    return { visit, items: byCode };
  }
  /** The phlebotomist collects these items (one sample per container); the samples. */
  async function collectItems(visit, items) {
    const groups = new Map();
    for (const i of items) {
      const container = LAB_DEMO_DEFINITIONS[i.code].container;
      groups.set(container, [...(groups.get(container) ?? []), i.id]);
    }
    const body = { idChecked: true, containers: [...groups].map(([container, orderItemIds]) => ({ container, orderItemIds })) };
    const out = await collect({ prisma, ctx: phlebotomist, idem: idem("lab.collect", { visitId: visit.id, ...body }), encounterId: visit.id, body, today });
    return out.samples;
  }
  const receiveSample = (sample) => receive({ prisma, ctx: technician, sampleNo: sample.sampleNo, today });
  const enter = async (item, values) => {
    const body = { version: 0, values: Object.entries(values).map(([parameter, value]) => ({ parameter, value })) };
    return (await saveResult({ prisma, ctx: technician, orderItemId: item.id, body, today })).test;
  };
  const verified = (item, test) => verify({ prisma, ctx: technician, orderItemId: item.id, body: { version: test.version }, today });
  const released = (item, test) => release({ prisma, ctx: pathologist, idem: idem("lab.release", { orderItemId: item.id, version: test.version }), orderItemId: item.id, body: { version: test.version }, today });
  /** Collect, receive, enter, verify: the verify answer. */
  async function toVerified(visit, item, values) {
    const [sample] = await collectItems(visit, [item]);
    await receiveSample(sample);
    return verified(item, await enter(item, values));
  }

  // 1 waiting for payment, waiting for collection, one urgent
  await visitWith("anil", next(), ["LAB-LIPID", { code: "LAB-CRP", priority: "URGENT" }, "LAB-ESR"], { pay: ["LAB-LIPID", "LAB-CRP"] });

  // 2 collected, not received
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-ESR"]);
    await collectItems(visit, [items.get("LAB-ESR")]);
  }
  // 3 received, no result
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-FBS"]);
    const [sample] = await collectItems(visit, [items.get("LAB-FBS")]);
    await receiveSample(sample);
  }
  // 4 rejected (haemolysed): the recollection is due
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-PPBS"]);
    const [sample] = await collectItems(visit, [items.get("LAB-PPBS")]);
    const [row] = await prisma.$queryRaw`SELECT version FROM lab_sample WHERE id = ${sample.id}::uuid`;
    const body = { version: row.version, reason: "HAEMOLYSED", note: null };
    await reject({ prisma, ctx: technician, idem: idem("lab.reject", { id: sample.id, ...body }), id: sample.id, body });
  }
  // 5 resulted, not verified
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-HBA1C"]);
    const [sample] = await collectItems(visit, [items.get("LAB-HBA1C")]);
    await receiveSample(sample);
    await enter(items.get("LAB-HBA1C"), { HBA1C: "6.1" });
  }
  // 6 verified, waiting for the pathologist
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-LFT"]);
    await toVerified(visit, items.get("LAB-LFT"), { BILT: "0.8", SGOT: "32", SGPT: "36", ALP: "98", ALB: "4.2" });
  }
  // 7 released, normal
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-CBC"]);
    const item = items.get("LAB-CBC");
    const v = await toVerified(visit, item, { HB: "14.0", TLC: "7.2", PLT: "250" });
    await released(item, v.test);
  }
  // 8 released with HIGH and LOW flags
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-KFT"]);
    const item = items.get("LAB-KFT");
    const v = await toVerified(visit, item, { UREA: "55", CREAT: "0.4", K: "4.2", NA: "140" });
    await released(item, v.test);
  }
  // 9, 10 a DELTA against an earlier released result of the same patient (two doctors, so two visits the same day)
  {
    const patientId = next();
    const first = await visitWith("priya", patientId, ["LAB-FBS"]);
    await toVerified(first.visit, first.items.get("LAB-FBS"), { GLU: "88" }); // a technician alone releases a test that needs no pathologist
    const second = await visitWith("anil", patientId, ["LAB-FBS"]);
    await toVerified(second.visit, second.items.get("LAB-FBS"), { GLU: "148" });
  }
  // 11 a child: no reference range fits
  if (child) {
    const { visit, items } = await visitWith("anil", child.id, ["LAB-TSH"]);
    await toVerified(visit, items.get("LAB-TSH"), { TSH: "2.50" });
  }
  // 12 an amended report: version 2 with a reason
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-CRP"]);
    const item = items.get("LAB-CRP");
    const v = await toVerified(visit, item, { CRP: "3.0" });
    await amend({ prisma, ctx: pathologist, idem: idem("lab.amend", { orderItemId: item.id }), orderItemId: item.id, body: { version: v.test.version, reason: "Transcription error corrected after a re-run", values: [{ parameter: "CRP", value: "4.5" }] }, today });
  }
  const criticals = [];
  // 13 a critical potassium: the technician told the doctor, the entry is closed
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-KFT"]);
    const item = items.get("LAB-KFT");
    const v = await toVerified(visit, item, { UREA: "38", CREAT: "1.0", K: "6.8", NA: "138" });
    const body = { toName: "Dr Anil Joshi", toRole: "Ordering doctor", how: "PHONE", readBack: true };
    await communicate({ prisma, ctx: technician, idem: idem("lab.critical_communication", { id: v.critical.id, ...body }), id: v.critical.id, body, now: at(), today });
    await released(item, v.test);
    criticals.push("closed");
  }
  // 14 a critical haemoglobin, still open
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-CBC"]);
    const item = items.get("LAB-CBC");
    const v = await toVerified(visit, item, { HB: "6.2", TLC: "9.0", PLT: "210" });
    await released(item, v.test);
    criticals.push("open");
  }
  // 15 cancelled by the doctor after collection (an insurer panel: nothing was paid, so nothing blocks the cancel)
  {
    const { visit, items } = await visitWith("anil", next(), ["LAB-CBC"], { pay: [], panel: { code: "TPA-ALAKNANDA", reference: "ALK-CLAIM-0099" } });
    const item = items.get("LAB-CBC");
    await collectItems(visit, [item]);
    await clinic.cancel("anil", item, "Ordered on the wrong patient's request");
  }
  return { skipped: false, masters, visits: encounterIds.length, encounterIds, criticals };
}
