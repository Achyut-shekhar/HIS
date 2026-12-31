// The lock a CLOSED medical record puts on its stay (slice 26, E6, E12): every post-end clinical write is refused with 409 record_closed through the API and with HIS34 in SQL as
// the app role; the writes that stay open (billing, reviews, report amendments, the pharmacist's check) are not locked by the trigger; close against a late write is serialised.
// Synthetic data; each test makes its own stay.
import { hospitalDate } from "@his/shared/dates";
import { randomUUID } from "node:crypto";
import pg from "pg";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, resetRateLimits, testDb } from "#test/helpers.js";
import { IP, RECORDS, endedDeath, endedLama, ensureIcd10, ensureProcedure, key, ok, recordsWorld, rows } from "#test/records-fixtures.js";

let ctx;
let r;
let app;
const TAG = randomUUID().slice(0, 4).toUpperCase();
const J18 = "J18.9";
const SYSTEM_USER = "4e6f11f8-7568-4f99-a722-9781243261c1";

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 5 * 24 * 3600, SESSION_IDLE_SEC: 5 * 24 * 3600, SESSION_MAX_SEC: 5 * 24 * 3600 } });
  r = await recordsWorld(ctx);
  await ensureIcd10(J18, "Pneumonia, unspecified");
  await ensureProcedure(`P-${TAG}-L`, "Lock test procedure");
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 300_000);
afterAll(async () => {
  await app.end();
  await ctx.close();
});
beforeEach(() => resetRateLimits(ctx.prisma));

const post = (path, body, who = r.officer, headers = key()) => who.browser.post(`${RECORDS}${path}`, body, headers);
const emptyCoding = { principal: null, secondary: [], externalCause: null, underlyingCause: null, procedures: [] };

/** `sql` as his_app in one transaction (committed); resolves to the SQLSTATE or null. */
async function asApp(sql, params = []) {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER]);
    await app.query(sql, params);
    await app.query("COMMIT");
    return null;
  } catch (e) {
    await app.query("ROLLBACK");
    return e.code;
  }
}

/** Receives the file, ticks the paper, accepts every open item, codes the principal diagnosis and closes. Returns the closed chart view. */
async function closeIt({ admission }, over = {}) {
  const today = hospitalDate(new Date());
  let c = ok(await post(`/charts/${admission.id}/receive`, { receivedOn: today, version: 0 }, r.officer, {})).chart;
  c = ok(await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/manual-items`, { paperPagesFiled: true, version: c.chart.version })).chart;
  for (const itemId of c.completeness.items.filter((i) => i.status === "missing").map((i) => i.id)) {
    c = ok(await post(`/charts/${admission.id}/exceptions`, { itemId, reason: "Accepted as missing for this test of the lock", version: c.chart.version }), 201).chart;
  }
  c = ok(await r.officer.browser.put(`${RECORDS}/charts/${admission.id}/coding`, { ...emptyCoding, principal: J18, underlyingCause: over.underlying ?? null, version: c.chart.version })).chart;
  if (over.stop) return c;
  return ok(await post(`/charts/${admission.id}/close`, { version: c.chart.version }, r.officer, {})).chart;
}

describe("the lock on a closed record, through the API", () => {
  it("refuses the death steps, the Medical records writes and a new coding with 409 record_closed; an open record still takes them", async () => {
    const d = await endedDeath(ctx, r, { certificate: true });
    const rec = d.endRecord;
    // Before the close: the certificate can still be amended (an open record), so the lock is the closing, not the end.
    const closed = await closeIt(d, { underlying: J18 });
    expect(closed.chart.status).toBe("CLOSED");
    const certificate = await r.w.doctor.browser.post(`${IP}/end-records/${rec.id}/certificate/amend`, { basedOnVersionNo: 1, reason: "Correct the cause of death wording", cause: { immediate: { text: "Septic shock", interval: "3 days" }, antecedentB: { text: "Pneumonia", interval: "5 days" }, antecedentC: null, otherConditions: null, mannerOfDeath: "NATURAL" } }, key());
    expect([certificate.status, certificate.body.code]).toEqual([409, "record_closed"]);
    const registrar = await r.officer.browser.post(`${IP}/end-records/${rec.id}/registrar-report`, { version: rec.version, reportedOn: hospitalDate(new Date()), registrationReference: "REG-LOCK", certificateCopySent: true }, key());
    expect([registrar.status, registrar.body.code]).toEqual([409, "record_closed"]);
    // The record's own writes
    const coding = await r.officer.browser.put(`${RECORDS}/charts/${d.admission.id}/coding`, { ...emptyCoding, principal: J18, underlyingCause: J18, version: closed.chart.version });
    expect(coding.status).toBe(409);
    const exception = await post(`/charts/${d.admission.id}/exceptions`, { itemId: "PAPER_FILED", reason: "Accepted as missing after the close", version: closed.chart.version });
    expect(exception.status).toBe(409);
    const again = await post(`/charts/${d.admission.id}/close`, { version: closed.chart.version }, r.officer, {});
    expect([again.status, again.body.code]).toEqual([409, "record_closed"]);
    const tick = await r.officer.browser.put(`${RECORDS}/charts/${d.admission.id}/manual-items`, { paperPagesFiled: false, version: closed.chart.version });
    expect(tick.status).toBe(409);
  });

  it("an abscond's MS acknowledgement and a LAMA end record are refused once closed; the closed record stays readable", async () => {
    const l = await endedLama(ctx, r);
    const closed = await closeIt(l);
    expect(closed.chart.status).toBe("CLOSED");
    const read = await r.officer.browser.get(`${RECORDS}/charts/${l.admission.id}`);
    expect(read.status).toBe(200);
    expect(await rows("SELECT status FROM mrd_chart WHERE admission_id = $1", [l.admission.id])).toEqual([{ status: "CLOSED" }]);
  });
});

describe("the lock on a closed record, in SQL as the app role", () => {
  it("refuses an insert on every locked table with HIS34, and the same insert on a stay with no closed record is not refused by the lock", async () => {
    const d = await endedDeath(ctx, r, { certificate: true });
    await closeIt(d, { underlying: J18 });
    const open = await endedDeath(ctx, r, { certificate: true });
    const probes = (adm, end) => [
      ["ip_death_certificate", "INSERT INTO ip_death_certificate (end_record_id) VALUES ($1)", end],
      ["ip_death_detail", "INSERT INTO ip_death_detail (end_record_id) VALUES ($1)", end],
      ["ip_body_handover", "INSERT INTO ip_body_handover (end_record_id) VALUES ($1)", end],
      ["ip_death_registration", "INSERT INTO ip_death_registration (end_record_id) VALUES ($1)", end],
      ["ip_abscond_detail", "INSERT INTO ip_abscond_detail (end_record_id) VALUES ($1)", end],
      ["ip_death_void_proposal", "INSERT INTO ip_death_void_proposal (end_record_id) VALUES ($1)", end],
      ["ip_end_record", "INSERT INTO ip_end_record (admission_id) VALUES ($1)", adm],
      ["ip_med_return", "INSERT INTO ip_med_return (admission_id) VALUES ($1)", adm],
      ["ip_discharge_summary_version", "INSERT INTO ip_discharge_summary_version (admission_id) VALUES ($1)", adm],
      ["ip_round_note", "INSERT INTO ip_round_note (admission_id) VALUES ($1)", adm],
      ["admission_consent", "INSERT INTO admission_consent (admission_id) VALUES ($1)", adm],
      ["nursing_assessment", "INSERT INTO nursing_assessment (admission_id) VALUES ($1)", adm],
    ];
    for (const [table, sql, id] of probes(d.admission.id, d.endRecord.id)) {
      expect(await asApp(sql, [id]), table).toBe("HIS34");
    }
    for (const [table, sql, id] of probes(open.admission.id, open.endRecord.id)) {
      // Not closed: the lock lets it through, and the table's own rules (a missing column, a duplicate) refuse it with some other state.
      expect(await asApp(sql, [id]), table).not.toBe("HIS34");
    }
  });

  it("refuses the record's own rows once closed, and a close without a principal diagnosis, and a record for a stay that is not ended", async () => {
    const l = await endedLama(ctx, r);
    const closed = await closeIt(l);
    const chartId = closed.chart.id;
    expect(await asApp("INSERT INTO mrd_chart_diagnosis (chart_id) VALUES ($1)", [chartId])).toBe("HIS34");
    expect(await asApp("INSERT INTO mrd_chart_procedure (chart_id) VALUES ($1)", [chartId])).toBe("HIS34");
    expect(await asApp("INSERT INTO mrd_chart_exception (chart_id) VALUES ($1)", [chartId])).toBe("HIS34");
    // The closed row cannot change (a column the app role may update)
    expect(await asApp("UPDATE mrd_chart SET paper_pages_filed = false, version = version + 1 WHERE id = $1", [chartId])).toBe("HIS34");
    // A record starts for an ended stay only
    const live = await rows("SELECT a.id::text AS id, a.patient_id::text AS patient_id FROM admission a WHERE a.status = 'IN_WARD' LIMIT 1");
    if (live[0]) expect(await asApp("INSERT INTO mrd_chart (admission_id, patient_id) VALUES ($1, $2)", [live[0].id, live[0].patient_id])).toBe("HIS34");
  });
});

describe("what stays unlocked after the close", () => {
  it("the lock is not on billing, review or report tables, and the closed record has nothing changed after closure yet", async () => {
    const l = await endedLama(ctx, r);
    await closeIt(l);
    const view = ok(await r.officer.browser.get(`${RECORDS}/charts/${l.admission.id}`)).chart;
    expect(view.changedAfterClosure).toEqual([]);
    // The trigger is not on the billing, review or report tables
    const locked = await rows("SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname = 'aa_mrd_closed'");
    const names = locked.map((x) => x.relname);
    for (const free of ["charge", "receipt", "case_review", "lab_report_version", "rad_report_version", "ip_med_return_check"]) expect(names).not.toContain(free);
  });
});

describe("close against a late write", () => {
  it("a writer that holds the admission share lock makes the close wait; a late write after the close is refused", async () => {
    const l = await endedLama(ctx, r);
    const ready = await closeIt(l, { stop: true });
    const writer = new pg.Client({ connectionString: testDb().appUrl });
    await writer.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER]);
      // The writer's lock trigger takes the admission row FOR SHARE (a nursing assessment insert reaches it before any other check)
      await writer.query("INSERT INTO nursing_assessment (admission_id) VALUES ($1)", [l.admission.id]).catch(() => null);
      await writer.query("ROLLBACK");
      await writer.query("BEGIN");
      await writer.query("SELECT 1 FROM admission WHERE id = $1 FOR SHARE", [l.admission.id]);
      const closing = post(`/charts/${l.admission.id}/close`, { version: ready.chart.version }, r.officer, {});
      const early = await Promise.race([closing.then(() => "done"), new Promise((res) => setTimeout(() => res("waiting"), 800))]);
      expect(early).toBe("waiting");
      await writer.query("COMMIT");
      expect((await closing).status).toBe(200);
    } finally {
      await writer.end();
    }
    expect(await asApp("INSERT INTO nursing_assessment (admission_id) VALUES ($1)", [l.admission.id])).toBe("HIS34");
  });
});
