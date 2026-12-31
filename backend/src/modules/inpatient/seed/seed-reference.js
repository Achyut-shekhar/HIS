// Reference data of the inpatient module: the bed classes (each priced by an ACCOMMODATION service whose tariff is the room rate), their
// provisional deposit rules (AD5, the hospital confirms them: docs/handover/open-decisions.md) and the beds of a ward. A bed class needs
// an approved catalogue service (HIS06), so the platform seed cannot make it: this runs after billing has the services (the demo seed,
// or a setup screen later). Idempotent: it adds what is missing and changes nothing.
import { toDbPaise } from "#platform/db/money.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";

/** Service code, display name and the provisional deposit rule (minimum and low-balance line, in paise) of each bed class. */
export const BED_CLASS_SEED = Object.freeze({
  GENERAL: { serviceCode: "BED-GENERAL", name: "General ward", minimumPaise: 500_000, lowBalancePaise: 200_000 },
  SEMI_PRIVATE: { serviceCode: "BED-SEMI", name: "Semi-private room", minimumPaise: 1_000_000, lowBalancePaise: 400_000 },
  PRIVATE: { serviceCode: "BED-PRIVATE", name: "Private room", minimumPaise: 2_000_000, lowBalancePaise: 800_000 },
  HDU: { serviceCode: "BED-HDU", name: "High dependency unit", minimumPaise: 2_500_000, lowBalancePaise: 1_000_000 },
  ICU: { serviceCode: "BED-ICU", name: "Intensive care unit", minimumPaise: 3_000_000, lowBalancePaise: 1_500_000 },
});

/**
 * Adds the bed classes (and their deposit rules) whose accommodation service exists and are not there yet.
 * Returns { classes: codes added, rules: codes added, missingServices: service codes not in the catalogue }.
 * `seed` may replace BED_CLASS_SEED (tests use their own service codes).
 */
export async function seedInpatientReference(prisma, { seed = BED_CLASS_SEED } = {}) {
  const report = { classes: [], rules: [], missingServices: [] };
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const [code, c] of Object.entries(seed)) {
      const [svc] = await tx.$queryRaw`SELECT id::text AS id FROM billable_service WHERE code = ${c.serviceCode} AND active AND category = 'ACCOMMODATION'`;
      if (!svc) {
        report.missingServices.push(c.serviceCode);
        continue;
      }
      let [cls] = await tx.$queryRaw`SELECT id::text AS id FROM bed_class WHERE code = ${code}::inpatient_ward_type`;
      if (!cls) {
        cls = await tx.bedClass.create({ data: { code, name: c.name, serviceId: svc.id }, select: { id: true } });
        report.classes.push(code);
      }
      const [rule] = await tx.$queryRaw`SELECT 1 AS one FROM deposit_rule WHERE bed_class_id = ${cls.id}::uuid`;
      if (!rule) {
        await tx.depositRule.create({ data: { bedClassId: cls.id, minimumPaise: toDbPaise(c.minimumPaise), lowBalancePaise: toDbPaise(c.lowBalancePaise) } });
        report.rules.push(code);
      }
    }
  });
  return report;
}

/**
 * Adds beds that are not there yet: `beds` is [{ unitId, bedClass, codes: ["W1-01", ...] }]. Returns the codes added.
 * A bed is created vacant and clean, in an active ward or ICU unit, of an existing bed class.
 */
export async function ensureBeds(prisma, beds) {
  const added = [];
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const { unitId, bedClass, codes } of beds) {
      const [cls] = await tx.$queryRaw`SELECT id::text AS id FROM bed_class WHERE code = ${bedClass}::inpatient_ward_type`;
      if (!cls) throw new Error(`ensureBeds: the bed class ${bedClass} is not set up`);
      for (const code of codes) {
        const [have] = await tx.$queryRaw`SELECT 1 AS one FROM bed WHERE code = ${code}`;
        if (have) continue;
        await tx.bed.create({ data: { code, unitId, bedClassId: cls.id } });
        added.push(code);
      }
    }
  });
  return added;
}
