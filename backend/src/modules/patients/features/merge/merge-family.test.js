// Slice 15: the family reads that guard patient safety (the contrast creatinine, JS and database), what a MERGED record's open visit can still do,
// and two decisions racing on one request.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { latestReleasedCreatinine } from "#modules/lab/index.js";
import { createTestContext, loginAs, ownerClient } from "#test/helpers.js";
import { createPatient, opdWorld, openSession, postVisit, visitBody } from "#test/opd-fixtures.js";
import { radWorld, releaseCreatinine } from "#test/radiology-fixtures.js";

const key = () => ({ "Idempotency-Key": randomUUID() });
let ctx;
let owner;
let w;
let records;
let records2;
beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ownerClient();
  w = await opdWorld(ctx);
  records = await loginAs(ctx, { roles: ["medical_records"] });
  records2 = await loginAs(ctx, { roles: ["medical_records"] });
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
async function propose(survivor, loser, over = {}) {
  const v = async (id) => (await rows("SELECT version FROM patient WHERE id = $1", [id]))[0].version;
  return records.browser.post(
    "/api/v1/patients/merges",
    { survivorId: survivor.id, mergedId: loser.id, survivorVersion: await v(survivor.id), mergedVersion: await v(loser.id), reason: "Same person", acknowledgedWarnings: [], ...over },
    key(),
  );
}
const approve = async (id, who = records2) => who.browser.post(`/api/v1/approvals/${id}/approve`, { expectedPayloadHash: (await who.browser.get(`/api/v1/approvals/${id}`)).body.request.payloadHash });

describe("a MERGED record's open visit keeps working", () => {
  it("the visit opened before the merge can still be cancelled; a new one is refused", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const visit = (await postVisit(w.frontOffice.browser, b.id, visitBody(w))).body.visit;
    const p = await propose(a, b, { acknowledgedWarnings: ["RECENT_VISIT_ON_KNOWN_RECORD"] });
    expect((await approve(p.body.requestId)).status).toBe(200);
    const cancelled = await w.frontOffice.browser.post(`/api/v1/opd/visits/${visit.id}/cancel`, { reason: "Patient left", version: visit.version });
    expect(cancelled.status).toBe(200);
    expect((await postVisit(w.frontOffice.browser, b.id, visitBody(w))).body.code).toBe("patient_merged");
  });
});

describe("the contrast creatinine follows the family", () => {
  it("a creatinine released on the merged record is the survivor's; the database guard reads the family too", async () => {
    expect((await openSession(w.cashier.browser)).status).toBe(201);
    const rw = await radWorld(ctx, w);
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    await releaseCreatinine(ctx, w, rw, b, "1.4");
    expect(await latestReleasedCreatinine(ctx.prisma, a.id)).toBeNull();
    const p = await propose(a, b, { acknowledgedWarnings: ["RECENT_VISIT_ON_KNOWN_RECORD"] });
    expect((await approve(p.body.requestId)).status).toBe(200);
    expect((await latestReleasedCreatinine(ctx.prisma, a.id))?.value?.toString()).toBe("1.4");
    expect((await latestReleasedCreatinine(ctx.prisma, b.id))?.value?.toString()).toBe("1.4");
  });
});

describe("two decisions on one request", () => {
  it("race: exactly one applies, the other is refused; the pair is merged once", async () => {
    const [a, b] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const p = await propose(a, b);
    const records3 = await loginAs(ctx, { roles: ["medical_records"] });
    const hash = (await records2.browser.get(`/api/v1/approvals/${p.body.requestId}`)).body.request.payloadHash;
    const results = await Promise.all([records2, records3].map((who) => who.browser.post(`/api/v1/approvals/${p.body.requestId}/approve`, { expectedPayloadHash: hash })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await rows("SELECT 1 FROM patient_merge WHERE merged_id = $1", [b.id])).toHaveLength(1);
  });
});
