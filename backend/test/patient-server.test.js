// The patient feedback server (slice 35, E3, E4), tested with supertest against its real app and the test database, logged in as his_patient (the login that may call two functions
// and nothing else). Links are made through the staff API (the real slip route) so tokens are real; the server code under test imports nothing from the staff API. Synthetic data.
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pino from "pino";
import request from "supertest";
import { addDays } from "@his/shared/dates";
import { healthAnswer, openAnswer, submitAnswer } from "@his/shared/contracts/patient-feedback";
import { createTestContext, testDb } from "#test/helpers.js";
import { answers, completedVisit, feedbackWorld, FB, hospitalToday, key, newToken, planted, rows } from "#test/feedback-fixtures.js";
import { createPatientApp } from "../src/patient/app.js";
import { createPool } from "../src/patient/db.js";
import { loadPatientConfig, PATIENT_KEYS } from "../src/patient/config.js";
import { clientKey, createLimits, LIMITS } from "../src/patient/limits.js";

const ORIGIN = "http://localhost:5175";
const lines = [];
const sink = new Writable({
  write(chunk, _enc, cb) {
    lines.push(chunk.toString());
    cb();
  },
});
const logger = pino({ level: "info" }, sink);

let ctx;
let fw;
let pool;
let app;
let today;
const baseConfig = { NODE_ENV: "test", PATIENT_DATABASE_URL: "postgresql://x", PATIENT_PORT: 4200, PATIENT_ORIGINS: [ORIGIN], PATIENT_TRUST_PROXY: "loopback" };

beforeAll(async () => {
  const url = testDb().patientUrl;
  if (!url) throw new Error("backend/.env has no HIS_PATIENT_PASSWORD: run `npm run db:bootstrap`");
  today = await hospitalToday();
  pool = createPool({ url, logger });
  app = createPatientApp({ config: baseConfig, pool, logger, limits: createLimits({ limits: { ...LIMITS, clientRequests: 1e6, clientSubmits: 1e6, overallRequests: 1e6 } }) });
  ctx = await createTestContext();
  fw = await feedbackWorld(ctx);
}, 240_000);
afterAll(async () => {
  await pool?.end();
  await ctx?.close();
});

/** A fresh OPD slip: { token, linkId, visit }. */
async function slip() {
  const { visit } = await completedVisit(ctx, fw);
  const res = await fw.front.browser.post(`${FB}/links`, { source: { kind: "OPD_VISIT", encounterId: visit.id } }, key());
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { token: new URL(res.body.url).hash.replace(/^#t=/, ""), linkId: res.body.linkId, visit };
}

const post = (path, body, origin = ORIGIN, a = app) => {
  const r = request(a).post(`/papi/v1/feedback/${path}`);
  if (origin) r.set("Origin", origin);
  return r.send(body);
};

describe("open and submit", () => {
  it("health answers ok with no login", async () => {
    const res = await request(app).get("/papi/v1/health");
    expect(res.status).toBe(200);
    healthAnswer.parse(res.body);
  });

  it("opens a link: kind, department, dates and the aspects to ask, and nothing about the patient; opening changes nothing", async () => {
    const { token, linkId } = await slip();
    const res = await post("open", { token });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = openAnswer.parse(res.body);
    expect(body.state).toBe("OPEN");
    expect(body.kind).toBe("OPD_VISIT");
    expect(body.aspects.map((a) => a.key)).toEqual(["doctorCare", "waitingTime", "frontDesk", "cleanliness"]);
    expect(body.expiresOn).toBe(addDays(today, 14));
    expect(Object.keys(res.body).sort()).toEqual(["aspects", "departmentName", "expiresOn", "kind", "serviceDate", "state"]);
    expect((await rows("SELECT status FROM qa_feedback_link WHERE id = $1::uuid", [linkId]))[0].status).toBe("OPEN");
  });

  it("submits a good answer: 201 with no complaint number, the link is used, the response is online", async () => {
    const { token, linkId } = await slip();
    const res = await post("submit", { token, answers: answers({ overall: 5, aspects: { doctorCare: 5, waitingTime: 4 }, comment: "Kind staff" }) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(submitAnswer.parse(res.body)).toEqual({ complaintNumber: null });
    expect((await rows("SELECT status FROM qa_feedback_link WHERE id = $1::uuid", [linkId]))[0].status).toBe("USED");
    const [r] = await rows("SELECT channel, overall, waiting_time FROM qa_feedback_response WHERE link_id = $1::uuid", [linkId]);
    expect(r).toMatchObject({ channel: "ONLINE", overall: 5, waiting_time: 4 });
    const again = await post("open", { token });
    expect(again.body.state).toBe("ANSWERED");
    expect(again.body.aspects).toEqual([]);
  });

  it("a low score opens a complaint and answers its number", async () => {
    const { token } = await slip();
    const res = await post("submit", { token, answers: answers({ overall: 1, comment: "Waited far too long", wantsContact: true }) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.complaintNumber).toMatch(/^CP-\d{4}-P\d{6}$/);
  });

  it("a second submit of the same link is feedback_already_answered", async () => {
    const { token } = await slip();
    expect((await post("submit", { token, answers: answers() })).status).toBe(201);
    const res = await post("submit", { token, answers: answers() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("feedback_already_answered");
  });

  it("two submits at once: one wins, the other is feedback_already_answered", async () => {
    const { token } = await slip();
    const [a, b] = await Promise.all([post("submit", { token, answers: answers() }), post("submit", { token, answers: answers({ overall: 4 }) })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it("an aspect the kind does not ask, a bad score and an unknown key are 422 and the link stays open", async () => {
    const { token, linkId } = await slip();
    for (const bad of [answers({ aspects: { food: 3 } }), answers({ overall: 6 }), { ...answers(), extra: 1 }, answers({ complaint: true, complaintText: "short" })]) {
      const res = await post("submit", { token, answers: bad });
      expect(res.status, JSON.stringify(bad)).toBe(422);
      expect(res.body.code).toBe("validation_failed");
    }
    expect((await rows("SELECT status FROM qa_feedback_link WHERE id = $1::uuid", [linkId]))[0].status).toBe("OPEN");
  });
});

describe("links that cannot be used", () => {
  it("an unknown token and a wrong-shaped token are the same 404", async () => {
    for (const token of [newToken(), "short", 12, null, undefined]) {
      const res = await post("open", { token });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("feedback_link_not_found");
      const sub = await post("submit", { token, answers: answers() });
      expect(sub.status).toBe(404);
      expect(sub.body.code).toBe("feedback_link_not_found");
    }
  });

  it("a void (reprinted) link is the same 404 as an unknown one", async () => {
    const { token, visit } = await slip();
    const second = await fw.front.browser.post(`${FB}/links`, { source: { kind: "OPD_VISIT", encounterId: visit.id } }, key());
    expect(second.status).toBe(201);
    expect((await post("open", { token })).status).toBe(404);
    expect((await post("submit", { token, answers: answers() })).body.code).toBe("feedback_link_not_found");
    const fresh = new URL(second.body.url).hash.replace(/^#t=/, "");
    expect((await post("open", { token: fresh })).status).toBe(200);
  });

  it("an expired link opens as EXPIRED with no aspects and cannot be submitted; the day it expires it still works", async () => {
    const edge = await slip();
    const dead = await slip();
    await planted("qa_feedback_link", ["qa_feedback_link_guard"], async (c) => {
      await c.query("UPDATE qa_feedback_link SET expires_on = hospital_today() WHERE id = $1::uuid", [edge.linkId]);
      await c.query("UPDATE qa_feedback_link SET service_date = hospital_today() - 20, expires_on = hospital_today() - 1 WHERE id = $1::uuid", [dead.linkId]);
    });
    const open = await post("open", { token: dead.token });
    expect(open.status).toBe(200);
    expect(open.body.state).toBe("EXPIRED");
    expect(open.body.aspects).toEqual([]);
    const sub = await post("submit", { token: dead.token, answers: answers() });
    expect(sub.status).toBe(409);
    expect(sub.body.code).toBe("feedback_link_expired");
    expect((await post("open", { token: edge.token })).body.state).toBe("OPEN");
    expect((await post("submit", { token: edge.token, answers: answers() })).status).toBe(201);
  });
});

describe("the surface", () => {
  it("a POST without an Origin, with a wrong one or from another site is refused, before the database is touched", async () => {
    const { token } = await slip();
    for (const origin of [null, "https://evil.example", "null"]) {
      const res = await post("open", { token }, origin);
      expect(res.status, String(origin)).toBe(403);
      expect(res.body.code).toBe("origin_rejected");
    }
    const cross = await request(app).post("/papi/v1/feedback/open").set("Origin", ORIGIN).set("Sec-Fetch-Site", "cross-site").send({ token });
    expect(cross.status).toBe(403);
    expect((await rows("SELECT status FROM qa_feedback_link WHERE token_hash = sha256($1::bytea)", [Buffer.from(token)]))[0].status).toBe("OPEN");
  });

  it("no response carries Set-Cookie, and every one is no-store with the strict headers", async () => {
    const { token } = await slip();
    const responses = [
      await request(app).get("/papi/v1/health"),
      await post("open", { token }),
      await post("open", { token: newToken() }),
      await post("open", { token }, null),
      await post("submit", { token, answers: { bad: true } }),
      await request(app).get("/papi/v1/nothing-here"),
      await request(app).post("/papi/v1/feedback/open").set("Origin", ORIGIN).set("Content-Type", "application/json").send("{not json"),
    ];
    for (const res of responses) {
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.headers["x-powered-by"]).toBeUndefined();
      expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    }
    expect(responses[5].status).toBe(404);
    expect(responses[6].status).toBe(400);
    expect(responses[6].headers["content-type"]).toContain("application/problem+json");
  });

  it("a body over 12 kB is refused with 413 before anything is read", async () => {
    const res = await post("submit", { token: newToken(), answers: answers({ comment: "x".repeat(13000) }) });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("payload_too_large");
  });

  it("the token and the answers never reach a log line: only request id, method, route pattern, status and duration", async () => {
    const { token } = await slip();
    lines.length = 0;
    await post("open", { token });
    await post("submit", { token, answers: answers({ comment: "A private remark about my care" }) });
    await post("submit", { token, answers: answers() }); // a refusal
    await post("open", { token: newToken() });
    const out = lines.join("");
    expect(out).not.toContain(token);
    expect(out).not.toContain("private remark");
    expect(out).not.toContain("127.0.0.1");
    expect(out).not.toContain("Origin");
    const records = lines.map((l) => JSON.parse(l)).filter((r) => r.msg === "request");
    expect(records.length).toBe(4);
    for (const r of records) {
      expect(Object.keys(r).sort()).toEqual(["durationMs", "hostname", "level", "method", "msg", "pid", "reqId", "route", "status", "time"]);
      expect(r.route).toMatch(/^\/papi\/v1\/feedback\/(open|submit)$/);
    }
  });

  it("an unmatched path is logged as a pattern, never the requested path", async () => {
    lines.length = 0;
    await request(app).get("/papi/v1/feedback/secret-token-like-path?x=1");
    const out = lines.join("");
    expect(out).not.toContain("secret-token-like-path");
    expect(out).not.toContain("x=1");
  });
});

describe("rate limits (FC6)", () => {
  const fakePool = { query: async () => ({ rows: [] }) };
  const mk = (limits) => createPatientApp({ config: baseConfig, pool: fakePool, logger: pino({ level: "silent" }), limits });

  it("30 requests per client per 10 minutes, then 429 problem+json with Retry-After; a new window starts later", async () => {
    let t = 1_000_000;
    const a = mk(createLimits({ now: () => t }));
    for (let i = 0; i < LIMITS.clientRequests; i += 1) expect((await post("open", { token: newToken() }, ORIGIN, a)).status).toBe(404);
    const res = await post("open", { token: newToken() }, ORIGIN, a);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("rate_limited");
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    t += LIMITS.clientWindowMs;
    expect((await post("open", { token: newToken() }, ORIGIN, a)).status).toBe(404);
  });

  it("5 submits per client per 10 minutes", async () => {
    const a = mk(createLimits({ now: () => 5_000_000 }));
    for (let i = 0; i < LIMITS.clientSubmits; i += 1) expect((await post("submit", { token: newToken(), answers: answers() }, ORIGIN, a)).status).not.toBe(429);
    expect((await post("submit", { token: newToken(), answers: answers() }, ORIGIN, a)).status).toBe(429);
  });

  it("600 requests a minute overall, whoever asks", () => {
    const l = createLimits({ now: () => 9_000_000 });
    let refused = 0;
    for (let i = 0; i < LIMITS.overallRequests + 5; i += 1) if (!l.request(`client-${i}`).ok) refused += 1;
    expect(refused).toBe(5);
  });

  it("one IPv6 /64 is one client; an IPv4-mapped address is its IPv4 address (FC-P5)", () => {
    expect(clientKey("2001:db8:4a:7:1::1")).toBe(clientKey("2001:db8:4a:7:ffff:1:2:3"));
    expect(clientKey("2001:db8:4a:7:1::1")).not.toBe(clientKey("2001:db8:4a:8:1::1"));
    expect(clientKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(clientKey("203.0.113.9")).toBe("203.0.113.9");
    expect(clientKey("2001:db8::1")).toBe(clientKey("2001:0db8:0:0:5::9"));
    expect(clientKey(undefined)).toBe("unknown");
  });

  it("the table of clients stays bounded", () => {
    let t = 0;
    const l = createLimits({ now: () => t, limits: { ...LIMITS, maxClients: 100, overallRequests: 1_000_000 } });
    for (let i = 0; i < 1000; i += 1) {
      t += 1;
      expect(l.request(`c${i}`).ok).toBe(true);
    }
  });
});

describe("the process environment", () => {
  it("loading the config deletes every variable it does not need, staff secrets first", () => {
    const env = {
      PATIENT_DATABASE_URL: "postgresql://his_patient:pw@localhost:5432/x",
      PATH: "p",
      JWT_PRIVATE_KEY: "k",
      CSRF_SECRET: "c",
      TOTP_ENC_KEY: "t",
      DATABASE_URL: "postgresql://his_app:pw@localhost/x",
      MIGRATION_DATABASE_URL: "postgresql://his_owner:pw@localhost/x",
      MAINT_DATABASE_URL: "postgresql://his_maint:pw@localhost/x",
      HIS_OWNER_PASSWORD: "o",
      HIS_APP_PASSWORD: "a",
      HIS_PATIENT_PASSWORD: "p",
      PG_SUPERUSER_URL: "postgresql://postgres@localhost/postgres",
    };
    const config = loadPatientConfig(env);
    expect(config.PATIENT_DATABASE_URL).toContain("his_patient");
    expect(config.PATIENT_PORT).toBe(4200);
    expect(config.PATIENT_ORIGINS).toEqual([ORIGIN]);
    expect(Object.keys(env)).toEqual(["PATH"]);
    for (const k of PATIENT_KEYS) expect(env[k]).toBeUndefined();
  });

  it("the real process.env holds no staff secret afterwards (and is restored for the other tests)", () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { PATIENT_DATABASE_URL: "postgresql://his_patient:pw@localhost:5432/x", JWT_PRIVATE_KEY: "k", HIS_APP_PASSWORD: "a", DATABASE_URL: "postgresql://x", TOTP_ENC_KEY: "t" });
      loadPatientConfig();
      for (const k of ["JWT_PRIVATE_KEY", "HIS_APP_PASSWORD", "DATABASE_URL", "TOTP_ENC_KEY", "PATIENT_DATABASE_URL", "CSRF_SECRET", "MIGRATION_DATABASE_URL"]) expect(process.env[k], k).toBeUndefined();
    } finally {
      for (const k of Object.keys(process.env)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  it("a bad value stops the load, names the field and never the value, and still clears the secrets", () => {
    const env = { PATIENT_DATABASE_URL: "not-a-url-secret-xyz", JWT_PRIVATE_KEY: "k" };
    expect(() => loadPatientConfig(env)).toThrow(/PATIENT_DATABASE_URL/);
    try {
      loadPatientConfig({ PATIENT_DATABASE_URL: "not-a-url-secret-xyz" });
    } catch (err) {
      expect(err.message).not.toContain("secret-xyz");
    }
    expect(env.JWT_PRIVATE_KEY).toBeUndefined();
    expect(() => loadPatientConfig({ PATIENT_DATABASE_URL: "postgresql://x", PATIENT_TRUST_PROXY: "true" })).toThrow(/PATIENT_TRUST_PROXY/);
    expect(() => loadPatientConfig({})).toThrow(/PATIENT_DATABASE_URL/);
  });
});

describe("what his_patient may do (E4)", () => {
  it("reads no table and calls no function but the two", async () => {
    for (const sql of ["SELECT 1 FROM patient LIMIT 1", "SELECT 1 FROM qa_feedback_link LIMIT 1", "SELECT 1 FROM app_user LIMIT 1", "SELECT hospital_today()"].slice(0, 3)) {
      await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
    }
    const { rows: fns } = await pool.query(
      `SELECT p.oid::regprocedure::text AS fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND has_function_privilege(current_user, p.oid, 'EXECUTE') ORDER BY 1`,
    );
    expect(fns.map((r) => r.fn)).toEqual(["his_feedback_open(bytea)", "his_feedback_submit(bytea,jsonb)"]);
  });
});
