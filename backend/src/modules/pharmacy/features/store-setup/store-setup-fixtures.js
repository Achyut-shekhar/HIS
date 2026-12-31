// Fixtures of the stores setup tests (slice 29): items, limits and logins no other test file touches (each call makes its own, with a unique code).
import { randomUUID } from "node:crypto";
import { createTestRole } from "#test/admin-fixtures.js";
import { loginAs, ownerClient, ownerExec } from "#test/helpers.js";

export const P = "/api/v1/pharmacy";
export const APPROVALS = "/api/v1/approvals";
export const key = () => ({ "Idempotency-Key": randomUUID() });
export const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
export const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;

/** A new medicine of its own: { id, code, genericId }. Outside the formulary unless asked. */
export async function newDrug({ inFormulary = false, essential = false } = {}) {
  const code = `ST1-${hex()}`;
  const [g] = await rows("INSERT INTO drug_generic (name, allergy_terms, essential) VALUES ($1, ARRAY[]::text[], $2) RETURNING id::text AS id", [`St1generic ${code}`, essential]);
  const [i] = await rows(
    `INSERT INTO drug_item (code, generic_id, brand_name, form, strength, dose_unit, default_route, schedule, in_formulary)
     VALUES ($1, $2::uuid, NULL, 'TABLET', '10 mg', 'TABLET', 'ORAL', 'NONE', $3) RETURNING id::text AS id`,
    [code, g.id, inFormulary],
  );
  return { id: i.id, code, genericId: g.id };
}

/** Runs `fn(client)` as the owner in one transaction (the system user acting) with the named triggers of `table` off, then commits. For planting rows the guards would refuse. */
export async function withTriggersOff(table, triggers, fn) {
  const c = await ownerClient();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', true)");
    for (const t of triggers) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${t}`);
    const out = await fn(c);
    for (const t of triggers) await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${t}`);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await c.end();
  }
}

/** A limit row planted for a role (from 2026-01-01, open ended): maxPaise null = no limit. */
export function plantLimit(roleCode, scope, maxPaise) {
  return withTriggersOff("pharmacy_approval_limit", ["pharmacy_approval_limit_guard"], (c) =>
    c.query("INSERT INTO pharmacy_approval_limit (role_code, scope, max_paise, valid_from) VALUES ($1, $2, $3, DATE '2026-01-01')", [roleCode, scope, maxPaise]),
  );
}

/** A role of its own that holds both approve permissions, with the given limits ({ po, adj }: paise, null = none, undefined = no row), and one login holding it: { role, who }. */
export async function limitedApprover(ctx, { po, adj } = {}) {
  const role = await createTestRole(ctx.prisma, ["pharmacy.purchase.approve", "pharmacy.adjustment.approve", "pharmacy.approval_limit.read"]);
  if (po !== undefined) await plantLimit(role.code, "PURCHASE_ORDER", po);
  if (adj !== undefined) await plantLimit(role.code, "STOCK_ADJUSTMENT", adj);
  return { role, who: await loginAs(ctx, { roles: [role.code] }) };
}
