// Fixtures for the asset register tests (slice 32, part 1): the facilities people logged in, a unit per test file, assets with unique serial numbers, and imaging machines made by the
// radiology desk. Every file makes its own world (random codes), so files of one worker never share an asset or a machine.
import { randomUUID } from "node:crypto";
import { createUnit, loginAs, ownerExec } from "./helpers.js";

export const F = "/api/v1/facilities";
export const key = () => ({ "Idempotency-Key": randomUUID() });
const rnd = () => randomUUID().slice(0, 8).toUpperCase();

/** { manager, engineer, technician, superintendent, desk, plain (a staff login with no role), unit, unit2 } */
export async function assetWorld(ctx) {
  const [manager, engineer, technician, superintendent, desk, plain] = await Promise.all(
    ["facilities_manager", "biomedical_engineer", "maintenance_technician", "medical_superintendent", "radiology_desk"].map((r) => loginAs(ctx, { roles: [r] })).concat(loginAs(ctx, { roles: [] })),
  );
  return { manager, engineer, technician, superintendent, desk, plain, unit: await createUnit(ctx.prisma, { kind: "WARD" }), unit2: await createUnit(ctx.prisma, { kind: "ICU" }) };
}

/** A valid body for POST /assets (a serial number of its own). */
export const assetBody = (w, over = {}) => ({
  kind: "BIOMEDICAL",
  name: "Ventilator",
  category: "VENTILATOR",
  make: `Make${rnd()}`,
  model: "V-100",
  serialNumber: `SN-${rnd()}`,
  criticality: "LIFE_SUPPORT",
  commissionedOn: "2024-03-15",
  pmEveryMonths: 6,
  calibrationEveryMonths: 12,
  unitId: w.unit.id,
  place: "Bay 3",
  ...over,
});

/** The asset (throws unless 201), made by the engineer for BIOMEDICAL and the manager for FACILITY. */
export async function newAsset(w, over = {}) {
  const kind = over.kind ?? "BIOMEDICAL";
  const who = kind === "BIOMEDICAL" ? w.engineer : w.manager;
  const body = assetBody(w, kind === "FACILITY" ? { name: "Air conditioner", category: "AIR_CONDITIONER", criticality: "NORMAL", ...over } : over);
  const res = await who.browser.post(`${F}/assets`, body, key());
  if (res.status !== 201) throw new Error(`newAsset ${res.status} ${res.body?.code}`);
  return res.body.asset;
}

/** A new imaging machine (a code of its own), added by the radiology desk. */
export async function newMachine(w, modality = "XRAY") {
  const code = `M${rnd().slice(0, 6)}`;
  const res = await w.desk.browser.post("/api/v1/radiology/machines", { code, name: `Machine ${code}`, modality }, key());
  if (res.status !== 201) throw new Error(`newMachine ${res.status}`);
  return res.body.machine;
}

export const vendorId = async (name = `Vendor ${rnd()}`) => (await ownerExec("INSERT INTO vendor (name) VALUES ($1) RETURNING id::text AS id", [name])).rows[0].id;
