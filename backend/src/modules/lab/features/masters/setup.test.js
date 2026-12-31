// The lab test setup (slice 13, M1, M3, M4, M5, M6, M7): a test is set up, its ranges re-proposed and approved through the real routes
// and the approvals engine; stale and taken-meanwhile requests are refused; and a result entered after an approved set stores the new version.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineLabTest } from "#modules/lab/index.js";
import { asSystem, createService, createTestContext, ownerClient, ownerExec } from "#test/helpers.js";
import { opdWorld, openSession } from "#test/opd-fixtures.js";
import { box, key, L, labWorld, orderLab, save, toReceived, today } from "#test/lab-fixtures.js";

const M = "/api/v1/lab/masters";
const APPROVALS = "/api/v1/approvals";
let ctx;
let owner;
let o;
let lw;
const hex = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();

beforeAll(async () => {
  ctx = await createTestContext({ config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  owner = await ownerClient();
  o = await opdWorld(ctx);
  lw = await labWorld(ctx, o, { only: ["tsh"] });
  expect((await openSession(o.cashier.browser)).status).toBe(201);
});
afterAll(async () => {
  await owner.end();
  await ctx.close();
});

const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const propose = (change, { who = lw.tech, note = null, headers = key() } = {}) => who.browser.post(`${M}/changes`, { note, change }, headers);
const proposed = async (change, opts) => {
  const res = await propose(change, opts);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.requestId;
};
const detail = async (id, who = lw.pathologist) => {
  const res = await who.browser.get(`${APPROVALS}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request;
};
const approve = async (id, who = lw.pathologist) => who.browser.post(`${APPROVALS}/${id}/approve`, { expectedPayloadHash: (await detail(id, who)).payloadHash });
const approved = async (id) => {
  const res = await approve(id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const newService = () => createService(ctx.prisma, { category: "INVESTIGATION", departmentId: lw.departmentId, name: `Lab setup ${hex()}` });
const test = async (serviceId, who = lw.tech) => (await who.browser.get(`${M}/tests/${serviceId}`)).body;
const create = (serviceId, over = {}) => ({
  op: "DEFINITION_CREATE",
  serviceId,
  container: "PLAIN",
  needsPathologist: false,
  parameters: [{ code: "VALX", name: "Value x", unit: "mg/dL", kind: "NUMERIC", decimals: 1 }],
  ranges: [{ parameterCode: "VALX", sex: "ANY", ageMinDays: 6575, ageMaxDays: null, low: "1.0", high: "5.0" }],
  rules: [{ parameterCode: "VALX", criticalLow: "0.5", criticalHigh: "9.0" }],
  ...over,
});
/** A set-up test: { service, definitionId }. */
async function setUp(over = {}) {
  const service = await newService();
  await approved(await proposed(create(service.id, over)));
  return { service, definitionId: (await test(service.id)).definition.id };
}
const rangeSet = (d, over = {}) => ({ op: "RANGE_SET", definitionId: d.id, baseVersion: d.currentSet.version, ranges: d.currentSet.ranges, rules: d.currentSet.rules, ...over });

describe("who may do what", () => {
  it("reads need lab.master.read; proposing needs .propose; approving needs .approve; nobody approves their own", async () => {
    const service = await newService();
    for (const who of [lw.nurse]) {
      expect((await who.browser.post(`${M}/tests/search`, {})).status).toBe(403);
      expect((await who.browser.get(`${M}/tests/${service.id}`)).status).toBe(403);
    }
    for (const who of [lw.phlebotomist, lw.superintendent, lw.tech, lw.pathologist]) expect((await who.browser.post(`${M}/tests/search`, {})).status).toBe(200);
    for (const who of [lw.phlebotomist, lw.superintendent, lw.nurse]) {
      expect((await propose(create(service.id), { who })).status).toBe(403);
      expect((await who.browser.post(`${M}/changes/check`, { note: null, change: create(service.id) })).status).toBe(403);
    }
    const id = await proposed(create(service.id), { who: lw.both });
    expect((await approve(id, lw.tech)).status).toBe(403);
    expect((await approve(id, lw.superintendent)).status).toBe(403);
    const own = await approve(id, lw.both);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe("approval_own_request");
    expect((await approve(id)).status).toBe(200);
  });
});

describe("setting a test up", () => {
  it("shows Not set up, Waiting, then the approved set, with the parameters, ranges and rules", async () => {
    const service = await newService();
    const listed = async (state) => (await lw.tech.browser.post(`${M}/tests/search`, { q: service.code, ...(state ? { state } : {}) })).body.tests;
    expect(await listed()).toMatchObject([{ serviceId: service.id, code: service.code, state: "NOT_SET_UP", container: null, version: null, status: null, parameterCount: null, pending: [] }]);
    expect((await test(service.id)).definition).toBeNull();
    const id = await proposed(create(service.id, { needsPathologist: true }), { note: "New test for the clinic" });
    const waiting = (await listed("WAITING"))[0];
    expect(waiting.state).toBe("WAITING");
    expect(waiting.pending[0]).toMatchObject({ requestId: id, op: "DEFINITION_CREATE", note: "New test for the clinic" });
    expect(await listed("NOT_SET_UP")).toEqual([]);
    expect((await detail(id)).detail).toMatchObject({ op: "DEFINITION_CREATE", before: null, existsNow: false, subject: { code: service.code } });
    // A second create for the same service waits behind the first.
    expect((await propose(create(service.id))).body.code).toBe("definition_exists");
    await approved(id);
    const got = await test(service.id);
    expect(got.test).toMatchObject({ state: "APPROVED", container: "PLAIN", needsPathologist: true, version: 1, status: "APPROVED", parameterCount: 1, pending: [] });
    expect(got.definition).toMatchObject({
      serviceId: service.id,
      container: "PLAIN",
      needsPathologist: true,
      parameters: [{ code: "VALX", name: "Value x", unit: "mg/dL", kind: "NUMERIC", decimals: 1, position: 1 }],
      currentSet: {
        version: 1,
        status: "APPROVED",
        ranges: [{ parameterCode: "VALX", sex: "ANY", ageMinDays: 6575, ageMaxDays: null, low: "1", high: "5" }],
        rules: [{ parameterCode: "VALX", criticalLow: "0.5", criticalHigh: "9", deltaKind: null, deltaThreshold: null, deltaWindowDays: null }],
      },
      versions: [{ version: 1, status: "APPROVED" }],
    });
    const [set] = await rows("SELECT s.approval_request_id::text AS request FROM lab_range_set s JOIN lab_test_definition d ON d.id = s.definition_id WHERE d.service_id = $1", [service.id]);
    expect(set.request).toBe(id);
    expect((await propose(create(service.id))).body.code).toBe("definition_exists");
    expect((await lw.tech.browser.get(`${M}/tests/${randomUUID()}`)).status).toBe(404);
  });

  it("refuses a service that is not an active Laboratory investigation, and ranges that break the rules", async () => {
    const other = await createService(ctx.prisma, { category: "INVESTIGATION", departmentId: o.department.id, name: `Not lab ${hex()}` });
    const refused = await propose(create(other.id));
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0]).toMatchObject({ path: "change.serviceId", code: "not_a_lab_service" });
    expect((await lw.tech.browser.get(`${M}/tests/${other.id}`)).status).toBe(404);
    const service = await newService();
    const bad = async (over) => (await lw.tech.browser.post(`${M}/changes/check`, { note: null, change: create(service.id, over) })).status;
    expect(await bad({ ranges: [{ parameterCode: "VALX", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "5", high: "1" }] })).toBe(422);
    expect(await bad({ ranges: [{ parameterCode: "NOPE", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "1", high: "5" }] })).toBe(422);
    expect(await bad({ rules: [{ parameterCode: "VALX", criticalLow: "2", criticalHigh: "9" }] })).toBe(422); // critical low above the band's low
    expect(await bad({ parameters: [{ code: "VALX", name: "Value x", unit: null, kind: "TEXT", decimals: 0 }] })).toBe(422); // text with ranges
    expect(await bad({ container: "BOX" })).toBe(422);
    expect(await bad({ parameters: [] })).toBe(422);
    expect(await bad({})).toBe(200);
  });

  it("refuses at approval a service that got a definition meanwhile (definition_exists) and leaves the request waiting", async () => {
    const service = await newService();
    const id = await proposed(create(service.id));
    await asSystem(ctx.prisma, (tx) => defineLabTest(tx, { serviceId: service.id, effectiveFrom: today(), container: "PLAIN", needsPathologist: false, parameters: [{ code: "OTH", name: "Other", decimals: 0, ranges: [] }] }));
    expect((await detail(id)).detail.existsNow).toBe(true);
    const res = await approve(id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("definition_exists");
    expect((await rows("SELECT status::text AS s FROM approval_request WHERE id = $1", [id]))[0].s).toBe("PENDING");
    await lw.tech.browser.post(`${APPROVALS}/${id}/withdraw`, {});
  });

  it("changes only whether a pathologist releases, by approval", async () => {
    const { definitionId } = await setUp();
    const flip = { op: "DEFINITION_UPDATE", definitionId, needsPathologist: true };
    const id = await proposed(flip);
    expect((await detail(id)).detail.before).toEqual({ needsPathologist: false });
    await approved(id);
    expect((await rows("SELECT needs_pathologist FROM lab_test_definition WHERE id = $1", [definitionId]))[0].needs_pathologist).toBe(true);
    expect((await propose(flip)).status).toBe(422); // nothing different
    expect((await propose({ ...flip, container: "EDTA" })).status).toBe(422);
  });
});

describe("ranges", () => {
  it("approves the current ranges as they are: version 2, APPROVED, naming the request; and a new result stores it and prints no provisional line", async () => {
    const service = lw.services.tsh;
    const d = (await test(service.id)).definition;
    expect(d.currentSet.status).toBe("PROVISIONAL");
    const before = await orderLab(ctx, o, lw, ["tsh"]);
    await toReceived(lw, before.visit, [box("tsh", before.items.tsh)]);
    expect((await save(lw.tech.browser, before.items.tsh, [{ parameter: "TSH", value: "2.10" }])).status).toBe(200);
    const id = await proposed(rangeSet(d), { note: "Approve as they are" });
    expect((await detail(id)).detail).toMatchObject({ op: "RANGE_SET", stale: false, before: { version: 1, status: "PROVISIONAL", parameters: [{ code: "TSH" }] } });
    await approved(id);
    const after = (await test(service.id)).definition;
    expect(after.currentSet).toMatchObject({ version: 2, status: "APPROVED", ranges: d.currentSet.ranges, rules: d.currentSet.rules });
    expect(after.versions.map((v) => [v.version, v.status])).toEqual([[2, "APPROVED"], [1, "PROVISIONAL"]]);
    const next = await orderLab(ctx, o, lw, ["tsh"]);
    await toReceived(lw, next.visit, [box("tsh", next.items.tsh)]);
    expect((await save(lw.tech.browser, next.items.tsh, [{ parameter: "TSH", value: "2.10" }])).status).toBe(200);
    const [stored] = await rows("SELECT s.version, s.status::text AS status FROM lab_result r JOIN lab_range_set s ON s.id = r.range_set_id WHERE r.order_item_id = $1", [next.items.tsh.id]);
    expect(stored).toEqual({ version: 2, status: "APPROVED" });
    expect((await lw.tech.browser.get(`${L}/tests/${next.items.tsh.id}`)).body.test.provisional).toBe(false);
    // The earlier result keeps the set it was checked against.
    const [kept] = await rows("SELECT s.version FROM lab_result r JOIN lab_range_set s ON s.id = r.range_set_id WHERE r.order_item_id = $1", [before.items.tsh.id]);
    expect(kept.version).toBe(1);
    expect((await lw.tech.browser.get(`${L}/tests/${before.items.tsh.id}`)).body.test.provisional).toBe(true);
  });

  it("writes new ranges, critical limits and a delta rule, and refuses a base version that is no longer current", async () => {
    const { service } = await setUp();
    const d = (await test(service.id)).definition;
    const changed = rangeSet(d, {
      ranges: [{ parameterCode: "VALX", sex: "MALE", ageMinDays: 6575, ageMaxDays: null, low: "1.5", high: "4.5" }, { parameterCode: "VALX", sex: "FEMALE", ageMinDays: 6575, ageMaxDays: null, low: "1.0", high: "4.0" }],
      rules: [{ parameterCode: "VALX", criticalLow: "0.5", criticalHigh: "8", deltaKind: "PERCENT", deltaThreshold: "25", deltaWindowDays: 30 }],
    });
    const first = await proposed(changed);
    const second = await proposed(rangeSet(d), { note: "Second" });
    await approved(first);
    const v2 = (await test(service.id)).definition;
    expect(v2.currentSet.version).toBe(2);
    expect(v2.currentSet.ranges.map((r) => [r.sex, r.low, r.high])).toEqual([["FEMALE", "1", "4"], ["MALE", "1.5", "4.5"]]); // by age then sex
    expect(v2.currentSet.rules[0]).toMatchObject({ criticalHigh: "8", deltaKind: "PERCENT", deltaThreshold: "25", deltaWindowDays: 30 });
    // The second was written against version 1: stale, flagged, and refused at approval with the request left waiting.
    expect((await detail(second)).detail.stale).toBe(true);
    const inbox = (await lw.pathologist.browser.get(`${APPROVALS}/inbox`)).body.data.find((r) => r.id === second);
    expect(inbox.blockedBy).toBe("master_changed");
    const res = await approve(second);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("master_changed");
    expect((await test(service.id)).definition.currentSet.version).toBe(2);
    const old = await propose(rangeSet(d));
    expect(old.status).toBe(409);
    expect(old.body.code).toBe("master_changed");
    await lw.tech.browser.post(`${APPROVALS}/${second}/withdraw`, {});
  });

  it("checks the ranges against the test's real parameters: an unknown parameter, or limits on a text parameter", async () => {
    const { service } = await setUp({
      parameters: [{ code: "VALX", name: "Value x", unit: "mg/dL", kind: "NUMERIC", decimals: 1 }, { code: "NOTE", name: "Note", unit: null, kind: "TEXT", decimals: 0 }],
    });
    const d = (await test(service.id)).definition;
    const check = async (over) => (await lw.tech.browser.post(`${M}/changes/check`, { note: null, change: rangeSet(d, over) })).body;
    expect(await check({})).toEqual({ ok: true });
    const unknown = await check({ ranges: [{ parameterCode: "ZZZ", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "1", high: "2" }] });
    expect(unknown.code).toBe("rule_violated");
    expect(unknown.errors[0]).toMatchObject({ code: "unknown_parameter" });
    const text = await check({ ranges: [{ parameterCode: "NOTE", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "1", high: "2" }] });
    expect(text.errors[0]).toMatchObject({ code: "text_parameter_has_limits" });
    expect((await lw.tech.browser.post(`${M}/changes/check`, { note: null, change: rangeSet({ ...d, id: randomUUID() }) })).status).toBe(404);
  });

  it("replays one Idempotency-Key as one request and withdraws like any other request", async () => {
    const service = await newService();
    const headers = key();
    const a = await propose(create(service.id), { headers });
    const b = await propose(create(service.id), { headers });
    expect(b.body.requestId).toBe(a.body.requestId);
    expect((await lw.pathologist.browser.post(`${APPROVALS}/${a.body.requestId}/withdraw`, {})).status).toBe(403);
    expect((await lw.tech.browser.post(`${APPROVALS}/${a.body.requestId}/withdraw`, {})).status).toBe(200);
    expect((await lw.tech.browser.post(`${M}/changes`, { note: null, change: create(service.id) })).status).toBe(400);
    expect((await ownerExec("SELECT count(*)::int AS n FROM master_change WHERE kind = 'lab.test_setup_change'")).rows[0].n).toBeGreaterThan(0);
  });
});
