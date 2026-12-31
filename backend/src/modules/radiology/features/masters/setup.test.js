// The imaging study setup (slice 13, M1, M3, M4, M5, M6, M7): a study is set up and re-versioned through the real routes and the approvals
// engine; stale and taken-meanwhile requests are refused; bookings keep the version they were made with and new ones take the newest.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asSystem, createService, createTestContext, ownerClient } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { defineStudy } from "#modules/radiology/index.js";
import { booked, key, newMachine, orderImaging, radWorld, stamp, today } from "#test/radiology-fixtures.js";

const M = "/api/v1/radiology/masters";
const APPROVALS = "/api/v1/approvals";
let ctx;
let owner;
let o;
let rw;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  owner = await ownerClient();
  o = await opdWorld(ctx);
  rw = await radWorld(ctx, o, { lab: false });
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const propose = (change, { who = rw.radiographer, note = null, headers = key() } = {}) => who.browser.post(`${M}/changes`, { note, change }, headers);
const proposed = async (change, opts) => {
  const res = await propose(change, opts);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.requestId;
};
const detail = async (id, who = rw.radiologist) => {
  const res = await who.browser.get(`${APPROVALS}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request;
};
const approve = async (id, who = rw.radiologist) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: (await detail(id, who)).payloadHash });
const approved = async (id) => {
  const res = await approve(id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const newService = () => createService(ctx.prisma, { category: "INVESTIGATION", departmentId: rw.departmentId, name: `Imaging setup ${hex()}` });
const study = async (serviceId, who = rw.desk) => (await who.browser.get(`${M}/studies/${serviceId}`)).body;
const create = (serviceId, over = {}) => ({
  op: "DEFINITION_CREATE", serviceId, modality: "XRAY", slotMinutes: 10, usesContrast: false, preparation: "Remove metal objects.",
  templateTechnique: "PA view.", templateFindings: "", templateImpression: "", ...over,
});
const versionOf = (d, over = {}) => {
  const v = d.currentVersion;
  return { op: "VERSION", definitionId: d.id, baseVersion: v.version, slotMinutes: v.slotMinutes, usesContrast: v.usesContrast, preparation: v.preparation, templateTechnique: v.templateTechnique, templateFindings: v.templateFindings, templateImpression: v.templateImpression, ...over };
};
async function setUp(over = {}) {
  const service = await newService();
  await approved(await proposed(create(service.id, over)));
  return { service, definition: (await study(service.id)).definition };
}

describe("who may do what", () => {
  it("reads need radiology.master.read; proposing needs .propose; approving needs .approve; nobody approves their own", async () => {
    const service = await newService();
    expect((await rw.nurse.browser.post(`${M}/studies/search`, {})).status).toBe(403);
    expect((await rw.nurse.browser.get(`${M}/studies/${service.id}`)).status).toBe(403);
    for (const who of [rw.desk, rw.radiographer, rw.radiologist, rw.superintendent]) expect((await who.browser.post(`${M}/studies/search`, {})).status).toBe(200);
    for (const who of [rw.superintendent, rw.nurse]) {
      expect((await propose(create(service.id), { who })).status).toBe(403);
      expect((await who.browser.post(`${M}/changes/check`, { note: null, change: create(service.id) })).status).toBe(403);
    }
    const id = await proposed(create(service.id), { who: rw.desk });
    for (const who of [rw.radiographer, rw.desk, rw.superintendent]) expect((await approve(id, who)).status).toBe(403);
    expect((await approve(id)).status).toBe(200);
    const own = await proposed(versionOf((await study(service.id)).definition), { who: rw.radiologist });
    const res = await approve(own, rw.radiologist);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("approval_own_request");
    expect((await approve(own, rw.radiologist2)).status).toBe(200);
  });
});

describe("setting a study up", () => {
  it("shows Not set up, Waiting, then the approved first version; an ordered study is then ready", async () => {
    const service = await newService();
    const listed = async (extra = {}) => (await rw.desk.browser.post(`${M}/studies/search`, { q: service.code, ...extra })).body.studies;
    expect(await listed()).toMatchObject([{ serviceId: service.id, state: "NOT_SET_UP", modality: null, version: null, slotMinutes: null, usesContrast: null, pending: [] }]);
    expect((await study(service.id)).definition).toBeNull();
    const id = await proposed(create(service.id, { modality: "ULTRASOUND", slotMinutes: 20 }), { note: "New scan" });
    expect(await listed({ state: "WAITING" })).toMatchObject([{ state: "WAITING", pending: [{ requestId: id, op: "DEFINITION_CREATE", note: "New scan" }] }]);
    expect(await listed({ state: "NOT_SET_UP" })).toEqual([]);
    expect((await propose(create(service.id))).body.code).toBe("definition_exists");
    expect((await detail(id)).detail).toMatchObject({ op: "DEFINITION_CREATE", before: null, existsNow: false });
    await approved(id);
    expect(await listed({ modality: "ULTRASOUND" })).toMatchObject([{ state: "APPROVED", modality: "ULTRASOUND", version: 1, status: "APPROVED", slotMinutes: 20, usesContrast: false, pending: [] }]);
    expect(await listed({ modality: "CT" })).toEqual([]);
    const got = await study(service.id);
    expect(got.definition).toMatchObject({
      serviceId: service.id,
      modality: "ULTRASOUND",
      currentVersion: { version: 1, status: "APPROVED", slotMinutes: 20, usesContrast: false, preparation: "Remove metal objects.", templateTechnique: "PA view.", templateFindings: "", templateImpression: "" },
      versions: [{ version: 1, status: "APPROVED" }],
    });
    const [v] = await rows("SELECT v.approval_request_id::text AS request FROM rad_definition_version v JOIN rad_study_definition d ON d.id = v.definition_id WHERE d.service_id = $1", [service.id]);
    expect(v.request).toBe(id);
    expect((await propose(create(service.id))).body.code).toBe("definition_exists");
    expect((await rw.desk.browser.get(`${M}/studies/${randomUUID()}`)).status).toBe(404);
    // It can be ordered now, and the order form says it is ready.
    const q = await o.doctor.browser.get(`/api/v1/opd/orderables?q=${service.code}`);
    expect(q.body.orderables).toMatchObject([{ id: service.id, ready: true, notReadyText: null }]);
  });

  it("refuses a service that is not an active Radiology investigation, and values the contract does not accept", async () => {
    const other = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: o.department.id, name: `Not imaging ${hex()}` });
    const refused = await propose(create(other.id));
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0]).toMatchObject({ path: "change.serviceId", code: "not_a_radiology_service" });
    const service = await newService();
    const check = async (over) => (await rw.desk.browser.post(`${M}/changes/check`, { note: null, change: create(service.id, over) })).status;
    expect(await check({})).toBe(200);
    expect(await check({ slotMinutes: 2 })).toBe(422);
    expect(await check({ slotMinutes: 500 })).toBe(422);
    expect(await check({ modality: "PET" })).toBe(422);
    expect(await check({ templateImpression: "x".repeat(2001) })).toBe(422);
    expect(await check({ preparation: "ab" })).toBe(422);
  });

  it("refuses at approval a service that got a definition meanwhile (definition_exists) and leaves the request waiting", async () => {
    const service = await newService();
    const id = await proposed(create(service.id));
    await asSystem(ctx.prisma, (tx) => defineStudy(tx, { serviceId: service.id, modality: "XRAY", slotMinutes: 10, usesContrast: false, effectiveFrom: today(), template: { technique: "x", findings: "", impression: "" } }));
    expect((await detail(id)).detail.existsNow).toBe(true);
    const res = await approve(id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("definition_exists");
    expect((await rows("SELECT status::text AS s FROM approval_request WHERE id = $1", [id]))[0].s).toBe("PENDING");
    await rw.radiographer.browser.post(`${APPROVALS}/${id}/withdraw`, {});
  });
});

describe("versions", () => {
  it("approves a new version with the template as the radiologist will see it (line breaks kept), and the modality stays fixed", async () => {
    const { service, definition } = await setUp();
    const findings = "Lungs: clear.\r\nHeart: normal size.\r\n\r\nBones: intact.";
    const id = await proposed(versionOf(definition, { templateFindings: findings, slotMinutes: 15 }), { note: "Longer slot and a findings template" });
    const shown = await detail(id);
    expect(shown.detail).toMatchObject({ op: "VERSION", stale: false, before: { version: 1, slotMinutes: 10, templateFindings: "" } });
    expect(shown.detail.change.templateFindings).toBe("Lungs: clear.\nHeart: normal size.\n\nBones: intact.");
    await approved(id);
    const v2 = (await study(service.id)).definition;
    expect(v2.currentVersion).toMatchObject({ version: 2, status: "APPROVED", slotMinutes: 15, templateFindings: "Lungs: clear.\nHeart: normal size.\n\nBones: intact.", note: "Longer slot and a findings template" });
    expect(v2.versions.map((v) => [v.version, v.status])).toEqual([[2, "APPROVED"], [1, "APPROVED"]]);
    expect((await propose({ ...versionOf(v2), modality: "CT" })).status).toBe(422);
    expect((await propose({ ...versionOf(v2), status: "APPROVED" })).status).toBe(422);
  });

  it("approves the provisional values as they are: version 2 APPROVED naming the request", async () => {
    const service = rw.services.usg;
    const definition = (await study(service.id)).definition;
    expect(definition.currentVersion.status).toBe("PROVISIONAL");
    const id = await proposed(versionOf(definition), { note: "Approve as they are" });
    await approved(id);
    const after = (await study(service.id)).definition;
    expect(after.currentVersion).toMatchObject({ version: 2, status: "APPROVED", slotMinutes: definition.currentVersion.slotMinutes, note: "Approve as they are" });
    expect((await rows("SELECT approval_request_id::text AS r FROM rad_definition_version v JOIN rad_study_definition d ON d.id = v.definition_id WHERE d.service_id = $1 AND v.version = 2", [service.id]))[0].r).toBe(id);
  });

  it("keeps a booking's version and gives a new booking the newest version and its slot length", async () => {
    const service = rw.services.ct;
    const definition = (await study(service.id)).definition;
    const machine = await newMachine(rw, "CT");
    const first = await booked(rw, await orderImaging(ctx, o, rw, "ct"), machine, stamp(today(), "09:00"));
    await approved(await proposed(versionOf(definition, { slotMinutes: definition.currentVersion.slotMinutes + 10 })));
    const second = await booked(rw, await orderImaging(ctx, o, rw, "ct"), machine, stamp(today(), "11:00"));
    const used = await rows("SELECT b.slot_minutes, v.version FROM rad_booking b JOIN rad_definition_version v ON v.id = b.definition_version_id WHERE b.id = ANY($1)", [[first.id, second.id]]);
    expect(used.map((r) => [r.version, r.slot_minutes]).sort()).toEqual([[1, definition.currentVersion.slotMinutes], [2, definition.currentVersion.slotMinutes + 10]]);
  });

  it("refuses a base version that is no longer current, at proposal and at approval", async () => {
    const { service, definition } = await setUp();
    const first = await proposed(versionOf(definition, { slotMinutes: 20 }));
    const second = await proposed(versionOf(definition, { slotMinutes: 25 }), { note: "Second" });
    await approved(first);
    expect((await detail(second)).detail.stale).toBe(true);
    expect((await rw.radiologist.browser.get(`${APPROVALS}/inbox`)).body.data.find((r) => r.id === second).blockedBy).toBe("master_changed");
    const res = await approve(second);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("master_changed");
    expect((await study(service.id)).definition.currentVersion.version).toBe(2);
    const old = await propose(versionOf(definition));
    expect(old.status).toBe(409);
    expect(old.body.code).toBe("master_changed");
    await rw.radiographer.browser.post(`${APPROVALS}/${second}/withdraw`, {});
    expect((await propose({ ...versionOf(definition), definitionId: randomUUID() })).status).toBe(404);
  });

  it("replays one Idempotency-Key as one request", async () => {
    const service = await newService();
    const headers = key();
    const a = await propose(create(service.id), { headers });
    const b = await propose(create(service.id), { headers });
    expect(b.body.requestId).toBe(a.body.requestId);
    expect((await rw.radiographer.browser.post(`${M}/changes`, { note: null, change: create(service.id) })).status).toBe(400);
    expect((await rw.radiographer.browser.post(`${APPROVALS}/${a.body.requestId}/withdraw`, {})).status).toBe(200);
  });
});
