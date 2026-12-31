// No patient data in the logs (§9). The app runs with the production logger
// settings (src/logger.js: redaction, at the most verbose level), its lines
// captured, while a clerk does the work of a counter: register, search by
// name, mobile, UHID and old number (one with values in a query string), a
// duplicate 409, 422s, open the record, correct it, and an edit that times out
// on a held row (a warn line carrying a database error). The captured text
// must hold none of the typed or stored values, and no query string.
//
// The same holds for billing and approvals (spec section 8): their lines carry
// ids, codes and counts only, never a service name, a note, an amount, a
// summary, a payload or its hash, a request body, or a database error's
// detail. And for the OPD visit and its payment (slice 3): ids, statuses and
// the payment mode, never a name, a UHID, an amount, a reference or a reason.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { createLogger } from "../src/logger.js";
import { cryptoRandom, randomDate, randomToken, syntheticMobile, syntheticPatient } from "#modules/patients/seed/synthetic.js";
import { billingActors, createClock, createService, createTestContext, loginAs, ownerClient } from "./helpers.js";
import { base32Decode, totpCodeForStep, totpStep } from "#platform/auth/totp.js";
import { Browser, createStaffUser } from "./helpers.js";
import { createPatient, openSession, opdWorld, pay, postVisit, recordOutcome, visitBody } from "./opd-fixtures.js";

const URL = "/api/v1/patients";

/** A destination that keeps every line the logger writes, parsed. */
function capture() {
  const lines = [];
  return { lines, destination: { write: (line) => lines.push(JSON.parse(line)) } };
}

async function eventually(fn, { timeoutMs = 3000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (fn()) return;
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("logs", () => {
  let ctx;
  let owner;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("hold no typed name, mobile, UHID, date of birth, old number or address, and no query string", async () => {
    const [t1, t2] = [randomToken(), randomToken()];
    const mobile = syntheticMobile();
    const typedMobile = `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}`;
    const birthDate = randomDate(cryptoRandom, "1950-01-01", "1999-12-31");
    const mrn = `OLD/${randomToken().toUpperCase()}`;
    const address = `House ${randomToken()}`;
    const relativeName = `${randomToken()} Prasad`;
    const relativePhone = syntheticMobile();
    const email = `${randomToken().toLowerCase()}@example.com`;
    const patient = syntheticPatient({
      fullName: `Laxmi ${t1} ${t2}`,
      sex: "FEMALE",
      birth: { kind: "DATE", date: birthDate },
      mobile: typedMobile,
      legacyMrn: mrn.toLowerCase(),
      addressLine: address,
      relative: { relation: "HUSBAND", name: relativeName },
      relativePhone,
      email,
    });
    const { browser } = await loginAs(ctx, { roles: ["front_office"] });
    const key = () => ({ "Idempotency-Key": randomUUID() });

    // Register, then find the patient every way a counter would.
    const reg = await browser.post(URL, { patient }, key());
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    const { id, uhid } = reg.body.patient;
    const birth = { kind: "DATE", date: birthDate };
    const statuses = [];
    const run = async (p) => statuses.push((await p).status);
    await run(browser.post(`${URL}/search?name=${t1}&mobile=${mobile}&uhid=${uhid}`, { by: "name", name: `Lakshmi ${t1} ${t2}`, birth }));
    await run(browser.post(`${URL}/search`, { by: "mobile", mobile: typedMobile }));
    await run(browser.post(`${URL}/search`, { by: "uhid", uhid: formatUhid(uhid) }));
    await run(browser.post(`${URL}/search`, { by: "legacyMrn", legacyMrn: mrn }));
    // A duplicate: 409 with candidates in the body, not in the logs.
    await run(browser.post(URL, { patient: { ...patient, fullName: `Lakshmi ${t1} ${t2}`, legacyMrn: null } }, key()));
    // 422s: a future date of birth, a wrong UHID check digit.
    const badUhid = uhid.slice(0, 10) + String((Number(uhid[10]) + 1) % 10);
    await run(browser.post(URL, { patient: { ...patient, birth: { kind: "DATE", date: "2999-01-01" } } }, key()));
    await run(browser.post(`${URL}/search`, { by: "uhid", uhid: badUhid }));
    // Open and correct the record.
    await run(browser.get(`${URL}/${id}`));
    const newName = `${randomToken()} ${randomToken()}`;
    await run(browser.patch(`${URL}/${id}`, { version: 0, reason: "SPELLING_CORRECTION", changes: { fullName: newName } }));
    // An edit that waits on a row another transaction holds: 503, logged at warn with the database error.
    const heldName = `${randomToken()} ${randomToken()}`;
    const holder = await ownerClient();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM patient WHERE id = $1 FOR UPDATE", [id]);
      await run(browser.patch(`${URL}/${id}`, { version: 1, reason: "SPELLING_CORRECTION", changes: { fullName: heldName } }));
      await holder.query("ROLLBACK");
    } finally {
      await holder.end();
    }
    expect(statuses).toEqual([200, 200, 200, 200, 409, 422, 422, 200, 200, 503]);

    // Every request has its outcome line, and the 503 its warn line with the error.
    await eventually(() => lines.filter((l) => l.req && l.res).length >= 11);
    const outcomes = lines.filter((l) => l.req && l.res);
    expect(outcomes.map((l) => l.res.statusCode)).toEqual(expect.arrayContaining([201, 200, 409, 422, 503]));
    const timedOut = lines.find((l) => l.code === "try_again" && l.err);
    expect(timedOut, "the 503 is logged with its error").toBeDefined();
    expect(timedOut.err.sqlState).toBe("55P03");

    // No query string anywhere: urls are paths.
    const urls = lines.filter((l) => l.req?.url).map((l) => l.req.url);
    expect(urls).toContain(`${URL}/search`);
    expect(urls.every((u) => !u.includes("?") && !u.includes("="))).toBe(true);

    // None of the values, as typed, as stored, or as the database folds names.
    const folded = (
      await owner.query("SELECT his_name_key($1) AS a, his_name_key($2) AS b, his_name_key($3) AS c, his_name_key($4) AS d", [
        patient.fullName,
        newName,
        heldName,
        relativeName,
      ])
    ).rows[0];
    const words = [patient.fullName, newName, heldName, relativeName, folded.a, folded.b, folded.c, folded.d]
      .flatMap((s) => s.split(" "))
      .filter((w) => w.length >= 5 && !["laksmi", "prasad", "lakshmi"].includes(w.toLowerCase()));
    const values = [
      ...words.map((w, i) => [`name word ${i}`, w]),
      ["mobile", mobile],
      ["typed mobile", typedMobile],
      ["uhid", uhid],
      ["formatted uhid", formatUhid(uhid)],
      ["mistyped uhid", badUhid],
      ["date of birth", birthDate],
      ["old number", mrn],
      ["address", address],
      ["relative phone", relativePhone],
      ["email", email],
    ];
    const raw = JSON.stringify(lines).toLowerCase();
    // Names the kinds found, never the values, so a failure does not print them either.
    expect(values.filter(([, v]) => raw.includes(v.toLowerCase())).map(([kind]) => kind)).toEqual([]);
  });
});

// ---- Billing and approvals.

const BILLING = "/api/v1/billing";
const APPROVALS = "/api/v1/approvals";
const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS = new Set(["billing.tariff_change", "billing.catalogue_change"]);
const ACTIONS = new Set(["approve", "reject", "withdraw"]);
// The lines billing and approvals write themselves (pino-http's request lines aside).
const APP_MESSAGES = new Set(["tariff change proposed", "catalogue change proposed", "approval decided"]);
// What pino and pino-http put on every line.
const BASE_KEYS = new Set(["level", "time", "pid", "hostname", "msg", "req", "res", "responseTime", "err", "code"]);

/** A value an id-and-count line may carry: a UUID, a count, a flag, a kind or an action. */
function isIdOrCount(key, value) {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0;
  if (key === "kind") return KINDS.has(value);
  if (key === "action") return ACTIONS.has(value);
  return typeof value === "string" && UUID.test(value);
}

describe("billing and approvals logs", () => {
  let ctx;
  let owner;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ clock: createClock(Date.now()), logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("carry ids, codes and counts only: no amount, note, service name, summary, payload hash, body or database detail", async () => {
    const token = () => randomToken().toLowerCase();
    // Distinctive values, each of which must never reach a log line.
    const amounts = [9_876_543, 4_567_891]; // Rs 98,765.43 and Rs 45,678.91
    const notes = {
      check: `Checknote ${token()} words`,
      refused: `Refusednote ${token()} words`,
      tariff: `Tariffnote ${token()} words`,
      catalogue: `Cataloguenote ${token()} words`,
      approve: `Approvenote ${token()} words`,
      reject: `Rejectnote ${token()} words`,
      withdraw: `Withdrawnote ${token()} words`,
      busy: `Busynote ${token()} words`,
      midnight: `Midnightnote ${token()} words`,
    };
    const serviceName = `Zqxservice ${token()} panel test`;
    const serviceCode = `LG-${randomUUID().slice(0, 8).toUpperCase()}`;
    const today = hospitalDate(ctx.clock.now());
    const tomorrow = addDays(today, 1);
    // Each tariff request prices its own pair of services, so no later one meets an earlier one's prices.
    const services = await Promise.all(Array.from({ length: 6 }, () => createService(ctx.prisma)));
    const pair = (i) => services.slice(2 * i, 2 * i + 2);
    const { executive, head } = await billingActors(ctx);
    const key = () => ({ "Idempotency-Key": randomUUID() });
    const statuses = [];
    const run = async (label, p) => {
      const res = await p;
      statuses.push([label, res.status]);
      return res;
    };
    const tariffBody = (note, effectiveFrom, [a, b] = pair(0)) => ({
      effectiveFrom,
      reason: "OTHER",
      note,
      lines: [
        { priceListCode: "CASH", serviceCode: a.code, action: "SET", amountPaise: amounts[0] },
        { priceListCode: "CASH", serviceCode: b.code, action: "SET", amountPaise: amounts[1] },
      ],
    });
    const catalogueLine = { op: "SERVICE_CREATE", code: serviceCode, name: serviceName, category: "INVESTIGATION", departmentCode: null, doctorPricing: false };

    // The catalogue search carries the name in its query string; the logs keep only the path.
    await run("search", executive.browser.get(`${BILLING}/services?q=${encodeURIComponent(serviceName.split(" ")[0])}`));
    // Check, a refused submit (422), a submit (201) and its replay.
    await run("tariff check", executive.browser.post(`${BILLING}/tariff-changes/check`, tariffBody(notes.check, tomorrow)));
    const refused = tariffBody(notes.refused, tomorrow);
    refused.lines.push({ priceListCode: "CASH", serviceCode: "NO-SUCH-SERVICE", action: "SET", amountPaise: amounts[0] });
    await run("tariff refused", executive.browser.post(`${BILLING}/tariff-changes`, refused, key()));
    const tariffKey = key();
    const proposed = await run("tariff submit", executive.browser.post(`${BILLING}/tariff-changes`, tariffBody(notes.tariff, tomorrow), tariffKey));
    await run("tariff replay", executive.browser.post(`${BILLING}/tariff-changes`, tariffBody(notes.tariff, tomorrow), tariffKey));
    const tariffId = proposed.body.approvalRequest.id;
    const summaries = [proposed.body.approvalRequest.summary];

    await run("catalogue check", executive.browser.post(`${BILLING}/catalogue-changes/check`, { note: notes.check, lines: [catalogueLine] }));
    const catalogue = await run("catalogue submit", executive.browser.post(`${BILLING}/catalogue-changes`, { note: notes.catalogue, lines: [catalogueLine] }, key()));
    const catalogueId = catalogue.body.approvalRequest.id;
    summaries.push(catalogue.body.approvalRequest.summary);

    // The approver reads both requests (payload hashes and details in the bodies only).
    await run("inbox", head.browser.get(`${APPROVALS}/inbox`));
    const tariffDetail = await run("tariff detail", head.browser.get(`${APPROVALS}/${tariffId}`));
    const catalogueDetail = await run("catalogue detail", head.browser.get(`${APPROVALS}/${catalogueId}`));
    const hashes = [tariffDetail.body.request.payloadHash, catalogueDetail.body.request.payloadHash];
    expect(hashes.every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);

    // A wrong hash (409), then the billing.tariff lock held elsewhere: approve and propose wait, then 503 (warn lines with the database error).
    await run("wrong hash", head.browser.post(`${APPROVALS}/${tariffId}/approve`, { expectedPayloadHash: "0".repeat(64), note: notes.approve }));
    const holder = await ownerClient();
    try {
      await holder.query("SELECT pg_advisory_lock(hashtextextended('billing.tariff', 0))");
      await run("busy approve", head.browser.post(`${APPROVALS}/${tariffId}/approve`, { expectedPayloadHash: hashes[0], note: notes.approve }));
      await run("busy propose", executive.browser.post(`${BILLING}/tariff-changes`, tariffBody(notes.busy, tomorrow, pair(1)), key()));
    } finally {
      await holder.end(); // the session lock ends with the connection
    }

    // The decisions, and a repeat (409 approval_already_decided).
    await run("approve", head.browser.post(`${APPROVALS}/${tariffId}/approve`, { expectedPayloadHash: hashes[0], note: notes.approve }));
    await run("reject", head.browser.post(`${APPROVALS}/${catalogueId}/reject`, { note: notes.reject }));
    await run("repeat", head.browser.post(`${APPROVALS}/${catalogueId}/reject`, { note: notes.reject }));
    const later = await run("later submit", executive.browser.post(`${BILLING}/tariff-changes`, tariffBody(notes.tariff, tomorrow, pair(1)), key()));
    summaries.push(later.body.approvalRequest.summary);
    await run("withdraw", executive.browser.post(`${APPROVALS}/${later.body.approvalRequest.id}/withdraw`, { note: notes.withdraw }));

    // A request crossing midnight: the app's clock says yesterday, the database's CHECK says today.
    // 422 rule_violated, logged at warn with the database error, whose detail holds the failing row (the note).
    ctx.clock.advance(-DAY);
    try {
      const late = await loginAs(ctx, { roles: ["billing_executive"] });
      await run("midnight", late.browser.post(`${BILLING}/tariff-changes`, tariffBody(notes.midnight, hospitalDate(ctx.clock.now()), pair(2)), key()));
    } finally {
      ctx.clock.advance(DAY);
    }

    expect(statuses).toEqual([
      ["search", 200],
      ["tariff check", 200],
      ["tariff refused", 422],
      ["tariff submit", 201],
      ["tariff replay", 201],
      ["catalogue check", 200],
      ["catalogue submit", 201],
      ["inbox", 200],
      ["tariff detail", 200],
      ["catalogue detail", 200],
      ["wrong hash", 409],
      ["busy approve", 503],
      ["busy propose", 503],
      ["approve", 200],
      ["reject", 200],
      ["repeat", 409],
      ["later submit", 201],
      ["withdraw", 200],
      ["midnight", 422],
    ]);

    // Every request has its outcome line; the 503s and the 422 rule_violated their warn lines with the error.
    await eventually(() => lines.filter((l) => l.req && l.res).length >= statuses.length);
    const busy = lines.filter((l) => l.code === "try_again" && l.err);
    expect(busy.map((l) => l.err.sqlState)).toEqual(["55P03", "55P03"]);
    const ruleLine = lines.find((l) => l.code === "rule_violated" && l.err);
    expect(ruleLine, "the CHECK refusal is logged with its error").toBeDefined();
    expect(ruleLine.err.sqlState).toBe("23514");

    // The module's own lines: ids, kinds, actions and counts, nothing else.
    const own = lines.filter((l) => APP_MESSAGES.has(l.msg));
    expect(own.map((l) => l.msg).sort()).toEqual(
      ["approval decided", "approval decided", "approval decided", "catalogue change proposed", "tariff change proposed", "tariff change proposed", "tariff change proposed"].sort(),
    );
    const offending = own.flatMap((l) => Object.entries(l).filter(([k, v]) => !BASE_KEYS.has(k) && !isIdOrCount(k, v)).map(([k]) => `${l.msg}: ${k}`));
    expect(offending).toEqual([]);

    // No query string anywhere: urls are paths.
    const urls = lines.filter((l) => l.req?.url).map((l) => l.req.url);
    expect(urls).toContain(`${BILLING}/services`);
    expect(urls.every((u) => !u.includes("?") && !u.includes("="))).toBe(true);

    // None of the values, nor a body's keys, nor the database's own words for an error.
    const values = [
      ...amounts.map((a, i) => [`amount ${i} in paise`, String(a)]),
      ["amount 0 in rupees", "98765.43"],
      ["amount 1 in rupees", "45678.91"],
      ["amount 0 grouped", "98,765.43"],
      ["amount 1 grouped", "45,678.91"],
      ...Object.entries(notes).map(([k, v]) => [`note ${k}`, v.split(" ")[1]]),
      ["service name", serviceName],
      ["service name word", serviceName.split(" ")[1]],
      ["new service code", serviceCode],
      ...summaries.map((s, i) => [`summary ${i}`, s]),
      ...hashes.map((h, i) => [`payload hash ${i}`, h]),
      ["body key effectiveFrom", "effectiveFrom"],
      ["body key expectedPayloadHash", "expectedPayloadHash"],
      ["body key amountPaise", "amountPaise"],
      ["driver detail", "failing row"],
      ["driver message", "violates check constraint"],
      ["driver lock message", "canceling statement"],
      ["sql text", "pg_advisory"],
    ];
    const raw = JSON.stringify(lines).toLowerCase();
    // Names the kinds found, never the values, so a failure does not print them either.
    expect(values.filter(([, v]) => raw.includes(v.toLowerCase())).map(([kind]) => kind)).toEqual([]);
  });
});

// ---- Two-step login (spec section 4, builder B). The secret, the TOTP
// codes, the recovery codes and the challenge token never reach a log line,
// an audit row or a security event's detail, and appear in no response but
// the three the spec names: enrolment start (the secret and its URI),
// enrolment confirm and regeneration (the recovery codes).

describe("two-step login logs", () => {
  let ctx;
  let owner;
  let lines;
  const clock = createClock(Date.now());
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ clock, logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("hold no secret, code, recovery code or challenge token; only the named responses carry them", async () => {
    const STEP = 30_000;
    clock.set(Date.now() - 3 * STEP); // fresh() runs 3 times (+90 s), keeping challenges within the DB 6-minute check
    const user = await createStaffUser(ctx.prisma, { roles: ["front_office"], mfa: false });
    const browser = new Browser(ctx.app);
    const responses = []; // [label, res]
    const run = async (label, p) => {
      const res = await p;
      responses.push([label, res]);
      return res;
    };
    const challengeTokens = [];
    const login = async (label) => {
      const b = new Browser(ctx.app);
      const res = await run(label, b.login(user.username, user.password, { secondStep: false }));
      if (res.body?.status === "second_step") challengeTokens.push(b.cookie("__Secure-his_2fa"));
      return b;
    };
    const plantedCodes = []; // every 6-digit code typed, right or wrong
    let secret;
    const codeNow = () => {
      const c = totpCodeForStep(secret, totpStep(ctx.clock.now()));
      plantedCodes.push(c);
      return c;
    };
    const wrongCode = () => {
      const valid = new Set([-1, 0, 1].map((o) => totpCodeForStep(secret, totpStep(ctx.clock.now()) + o)));
      let c;
      do c = String(Math.floor(100000 + Math.random() * 900000));
      while (valid.has(c) || plantedCodes.includes(c));
      plantedCodes.push(c);
      return c;
    };
    const fresh = () => ctx.clock.advance(STEP);

    expect((await run("login", browser.login(user.username, user.password))).status).toBe(200);
    // Enrolment: a wrong first code, then the right one.
    const start = await run("start", browser.post("/api/v1/auth/mfa/enrol/start", {}));
    expect(start.status).toBe(200);
    secret = base32Decode(start.body.secret);
    expect((await run("confirm wrong", browser.post("/api/v1/auth/mfa/enrol/confirm", { code: wrongCode() }))).status).toBe(401);
    const confirm = await run("confirm", browser.post("/api/v1/auth/mfa/enrol/confirm", { code: codeNow() }));
    expect(confirm.status).toBe(200);
    const recovery = confirm.body.recoveryCodes;
    // A malformed code and recovery code: 422s that must not echo them.
    const typedBadCode = `98${randomUUID().slice(0, 3)}x`;
    const typedBadRecovery = `QZ${randomUUID().replace(/[^a-z]/g, "").slice(0, 6)}1`;
    await run("bad code 422", browser.post("/api/v1/auth/mfa/enrol/confirm", { code: typedBadCode }));
    await run("bad recovery 422", browser.post("/api/v1/auth/reauth", { password: user.password, recoveryCode: typedBadRecovery }));

    // Logins: a wrong code then the right one; a recovery code; a used one; a made-up one.
    fresh();
    let b = await login("login 2");
    await run("verify wrong", b.post("/api/v1/auth/login/verify", { code: wrongCode() }));
    expect((await run("verify", b.post("/api/v1/auth/login/verify", { code: codeNow() }))).status).toBe(200);
    b = await login("login 3");
    expect((await run("verify recovery", b.post("/api/v1/auth/login/verify", { recoveryCode: recovery[0] }))).status).toBe(200);
    b = await login("login 4");
    await run("verify used recovery", b.post("/api/v1/auth/login/verify", { recoveryCode: recovery[0] }));
    const madeUp = "ZZ" + recovery[1].replace("-", "").slice(2).split("").reverse().join("");
    await run("verify made-up recovery", b.post("/api/v1/auth/login/verify", { recoveryCode: madeUp }));
    await run("verify recovery 2", b.post("/api/v1/auth/login/verify", { recoveryCode: recovery[1] }));

    // Re-authentication: a wrong code, the right one, a recovery code; then regeneration.
    fresh();
    await run("reauth wrong", browser.post("/api/v1/auth/reauth", { password: user.password, code: wrongCode() }));
    expect((await run("reauth", browser.post("/api/v1/auth/reauth", { password: user.password, code: codeNow() }))).status).toBe(204);
    expect((await run("reauth recovery", browser.post("/api/v1/auth/reauth", { password: user.password, recoveryCode: recovery[2] }))).status).toBe(204);
    const regenerated = await run("regenerate", browser.post("/api/v1/auth/mfa/recovery-codes", {}));
    expect(regenerated.status).toBe(200);
    await run("status", browser.get("/api/v1/auth/mfa"));
    await run("me", browser.me());

    // The user's sealed secret as stored, before the next step replaces it.
    const sealedRows = await owner.query("SELECT encode(secret_enc, 'hex') AS hex, encode(secret_enc, 'base64') AS b64 FROM user_mfa WHERE user_id = $1", [user.id]);
    const sealed = sealedRows.rows[0];

    // A secret that no longer opens (a ciphertext moved from another user): a 500, logged.
    const other = await createStaffUser(ctx.prisma, { roles: ["front_office"], mfa: true });
    const moved = await owner.query("SELECT secret_enc FROM user_mfa WHERE user_id = $1", [other.id]);
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [user.id]);
    await owner.query("ALTER TABLE user_mfa DISABLE TRIGGER user_mfa_guard");
    await owner.query("UPDATE user_mfa SET secret_enc = $2 WHERE user_id = $1", [user.id, moved.rows[0].secret_enc]);
    await owner.query("ALTER TABLE user_mfa ENABLE TRIGGER user_mfa_guard");
    await owner.query("COMMIT");
    fresh();
    b = await login("login 5");
    const broken = await run("verify moved secret", b.post("/api/v1/auth/login/verify", { code: codeNow() }));
    expect(broken.status, JSON.stringify(broken.body)).toBe(500);
    expect(broken.body.code).toBe("internal");

    // What must never appear outside the named responses.
    const { rows: stored } = await owner.query(
      `SELECT encode(m.secret_enc, 'hex') AS enc_hex, encode(m.secret_enc, 'base64') AS enc_b64,
              (SELECT array_agg(code_hash) FROM user_recovery_code WHERE user_id = m.user_id) AS hashes,
              (SELECT array_agg(token_hash) FROM login_challenge WHERE user_id = m.user_id) AS token_hashes
         FROM user_mfa m WHERE m.user_id = $1`,
      [user.id],
    );
    const newCodes = regenerated.body.recoveryCodes;
    const plain = (c) => c.replace("-", "");
    const secretValues = [
      ["secret (base32)", start.body.secret],
      ["secret (hex)", secret.toString("hex")],
      ["secret (base64)", secret.toString("base64")],
      ["otpauth URI", start.body.otpauthUri],
      ["sealed secret (hex)", sealed.hex],
      ["sealed secret (base64)", sealed.b64.replace(/\n/g, "")],
      ["moved sealed secret (hex)", stored[0].enc_hex],
      ["moved sealed secret (base64)", stored[0].enc_b64.replace(/\n/g, "")],
      ...[...recovery, ...newCodes].flatMap((c, i) => [[`recovery code ${i}`, c], [`recovery code ${i} (plain)`, plain(c)]]),
      ["made-up recovery code", madeUp],
      ["typed bad code", typedBadCode],
      ["typed bad recovery code", typedBadRecovery],
      ...stored[0].hashes.map((h, i) => [`code hash ${i}`, h.split("$").pop()]),
      ...stored[0].token_hashes.map((h, i) => [`challenge token hash ${i}`, h]),
      ...challengeTokens.map((t, i) => [`challenge token ${i}`, t]),
    ];
    // Codes are 6 digits: look for them as JSON strings or after "=", where a logged value would be.
    const codeNeedles = plantedCodes.flatMap((c, i) => [[`code ${i} (string)`, `"${c}"`], [`code ${i} (param)`, `=${c}`]]);
    const found = (text) =>
      [...secretValues, ...codeNeedles].filter(([, v]) => text.toLowerCase().includes(v.toLowerCase())).map(([kind]) => kind);

    // 1. The logs (names the kinds found, never the values, so a failure prints none either).
    await eventually(() => lines.filter((l) => l.req && l.res).length >= responses.length);
    expect(lines.some((l) => l.level >= 50 && l.err)).toBe(true); // the 500 was logged, with its error
    expect(found(JSON.stringify(lines))).toEqual([]);
    for (const key of ["otpauthUri", "recoveryCodes", "recoveryCode", "secretEnc", "codeHash", "tokenHash"]) {
      expect(JSON.stringify(lines).includes(`"${key}"`), `the key ${key}`).toBe(false);
    }

    // 2. Audit rows of the two-step tables, and every security event of the user.
    const { rows: audit } = await owner.query(
      "SELECT * FROM audit_event WHERE table_name IN ('user_mfa', 'user_recovery_code', 'login_challenge') AND (row_id = $1 OR user_id = $2::uuid)",
      [user.id, user.id],
    );
    expect(audit.length).toBeGreaterThan(0);
    expect(found(JSON.stringify(audit))).toEqual([]);
    const events = await ctx.prisma.securityEvent.findMany({ where: { userId: user.id } });
    expect(found(JSON.stringify(events))).toEqual([]);
    const DETAIL_KEYS = new Set(["during", "method", "attempt", "factor", "secondStep", "remaining", "retired", "issued", "reason"]);
    // Detail values are counts and lower-case words (codes of the system), nothing typed.
    const offending = events.flatMap((e) =>
      Object.entries(e.detail ?? {})
        .filter(([k, v]) => !DETAIL_KEYS.has(k) || !(Number.isSafeInteger(v) || (typeof v === "string" && /^[a-z_]{1,32}$/.test(v))))
        .map(([k]) => `${e.kind}.${k}`),
    );
    expect(offending).toEqual([]);

    // 3. Responses: the secret only in "start"; the recovery codes only in
    // "confirm" and "regenerate"; a challenge token only in its login's cookie.
    const allowed = { start: ["secret", "otpauth"], confirm: ["recovery"], regenerate: ["recovery"] };
    const allowedFor = (label) => (label.startsWith("login") ? ["challenge token"] : (allowed[label] ?? []));
    const leaks = responses.flatMap(([label, res]) => {
      const text = JSON.stringify({ body: res.body, headers: res.headers });
      return found(text)
        .filter((kind) => !allowedFor(label).some((prefix) => kind.startsWith(prefix)))
        .map((kind) => `${label}: ${kind}`);
    });
    expect(leaks).toEqual([]);
  });
});

describe("createLogger", () => {
  it("writes to the given destination, at debug outside production and info in production", () => {
    const dev = capture();
    createLogger({ NODE_ENV: "development" }, dev.destination).debug("seen");
    expect(dev.lines.map((l) => l.msg)).toEqual(["seen"]);
    const prod = capture();
    const logger = createLogger({ NODE_ENV: "production" }, prod.destination);
    logger.debug("hidden");
    logger.info("shown");
    expect(prod.lines.map((l) => l.msg)).toEqual(["shown"]);
  });

  it("redacts cookies, tokens and passwords", () => {
    const out = capture();
    createLogger({ LOG_LEVEL: "info" }, out.destination).info(
      {
        req: { headers: { cookie: "__Host-his_session=s3cr3t-cookie", authorization: "Bearer s3cr3t-token", "x-csrf-token": "s3cr3t-csrf" } },
        body: { password: "s3cr3t-1", currentPassword: "s3cr3t-2", newPassword: "s3cr3t-3", passwordHash: "s3cr3t-4" },
      },
      "line",
    );
    const raw = JSON.stringify(out.lines);
    expect(raw).not.toContain("s3cr3t");
    expect(out.lines[0].body).toEqual({ password: "[redacted]", currentPassword: "[redacted]", newPassword: "[redacted]", passwordHash: "[redacted]" });
  });

  it("redacts every secret key at the top level and at any depth, in arrays, in child bindings and in an error's fields", () => {
    // The keys the review named (L2), and the session tokens.
    const SECRET_KEYS = ["password", "currentPassword", "newPassword", "passwordHash", "oneTimePassword", "secret", "secretEnc", "otpauthUri", "recoveryCode", "recoveryCodes", "codeHash", "tokenHash", "accessToken", "refreshToken", "challengeToken", "csrfToken"];
    const out = capture();
    const logger = createLogger({ LOG_LEVEL: "info" }, out.destination);
    const secrets = Object.fromEntries(SECRET_KEYS.map((k, i) => [k, `s3cr3t-${i}`]));
    const nest = (depth) => (depth === 0 ? { ...secrets } : { inner: nest(depth - 1) });
    const line = { ...secrets, d1: nest(0), d2: nest(1), d3: nest(2), d4: nest(3), d8: nest(7), list: [{ ...secrets }, [{ inner: { ...secrets } }]] };
    const before = JSON.stringify(line);
    logger.info(line, "depths");
    logger.child({ ...secrets, nested: { inner: { ...secrets } } }).info("bound");
    logger.info({ err: Object.assign(new Error("boom"), { ...secrets, detail: { ...secrets } }) }, "failed");
    expect(out.lines).toHaveLength(3);
    expect(JSON.stringify(out.lines)).not.toContain("s3cr3t");
    expect(JSON.stringify(line)).toBe(before); // the caller's object is left as it was
    const [first] = out.lines;
    for (const key of SECRET_KEYS) {
      expect(first[key], key).toBe("[redacted]");
      expect(first.d1[key], key).toBe("[redacted]");
      expect(first.d3.inner.inner[key], key).toBe("[redacted]");
      expect(first.list[1][0].inner[key], key).toBe("[redacted]");
    }
    // Problem codes stay readable.
    logger.info({ code: "reauth_required", problem: { code: "mfa_code_invalid" } }, "codes");
    expect(out.lines[3]).toMatchObject({ code: "reauth_required", problem: { code: "mfa_code_invalid" } });
  });
});

// ---- Logins and staff (spec section 4, builder A). A one-time password
// (D4) reaches no log line, no audit row, no security event, no idempotency
// record, and no response but the two that hand it over: creating the login
// and resetting its password. Staff names and employee numbers stay out of
// the logs too; the admin API's own lines carry ids and action names only.

const ADMIN_MESSAGES = new Set([
  "login created by an administrator",
  "login changed by an administrator",
  "role granted by an administrator",
  "role revoked by an administrator",
]);
const ADMIN_ACTIONS = new Set(["create", "reset-password", "disable", "enable", "unlock", "end-sessions", "reset-mfa", "grant", "revoke"]);

describe("logins and staff logs", () => {
  let ctx;
  let owner;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("hold no one-time password, password hash, staff name or employee number; only the two named responses carry the password", async () => {
    const admin = await loginAs(ctx, { roles: ["it_admin"] });
    const hr = await loginAs(ctx, { roles: ["hr_manager"] });
    const key = () => ({ "Idempotency-Key": randomUUID() });
    const responses = []; // [label, res]
    const run = async (label, p) => {
      const res = await p;
      responses.push([label, res]);
      return res;
    };
    const fullName = `Zqxstaff ${randomToken()} ${randomToken()}`;
    const newName = `Zqxrenamed ${randomToken()} ${randomToken()}`;
    const employeeNo = `LG${randomUUID().slice(0, 8).toUpperCase()}`;
    const username = `lg.${randomToken().toLowerCase()}${randomToken().toLowerCase()}`;
    const chosenPassword = `Chosen ${randomToken()} ${randomToken()} words`;

    // HR records the staff member (a search with the name in its query string, an edit, a duplicate).
    const designations = await run("designations", hr.browser.get("/api/v1/hr/designations"));
    const cashier = designations.body.data.find((d) => d.code === "CASHIER");
    const staffBody = { employeeNo, fullName, designationId: cashier.id, departmentId: null, joinedOn: "2026-01-05" };
    const staff = await run("staff create", hr.browser.post("/api/v1/hr/staff", staffBody, key()));
    await run("staff duplicate", hr.browser.post("/api/v1/hr/staff", staffBody, key()));
    await run("staff search", hr.browser.get(`/api/v1/hr/staff?q=${encodeURIComponent(fullName.split(" ")[1])}`));
    const staffId = staff.body.staff.id;
    await run("staff edit", hr.browser.patch(`/api/v1/hr/staff/${staffId}`, { version: staff.body.staff.version, fullName: newName }));

    // IT creates the login (and the request again), the person logs in with it and must change it.
    const loginKey = key();
    const created = await run("create login", admin.browser.post("/api/v1/admin/users", { staffId, username }, loginKey));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const first = created.body.oneTimePassword;
    const userId = created.body.user.id;
    await run("create login replay", admin.browser.post("/api/v1/admin/users", { staffId, username }, loginKey));
    await run("create login taken", admin.browser.post("/api/v1/admin/users", { staffId, username }, key()));
    const person = new Browser(ctx.app);
    await run("login mistyped", new Browser(ctx.app).login(username, `${first}x`));
    await run("login", person.login(username, first));
    await run("me", person.me());
    await run("change password", person.post("/api/v1/auth/password", { currentPassword: first, newPassword: chosenPassword }));

    // A reset: the old one-time password and the chosen one stop working, the new one works.
    const reset = await run("reset password", admin.browser.post(`/api/v1/admin/users/${userId}/reset-password`, {}));
    expect(reset.status).toBe(200);
    const second = reset.body.oneTimePassword;
    await run("login old one-time", new Browser(ctx.app).login(username, first));
    await run("login chosen", new Browser(ctx.app).login(username, chosenPassword));
    await run("login after reset", new Browser(ctx.app).login(username, second));
    // The other actions, and the reads that show the login.
    const role = (await run("roles", admin.browser.get("/api/v1/admin/roles"))).body.data.find((r) => r.code === "front_office");
    const grant = await run("grant", admin.browser.post(`/api/v1/admin/users/${userId}/grants`, { roleId: role.id }, key()));
    await run("revoke", admin.browser.post(`/api/v1/admin/users/${userId}/grants/${grant.body.grant.id}/revoke`, {}));
    for (const action of ["unlock", "end-sessions", "reset-mfa", "disable", "enable"]) {
      await run(action, admin.browser.post(`/api/v1/admin/users/${userId}/${action}`, action === "disable" ? { reason: "OTHER" } : {}));
    }
    await run("login detail", admin.browser.get(`/api/v1/admin/users/${userId}`));
    await run("login list", admin.browser.get(`/api/v1/admin/users?q=${encodeURIComponent(username)}`));
    await run("staff detail", hr.browser.get(`/api/v1/hr/staff/${staffId}`));

    expect(responses.map(([label, res]) => [label, res.status])).toEqual([
      ["designations", 200],
      ["staff create", 201],
      ["staff duplicate", 409],
      ["staff search", 200],
      ["staff edit", 200],
      ["create login", 201],
      ["create login replay", 201],
      ["create login taken", 409],
      ["login mistyped", 401],
      ["login", 200],
      ["me", 200],
      ["change password", 200],
      ["reset password", 200],
      ["login old one-time", 401],
      ["login chosen", 401],
      ["login after reset", 200],
      ["roles", 200],
      ["grant", 201],
      ["revoke", 200],
      ["unlock", 200],
      ["end-sessions", 200],
      ["reset-mfa", 200],
      ["disable", 200],
      ["enable", 200],
      ["login detail", 200],
      ["login list", 200],
      ["staff detail", 200],
    ]);

    const { rows: hashes } = await owner.query("SELECT password_hash AS h FROM app_user WHERE id = $1", [userId]);
    const hashTail = hashes[0].h.split("$").pop();
    const passwordValues = [
      ["first one-time password", first],
      ["second one-time password", second],
      ["chosen password", chosenPassword],
      ["password hash", hashTail],
    ];
    const personValues = [
      ...[fullName, newName].flatMap((n) => n.split(" ")).map((w, i) => [`name word ${i}`, w]),
      ["employee number", employeeNo],
    ];
    const found = (text, values) => values.filter(([, v]) => text.toLowerCase().includes(v.toLowerCase())).map(([kind]) => kind);

    // 1. The logs: no password, no hash, no name, no employee number, no query string.
    await eventually(() => lines.filter((l) => l.req && l.res).length >= responses.length);
    const raw = JSON.stringify(lines);
    expect(found(raw, [...passwordValues, ...personValues])).toEqual([]);
    expect(raw.includes('"oneTimePassword"'), "the key oneTimePassword").toBe(false);
    const urls = lines.filter((l) => l.req?.url).map((l) => l.req.url);
    expect(urls.every((u) => !u.includes("?") && !u.includes("="))).toBe(true);
    // The admin API's own lines: an action name, ids and a flag.
    const own = lines.filter((l) => ADMIN_MESSAGES.has(l.msg));
    expect(own.length).toBe(10); // create, its replay, reset, grant, revoke and the five actions
    const offending = own.flatMap((l) =>
      Object.entries(l)
        .filter(([k]) => !BASE_KEYS.has(k))
        .filter(([k, v]) => !(k === "action" ? ADMIN_ACTIONS.has(v) : k === "replayed" ? typeof v === "boolean" : typeof v === "string" && UUID.test(v)))
        .map(([k]) => `${l.msg}: ${k}`),
    );
    expect(offending).toEqual([]);

    // 2. The database: audit rows, security events and idempotency records hold no password.
    const { rows: audit } = await owner.query("SELECT * FROM audit_event WHERE row_id IN ($1, $2)", [userId, staffId]);
    expect(audit.length).toBeGreaterThan(0);
    expect(found(JSON.stringify(audit), passwordValues)).toEqual([]);
    const events = await ctx.prisma.securityEvent.findMany({ where: { userId } });
    expect(events.map((e) => e.kind)).toContain("password_reset_by_admin");
    expect(found(JSON.stringify(events), [...passwordValues, ...personValues])).toEqual([]);
    const { rows: keys } = await owner.query("SELECT * FROM idempotency_key WHERE created_by_id = $1", [admin.user.id]);
    expect(keys.length).toBe(2);
    expect(found(JSON.stringify(keys), passwordValues)).toEqual([]);

    // 3. Responses: each one-time password in its own response only; no hash anywhere; no-store on both.
    const allowed = { "create login": ["first one-time password"], "reset password": ["second one-time password"] };
    const leaks = responses.flatMap(([label, res]) =>
      found(JSON.stringify({ body: res.body, headers: res.headers }), passwordValues)
        .filter((kind) => !(allowed[label] ?? []).includes(kind))
        .map((kind) => `${label}: ${kind}`),
    );
    expect(leaks).toEqual([]);
    for (const label of Object.keys(allowed)) {
      expect(responses.find(([l]) => l === label)[1].headers["cache-control"], label).toBe("no-store");
    }
  });

  it("privileged password reset approval sends the one-time password only in the approve response (no-store), never to logs or requester", async () => {
    const [requester, approver, target] = await Promise.all([
      loginAs(ctx, { roles: ["it_admin"] }),
      loginAs(ctx, { roles: ["it_admin"] }),
      loginAs(ctx, { roles: ["hr_manager"] }),
    ]);
    const asked = await requester.browser.post(`/api/v1/admin/users/${target.user.id}/reset-password`, {});
    expect(asked.status).toBe(202);
    const approvalId = asked.body.approval.id;
    const detail = await approver.browser.get(`/api/v1/approvals/${approvalId}`);
    const approved = await approver.browser.post(`/api/v1/approvals/${approvalId}/approve`, {
      expectedPayloadHash: detail.body.request.payloadHash,
    });
    expect(approved.status).toBe(200);
    expect(approved.headers["cache-control"]).toBe("no-store");
    const otp = approved.body.result.oneTimePassword;
    expect(otp).toMatch(/^[A-Za-z0-9_-]{20}$/);
    const requesterDetail = await requester.browser.get(`/api/v1/approvals/${approvalId}`);
    expect(JSON.stringify(requesterDetail.body)).not.toContain(otp);

    await eventually(() => lines.some((l) => l.approvalRequestId === approvalId));
    expect(JSON.stringify(lines)).not.toContain(otp);
    const { rows: audit } = await owner.query("SELECT * FROM audit_event WHERE row_id IN ($1, $2)", [target.user.id, approvalId]);
    expect(JSON.stringify(audit)).not.toContain(otp);
    const events = await ctx.prisma.securityEvent.findMany({ where: { userId: target.user.id } });
    expect(JSON.stringify(events)).not.toContain(otp);
  });
});

// Professional registrations (docs/decisions/0005-professional-registration.md):
// the council, the registration number and a revocation's note are what a
// person typed about a colleague; the logs and the audit trail never hold
// them, and the hr routes' own lines carry action names and ids only.
const REGISTRATION_MESSAGES = new Set(["professional registration sent for verification", "professional registration revoked"]);
const REGISTRATION_ACTIONS = new Set(["registration-entered", "registration-revoked"]);

describe("professional registration logs", () => {
  let ctx;
  let owner;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("hold no council, registration number or revocation note; the hr lines carry ids only", async () => {
    const [exec, manager, person] = await Promise.all([
      loginAs(ctx, { roles: ["hr_executive"] }),
      loginAs(ctx, { roles: ["hr_manager"] }),
      loginAs(ctx, { roles: ["cashier"] }),
    ]);
    const { staffId } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: person.user.id }, select: { staffId: true } });
    const council = `Zqxcouncil ${randomToken()} Board`;
    const registrationNo = `ZQ${randomToken().toUpperCase()}${Date.now()}`.slice(0, 30);
    const note = `Zqxnote ${randomToken()} letter`;
    const today = hospitalDate(ctx.clock.now());
    const body = { profession: "MEDICAL", council, registrationNo, registeredOn: addDays(today, -10), validUntil: addDays(today, 100) };
    const key = randomUUID();
    const entered = await exec.browser.post(`/api/v1/hr/staff/${staffId}/registrations`, body, { "Idempotency-Key": key });
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    expect((await exec.browser.post(`/api/v1/hr/staff/${staffId}/registrations`, body, { "Idempotency-Key": key })).status).toBe(201);
    expect((await exec.browser.post(`/api/v1/hr/staff/${staffId}/registrations`, body, { "Idempotency-Key": randomUUID() })).status).toBe(409);
    const approvalId = entered.body.approval.id;
    const detail = await manager.browser.get(`/api/v1/approvals/${approvalId}`);
    expect((await manager.browser.post(`/api/v1/approvals/${approvalId}/approve`, { expectedPayloadHash: detail.body.request.payloadHash })).status).toBe(200);
    const regId = entered.body.registration.id;
    expect((await exec.browser.get(`/api/v1/hr/staff/${staffId}/registrations`)).status).toBe(200);
    const revoked = await manager.browser.post(`/api/v1/hr/staff/${staffId}/registrations/${regId}/revoke`, { reason: "OTHER", note });
    expect(revoked.status).toBe(200);

    const values = [
      ["council", council.split(" ")[1]],
      ["registration number", registrationNo],
      ["note", note.split(" ")[1]],
    ];
    const found = (text) => values.filter(([, v]) => text.toLowerCase().includes(v.toLowerCase())).map(([kind]) => kind);
    await eventually(() => lines.some((l) => l.action === "registration-revoked"));
    expect(found(JSON.stringify(lines))).toEqual([]);
    const own = lines.filter((l) => REGISTRATION_MESSAGES.has(l.msg));
    expect(own.map((l) => l.action)).toEqual(["registration-entered", "registration-entered", "registration-revoked"]); // with the replay
    const offending = own.flatMap((l) =>
      Object.entries(l)
        .filter(([k]) => !BASE_KEYS.has(k))
        .filter(([k, v]) => !(k === "action" ? REGISTRATION_ACTIONS.has(v) : k === "replayed" ? typeof v === "boolean" : typeof v === "string" && UUID.test(v)))
        .map(([k]) => `${l.msg}: ${k}`),
    );
    expect(offending).toEqual([]);
    // The audit trail keeps field names and a digest, never the values; so do the request's summary and the idempotency record.
    const { rows: audit } = await owner.query("SELECT * FROM audit_event WHERE row_id IN ($1, $2)", [regId, approvalId]);
    expect(audit.length).toBeGreaterThan(0);
    expect(found(JSON.stringify(audit))).toEqual([]);
    const { rows: requests } = await owner.query("SELECT summary FROM approval_request WHERE id = $1", [approvalId]);
    expect(found(JSON.stringify(requests))).toEqual([]);
    const { rows: keys } = await owner.query("SELECT * FROM idempotency_key WHERE created_by_id = $1", [exec.user.id]);
    expect(found(JSON.stringify(keys))).toEqual([]);
  });
});

// ---- The OPD visit and its payment (slice 3). A day at the counter, the
// till and the doctor's room under the production logger: the lines carry
// ids, statuses and the payment mode only, never a patient's name or UHID,
// an amount, a panel or payment reference, a counter name, or a cancel or
// difference reason.

const OPD = "/api/v1/opd";
// The lines the OPD and payment routes write themselves.
const OPD_MESSAGES = new Set([
  "OPD visit started",
  "OPD visit cancelled",
  "OPD fee collected",
  "patient called in",
  "OPD visit finished",
  "cashier session opened",
  "cashier session closed",
]);
const OPD_CODES = {
  action: new Set(["opd-visit-created", "opd-visit-cancelled", "opd-fee-collected", "opd-visit-call", "opd-visit-finish", "cashier-session-opened", "cashier-session-closed"]),
  status: new Set(["REGISTERED", "WAITING"]),
  mode: new Set(["CASH", "CARD", "UPI"]),
};

describe("OPD visit and payment logs", () => {
  let ctx;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it("carry ids, statuses and the payment mode only: no name, UHID, amount, reference, counter name or reason", async () => {
    const token = () => randomToken().toLowerCase();
    // Distinctive amounts (Rs 98,765.43 cash and Rs 45,678.91 on the panel) and free text.
    const w = await opdWorld(ctx, { cashPaise: 9_876_543, panelPaise: 4_567_891 });
    const text = {
      panelReference: `Panelref${token()}`,
      paymentReference: `Upiref${token()}`,
      counterName: `Counter${token()}`,
      cancelReason: `Cancelnote ${token()} words`,
      differenceReason: `Shortnote ${token()} words`,
    };
    const [cash, panel, cancelled, unpriced] = [await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma), await createPatient(ctx.prisma)];
    const fo = w.frontOffice.browser;
    const statuses = [];
    const run = async (what, p) => {
      const res = await p;
      statuses.push([what, res.status]);
      return res;
    };

    // The front office: options, four visits (cash, panel, one to cancel, one unpriced), a duplicate, a 422, and the reads.
    await run("departments", fo.get(`${OPD}/departments`));
    await run("options", fo.get(`${OPD}/departments/${w.department.id}/options`));
    const cashVisit = (await run("cash visit", postVisit(fo, cash.id, visitBody(w)))).body.visit;
    await run("panel visit", postVisit(fo, panel.id, visitBody(w, { payer: { kind: "PANEL", priceListId: w.panel.id, reference: text.panelReference } })));
    const toCancel = (await run("visit to cancel", postVisit(fo, cancelled.id, visitBody(w)))).body.visit;
    await run("unpriced visit", postVisit(fo, unpriced.id, visitBody(w, { serviceId: w.services.unpriced.id })));
    await run("duplicate", postVisit(fo, cash.id, visitBody(w)));
    await run("bad body", postVisit(fo, cash.id, { ...visitBody(w), amountPaise: 1 }));
    await run("cancel", fo.post(`${OPD}/visits/${toCancel.id}/cancel`, { reason: text.cancelReason, version: toCancel.version }));
    await run("patient visits", fo.get(`${OPD}/patients/${cash.id}/visits`));
    await run("visit", fo.get(`${OPD}/visits/${cashVisit.id}`));
    await run("queues", fo.get(`${OPD}/queues`));

    // The cashier: a session, the dues, a stale amount (409), the payment by UPI, the receipt, and a short close.
    const cb = w.cashier.browser;
    const session = (await run("open session", openSession(cb, { counterName: text.counterName, openingFloatPaise: 100_000 }))).body.session;
    await run("dues", cb.get(`${OPD}/dues`));
    const upi = (expectedAmountPaise) => ({ mode: "UPI", reference: text.paymentReference, expectedAmountPaise });
    await run("stale amount", pay(cb, cashVisit.id, upi(w.cashPaise - 100)));
    const paid = (await run("payment", pay(cb, cashVisit.id, upi(w.cashPaise)))).body;
    await run("receipt", cb.get(`/api/v1/billing/receipts/${paid.receipt.id}`));
    await run("close", cb.post(`/api/v1/billing/cashier-sessions/${session.id}/close`, { countedCashPaise: 99_900, differenceReason: text.differenceReason, version: session.version }));

    // The doctor calls the patient in, signs the note, and finishes; billing reads the exceptions.
    const db = w.doctor.browser;
    await run("my queue", db.get(`${OPD}/queue/mine`));
    const called = (await run("call", db.post(`${OPD}/visits/${cashVisit.id}/call`, { version: paid.visit.version }))).body.visit;
    const cashNoneKnown = await db.post(`/api/v1/patients/${cash.id}/allergies/none-known`, { version: 0 });
    expect(cashNoneKnown.status).toBe(200);
    await db.post(`${OPD}/visits/${cashVisit.id}/allergy-review`, { listDigest: cashNoneKnown.body.allergies.listDigest }, { "Idempotency-Key": randomUUID() });
    const cashDraft = (
      await db.put(`${OPD}/visits/${cashVisit.id}/note/draft`, {
        complaints: "Fever",
        history: null,
        examination: null,
        advice: null,
        diagnoses: [{ code: "J06.9", isPrincipal: true }],
        version: 0,
      })
    ).body.note;
    await db.post(`${OPD}/visits/${cashVisit.id}/note/sign`, { version: cashDraft.version });
    await recordOutcome(db, cashVisit);
    await run("finish", db.post(`${OPD}/visits/${cashVisit.id}/finish`, { version: called.version }));
    await run("charge exceptions", w.billing.browser.get("/api/v1/billing/charge-exceptions"));

    expect(statuses).toEqual([
      ["departments", 200],
      ["options", 200],
      ["cash visit", 201],
      ["panel visit", 201],
      ["visit to cancel", 201],
      ["unpriced visit", 201],
      ["duplicate", 409],
      ["bad body", 422],
      ["cancel", 200],
      ["patient visits", 200],
      ["visit", 200],
      ["queues", 200],
      ["open session", 201],
      ["dues", 200],
      ["stale amount", 409],
      ["payment", 201],
      ["receipt", 200],
      ["close", 200],
      ["my queue", 200],
      ["call", 200],
      ["finish", 200],
      ["charge exceptions", 200],
    ]);
    await eventually(() => lines.filter((l) => l.req && l.res).length >= statuses.length);

    // The routes' own lines: ids, the action, the status and the mode, nothing else.
    const own = lines.filter((l) => OPD_MESSAGES.has(l.msg));
    expect(own.map((l) => l.msg).sort()).toEqual(
      [
        "OPD visit started",
        "OPD visit started",
        "OPD visit started",
        "OPD visit started",
        "OPD visit cancelled",
        "cashier session opened",
        "OPD fee collected",
        "cashier session closed",
        "patient called in",
        "OPD visit finished",
      ].sort(),
    );
    const allowed = (k, v) => (OPD_CODES[k] ? OPD_CODES[k].has(v) : isIdOrCount(k, v));
    const offending = own.flatMap((l) => Object.entries(l).filter(([k, v]) => !BASE_KEYS.has(k) && !allowed(k, v)).map(([k]) => `${l.msg}: ${k}`));
    expect(offending).toEqual([]);
    const urls = lines.filter((l) => l.req?.url).map((l) => l.req.url);
    expect(urls.every((u) => !u.includes("?") && !u.includes("="))).toBe(true);

    const patients = [cash, panel, cancelled, unpriced];
    const values = [
      ...patients.flatMap((p, i) => p.fullName.split(" ").map((word, j) => [`patient ${i} name word ${j}`, word])),
      ...patients.map((p, i) => [`patient ${i} uhid`, p.uhid]),
      ["cash amount in paise", "9876543"],
      ["cash amount in rupees", "98765.43"],
      ["cash amount grouped", "98,765.43"],
      ["panel amount in paise", "4567891"],
      ["panel amount in rupees", "45678.91"],
      ["stale amount in paise", "9876443"],
      ...Object.entries(text).map(([k, v]) => [k, v.split(" ")[0]]),
      ["body key expectedAmountPaise", "expectedAmountPaise"],
      ["body key differenceReason", "differenceReason"],
    ];
    const raw = JSON.stringify(lines).toLowerCase();
    // Names the kinds found, never the values, so a failure does not print them either.
    expect(values.filter(([, v]) => raw.includes(v.toLowerCase())).map(([kind]) => kind)).toEqual([]);
  });

});

describe("clinical logs", () => {
  let ctx;
  let owner;
  let lines;
  beforeAll(async () => {
    const captured = capture();
    lines = captured.lines;
    ctx = await createTestContext({ logger: createLogger({ LOG_LEVEL: "trace" }, captured.destination) });
    owner = await ownerClient();
  });
  afterAll(async () => {
    await owner.end();
    await ctx.close();
  });

  it("clinical text (allergies, vitals error reason, note sections, diagnoses, amendment reason) never reaches logs or audit_event", async () => {
    const w = await opdWorld(ctx);
    const sentinel = {
      substance: "CephalosporinMarker",
      reaction: "AnaphylaxisMarker",
      allergyErr: "TypedWrongAllergyMarker",
      vitalsErr: "TypedWrongThermometerMarker",
      complaints: "HighFeverMarker",
      history: "ChronicAsthmaMarker",
      examination: "BilateralCrepsMarker",
      advice: "NebulisationMarker",
      qualifier: "SuspectedBacterialMarker",
      amendReason: "UpdatedDoseNoteMarker",
    };
    const patient = await createPatient(ctx.prisma);
    const visit = (
      await w.frontOffice.browser.post(
        `/api/v1/opd/patients/${patient.id}/visits`,
        {
          departmentId: w.department.id,
          doctorStaffId: w.doctor.staffId,
          serviceId: w.services.paid.id,
          visitType: "NEW",
          payer: { kind: "PANEL", priceListId: w.panel.id, reference: "CLINLOG1" },
        },
        { "Idempotency-Key": randomUUID() },
      )
    ).body.visit;
    await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/call`, { version: visit.version });
    const vRes = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/vitals`, { pulse: 84 }, { "Idempotency-Key": randomUUID() });
    await w.doctor.browser.post(`/api/v1/opd/vitals/${vRes.body.vitals.id}/entered-in-error`, { reason: sentinel.vitalsErr, version: 0 });
    const aRes = await w.doctor.browser.post(
      `/api/v1/patients/${patient.id}/allergies`,
      { substance: sentinel.substance, reaction: sentinel.reaction, severity: "SEVERE" },
      { "Idempotency-Key": randomUUID() },
    );
    await w.doctor.browser.post(
      `/api/v1/patients/${patient.id}/allergies/${aRes.body.allergies.allergies[0].id}/entered-in-error`,
      { reason: sentinel.allergyErr, version: 0 },
    );
    const a2 = await w.doctor.browser.post(
      `/api/v1/patients/${patient.id}/allergies`,
      { substance: sentinel.substance, reaction: sentinel.reaction, severity: "SEVERE" },
      { "Idempotency-Key": randomUUID() },
    );
    await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/allergy-review`, { listDigest: a2.body.allergies.listDigest }, { "Idempotency-Key": randomUUID() });
    const d1 = await w.doctor.browser.put(`/api/v1/opd/visits/${visit.id}/note/draft`, {
      complaints: sentinel.complaints,
      history: sentinel.history,
      examination: sentinel.examination,
      advice: sentinel.advice,
      diagnoses: [{ code: "J06.9", qualifier: sentinel.qualifier, isPrincipal: true }],
      version: 0,
    });
    const s1 = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: d1.body.note.version });
    const amend = await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/amend`, { version: s1.body.note.version });
    await w.doctor.browser.post(`/api/v1/opd/visits/${visit.id}/note/sign`, { version: amend.body.note.version, amendmentReason: sentinel.amendReason });
    await w.doctor.browser.get(`/api/v1/opd/visits/${visit.id}/note`);

    await eventually(() => lines.some((l) => l.req?.url?.endsWith("/note") && l.res?.statusCode === 200));
    const rawLogs = JSON.stringify(lines).toLowerCase();
    const { rows: auditRows } = await owner.query("SELECT table_name, action, changed_fields, row_to_json(a)::text AS raw FROM audit_event a");
    const rawAudit = JSON.stringify(auditRows).toLowerCase();
    for (const [k, v] of Object.entries(sentinel)) {
      expect(rawLogs.includes(v.toLowerCase()), `log leaked ${k}`).toBe(false);
      expect(rawAudit.includes(v.toLowerCase()), `audit_event leaked ${k}`).toBe(false);
    }
  });
});
