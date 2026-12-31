// The billing settings (slice 28, E6, BL9): N, the set day of the interim bill for a long stay. Read by anyone who reads the limits; changed by the billing head (the database checks
// the permission too, HIS36). The change is audited (billing_setting is audited in full: who, when, the old and new value).
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import * as repo from "./settings.repo.js";

export const getSettings = async ({ prisma }) => ({ settings: await repo.readSettings(prisma) });

/** PUT /billing/settings -> { settings }; 409 conflict for a stale version. */
export async function putSettings({ prisma, ctx, body }) {
  await withTx(prisma, ctx, async (tx) => {
    if (!(await repo.updateSettings(tx, body))) throw problems.conflict();
  });
  return getSettings({ prisma });
}
