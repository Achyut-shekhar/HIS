// Slice 32 (facilities) probe regressions, one describe per finding:
//   FC-M1  the breakdown's future checks run on the real clock (a default start or repair time is the app's instant, read after BEGIN)
//   FC-M2  fac_request_guard keeps the reopen count, the priority and the recorded work on every state change
//   FC-M3  a request keeps the limit it was raised under, even when a limit change began before the raise
//   FC-M4  a failed calibration makes the calibration due until a later PASS
//   FC-M5  a back-dated breakdown never starts before the asset's last repair
//   FC-P1  the asset page lists only the requests the caller may read
//   FC-P2  the shared sign-off rule and the HIS41 guard agree on who did an earlier round of the work
//   FC-V1  a start before the last repair and a repair before the start answer different reasons
//   FC-V2  a failed calibration is due at once but shows no valid-until date
//   FC-V3  cancelling a request cannot write the recorded work
//   FC-V4  a JPEG APP0 segment and a long WebP ANIM chunk carry nothing
//   FC-P3  the photo cleaner refuses malformed files and what hides in kept parts
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { hospitalMonth } from "@his/shared/facilities-rules";
import { PROBLEM } from "@his/shared/problems";
import { createTestContext, loginAs, resetRateLimits, testDb } from "#test/helpers.js";
import { staffIdOf } from "#test/roster-fixtures.js";
import { F, key, newAsset, newMachine } from "#test/facilities-asset-fixtures.js";
import { act, assign, doneRequest, newRequest, plant, requestWorld } from "#test/facilities-request-fixtures.js";
import { GPS, jpeg, png, pngChunk } from "#test/facilities-photo-fixtures.js";
import { cleanPhoto, PhotoRefused } from "#modules/facilities/features/requests/photo-clean.js";

const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const description = "The compressor stopped and the alarm sounds";

// One context for every database finding. Its clock is frozen by set() (as the other facilities tests do) or, after live(), moves like production's `() => new Date()`.
let frozen = new Date();
const clock = {
  now: () => (frozen ? new Date(frozen) : new Date()),
  set: (v) => {
    frozen = new Date(v);
  },
  advance: (ms) => {
    frozen = new Date(clock.now().getTime() + ms);
  },
  live: () => {
    frozen = null;
  },
};
let ctx;
let w; // the request world (a superset of the asset world)
let app;
const today = () => hospitalDate(clock.now());

beforeAll(async () => {
  ctx = await createTestContext({ clock, config: { ACCESS_TOKEN_TTL_SEC: 90 * 86400, SESSION_IDLE_SEC: 90 * 86400 } });
  w = await requestWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 240_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
});
beforeEach(async () => {
  clock.set(Date.now());
  await resetRateLimits(ctx.prisma);
});

// ---- FC-M1: the real clock
describe("FC-M1: breakdown times that default to the app clock, on a real clock", () => {
  beforeEach(() => clock.live());

  it("logs a breakdown with the start left empty (now), every time", async () => {
    for (let i = 0; i < 3; i += 1) {
      const a = await newAsset(w);
      const res = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description }, key());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.asset.status).toBe("OUT_OF_SERVICE");
    }
  });

  it("puts an asset back in service with the repair time left empty (now)", async () => {
    const a = await newAsset(w);
    const opened = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description, startedAt: iso(Date.now() - 60_000) }, key());
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const res = await w.engineer.browser.post(`${F}/breakdowns/${opened.body.breakdown.id}/back-in-service`, { actionTaken: "Replaced the compressor and tested it", doneByKind: "VENDOR", vendorName: "Service Co" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.asset.status).toBe("IN_SERVICE");
  });

  it("records a FAIL calibration, which opens the breakdown (FA8)", async () => {
    const a = await newAsset(w);
    const res = await w.engineer.browser.post(`${F}/assets/${a.id}/calibrations`, { doneOn: hospitalDate(new Date()), agency: "Cal Lab", certificateNo: "C-1", result: "FAIL" }, key());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.breakdown?.status).toBe("OPEN");
    expect(res.body.asset.status).toBe("OUT_OF_SERVICE");
  });
});

// ---- the other findings
describe("facilities probe regressions", () => {
  /** Runs sql in a transaction as `userId`; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
  async function as(userId, sql, params) {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await app.query(sql, params);
      return null;
    } catch (e) {
      return e.code ?? String(e);
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
  }
  const reopenCount = async (id) => (await app.query("SELECT reopen_count FROM fac_request WHERE id = $1::uuid", [id])).rows[0].reopen_count;

  describe("FC-M2: a state change keeps the reopen count and the recorded work", () => {
    it("nobody resets the reopen count on start, work done, sign-off or cancel; the signer does not rewrite the action taken or the priority", async () => {
      const r = await doneRequest(w);
      await act(w.raiser, r.id, "sign-off", { outcome: "NOT_FIXED", reason: "Still leaking at the joint below" });
      expect(await reopenCount(r.id)).toBe(1);
      const got = {};
      got.start = await as(w.technician.user.id, "UPDATE fac_request SET state = 'IN_PROGRESS', started_at = now(), reopen_count = 0, version = version + 1 WHERE id = $1::uuid", [r.id]);
      got.cancel = await as(w.manager.user.id, "UPDATE fac_request SET state = 'CANCELLED', closed_at = now(), closed_by_id = $2::uuid, reopen_count = 0, version = version + 1 WHERE id = $1::uuid", [r.id, w.manager.staffId]);
      await act(w.technician, r.id, "start");
      got.done = await as(
        w.technician.user.id,
        "UPDATE fac_request SET state = 'DONE', done_at = now(), done_by_id = $2::uuid, action_taken = 'Replaced the joint and tested it', reopen_count = 0, version = version + 1 WHERE id = $1::uuid",
        [r.id, w.technician.staffId],
      );
      await act(w.technician, r.id, "done", { actionTaken: "Replaced the joint and tested it" });
      got.signOff = await as(w.raiser.user.id, "UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = $2::uuid, reopen_count = 0, version = version + 1 WHERE id = $1::uuid", [r.id, w.raiser.staffId]);
      got.signOffRewritesWork = await as(
        w.raiser.user.id,
        "UPDATE fac_request SET state = 'CLOSED', closed_at = now(), closed_by_id = $2::uuid, action_taken = 'Nothing was done about it at all', version = version + 1 WHERE id = $1::uuid",
        [r.id, w.raiser.staffId],
      );
      got.notFixedChangesPriority = await as(
        w.raiser.user.id,
        `UPDATE fac_request SET state = 'ASSIGNED', assigned_at = now(), started_at = NULL, reopen_count = reopen_count + 1, done_at = NULL, done_by_id = NULL, action_taken = NULL,
                parts_note = NULL, priority = 'LOW', version = version + 1 WHERE id = $1::uuid`,
        [r.id],
      );
      expect(got).toEqual({ start: "HIS41", cancel: "HIS41", done: "HIS41", signOff: "HIS41", signOffRewritesWork: "HIS41", notFixedChangesPriority: "HIS41" });
      expect(await reopenCount(r.id)).toBe(1);
    });
  });

  describe("FC-M3: a request keeps the limit it was raised under", () => {
    const lowLimit = async () => (await w.manager.browser.get(`${F}/limits`)).body.limits.find((l) => l.priority === "LOW");
    it("a limit change that began before a raise but locked after it does not move the request's due times", async () => {
      const change = new pg.Client({ connectionString: testDb().appUrl });
      await change.connect();
      const before = await lowLimit();
      try {
        await change.query("BEGIN");
        await change.query("SELECT set_config('app.user_id', $1, true)", [w.manager.user.id]);
        await change.query("SELECT now()");
        await new Promise((resolve) => setTimeout(resolve, 30));
        const raised = await newRequest(w, { priority: "LOW" });
        expect(raised.limits.assignWithinMinutes).toBe(before.assignWithinMinutes);
        let refused = null;
        try {
          await change.query("SELECT set_config('lock_timeout', '5s', true)");
          await change.query("SELECT version FROM fac_priority_limit WHERE priority = 'LOW' FOR UPDATE");
          await change.query("INSERT INTO fac_priority_limit_history (priority, assign_within_minutes, done_within_minutes, reason) VALUES ('LOW', $1::int, $2::int, 'Shorter cover for the probe')", [
            before.assignWithinMinutes - 1,
            before.doneWithinMinutes,
          ]);
          await change.query("UPDATE fac_priority_limit SET assign_within_minutes = $1::int, version = version + 1 WHERE priority = 'LOW'", [before.assignWithinMinutes - 1]);
          await change.query("COMMIT");
        } catch (e) {
          refused = e.code;
          await change.query("ROLLBACK");
        }
        expect(refused).toBe("HIS41");
        const later = (await w.raiser.browser.get(`${F}/requests/${raised.id}`)).body.request;
        expect(later.limits).toEqual(raised.limits);
      } finally {
        await change.query("ROLLBACK").catch(() => {});
        await change.end();
        const now = await lowLimit();
        if (now.assignWithinMinutes !== before.assignWithinMinutes || now.doneWithinMinutes !== before.doneWithinMinutes) {
          const back = await w.manager.browser.put(`${F}/limits/LOW`, { assignWithinMinutes: before.assignWithinMinutes, doneWithinMinutes: before.doneWithinMinutes, reason: "Restoring the starting values", version: now.version });
          expect(back.status).toBe(200);
        }
      }
    });
  });

  describe("FC-M4: a failed calibration makes the calibration due", () => {
    const cal = (assetId, result) =>
      w.engineer.browser.post(`${F}/assets/${assetId}/calibrations`, { doneOn: today(), agency: "NABL Lab", certificateNo: `C-${randomUUID().slice(0, 8)}`, result }, key());
    it("after PASS then FAIL, the asset is not shown as calibrated, and stays flagged after it is back in service", async () => {
      const a = await newAsset(w, { calibrationEveryMonths: 12 });
      expect((await cal(a.id, "PASS")).status).toBe(201);
      clock.set(Date.now());
      const fail = await cal(a.id, "FAIL");
      expect(fail.status, JSON.stringify(fail.body)).toBe(201);
      expect(fail.body.asset.calibrationDueOn <= today(), `due ${fail.body.asset.calibrationDueOn} after a FAIL on ${today()}`).toBe(true);
      clock.set(Date.now());
      const back = await w.engineer.browser.post(`${F}/breakdowns/${fail.body.breakdown.id}/back-in-service`, { actionTaken: "Replaced the flow sensor and tested it", doneByKind: "VENDOR", vendorName: "Service Co" });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body.asset.status).toBe("IN_SERVICE");
      expect(back.body.asset.flags.some((f) => f === "CALIBRATION_OVERDUE" || f === "CALIBRATION_DUE_SOON"), JSON.stringify(back.body.asset.flags)).toBe(true);
    });
  });

  describe("FC-M5: a back-dated breakdown does not overlap the asset's previous one", () => {
    it("refuses a start before the asset's last repair", async () => {
      const t0 = clock.now().getTime();
      const a = await newAsset(w);
      const first = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description, startedAt: iso(t0 - 10 * HOUR) }, key());
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const back = await w.engineer.browser.post(`${F}/breakdowns/${first.body.breakdown.id}/back-in-service`, {
        repairedAt: iso(t0 - 2 * HOUR),
        actionTaken: "Replaced the compressor and tested it",
        doneByKind: "VENDOR",
        vendorName: "Service Co",
      });
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      const second = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description, startedAt: iso(t0 - 5 * HOUR) }, key());
      const report = (await w.engineer.browser.get(`${F}/downtime/report?month=${hospitalMonth(new Date(t0))}&kind=BIOMEDICAL`)).body;
      const row = report.assets?.find((x) => x.asset.id === a.id);
      expect(second.status, `second breakdown answered ${second.status}; the report counts ${row?.downtimeMinutes} minutes down for ${row?.breakdowns} breakdowns`).toBe(422);
      // The database says the same when the service is bypassed.
      const sql = await as(w.engineer.user.id, "INSERT INTO fac_breakdown (asset_id, started_at, description) VALUES ($1::uuid, now() - interval '5 hours', 'overlap')", [a.id]);
      expect(sql).toBe("HIS41");
    });
  });

  describe("FC-P1: the asset page and the reach of requests", () => {
    it("the radiology desk reads an imaging asset's page but not the requests raised on it; a reader of requests still sees them", async () => {
      const asset = await newAsset(w);
      const machine = await newMachine(w);
      expect((await w.engineer.browser.put(`${F}/assets/${asset.id}/radiology-machine`, { machineId: machine.id })).status).toBe(200);
      const text = `Probe ${randomUUID().slice(0, 8)}: the tube head rattles when it moves`;
      const r = await newRequest(w, { assetId: asset.id, category: "BIOMEDICAL", description: text, place: "X-ray room 2" });
      expect((await w.desk.browser.get(`${F}/requests/${r.id}`)).status).toBe(404);
      const desk = await w.desk.browser.get(`${F}/assets/${asset.id}`);
      expect(desk.status).toBe(200);
      expect(desk.body.asset.requests.map((x) => x.id)).not.toContain(r.id);
      expect(JSON.stringify(desk.body)).not.toContain(text);
      expect(JSON.stringify(desk.body)).not.toContain(w.raiser.staffId);
      const engineer = await w.engineer.browser.get(`${F}/assets/${asset.id}`);
      expect(engineer.body.asset.requests.map((x) => x.id)).toContain(r.id);
    });
  });

  describe("FC-P2: an engineer who did an earlier round of the work", () => {
    it("is not offered close without sign-off and is refused with sign_off_not_allowed (403), as the database refuses it", async () => {
      const R = `${F}/requests`;
      const e2 = await loginAs(ctx, { roles: ["biomedical_engineer"] });
      e2.staffId = await staffIdOf(e2.user.id);
      const r = await newRequest(w, { category: "BIOMEDICAL", description: "The infusion pump alarms for no reason" });
      await act(e2, r.id, "assign", { assigneeId: w.engineer.staffId, priority: "NORMAL" });
      await act(w.engineer, r.id, "start");
      await act(w.engineer, r.id, "done", { actionTaken: "Cleaned the sensor and tested the alarm" });
      await act(w.raiser, r.id, "sign-off", { outcome: "NOT_FIXED", reason: "It still alarms every hour at night" });
      await act(e2, r.id, "reassign", { assigneeId: e2.staffId, reason: "Taking it over myself for a second look" });
      await act(e2, r.id, "start");
      await act(e2, r.id, "done", { actionTaken: "Replaced the pressure sensor and tested" });
      await plant(r.id, { done_at: "now() - interval '73 hours'" });
      const seen = (await w.engineer.browser.get(`${R}/${r.id}`)).body.request;
      expect(seen.youCan.closeWithoutSignOff).toBe(false);
      const res = await w.engineer.browser.post(`${R}/${r.id}/close`, { note: "Nobody signed it off" });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe(PROBLEM.SIGN_OFF_NOT_ALLOWED);
      expect((await w.engineer.browser.get(`${R}/${r.id}`)).body.request.state).toBe("DONE");
    });
  });
});

// ---- FC-P3: the photo cleaner (pure)
describe("FC-P3 nothing hides in what the cleaner keeps", () => {
  const cleaned = (bytes) => {
    try {
      return cleanPhoto(bytes).bytes;
    } catch (e) {
      if (e instanceof PhotoRefused) return null;
      throw e;
    }
  };
  const jpegSegment = (marker, data) => {
    const b = Buffer.alloc(4 + data.length);
    b[0] = 0xff;
    b[1] = marker;
    b.writeUInt16BE(data.length + 2, 2);
    data.copy(b, 4);
    return b;
  };
  const webpChunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const riff = (chunks) => {
    const body = Buffer.concat([Buffer.from("WEBP", "latin1"), ...chunks]);
    const head = Buffer.alloc(8);
    head.write("RIFF", 0, "latin1");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  const vp8l = webpChunk("VP8L", Buffer.from([0x2f, 0, 0, 0, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0x00]));

  it.each([0x02, 0x4f, 0xbf, 0xc8, 0xf0, 0xf7, 0xfd])("a JPEG segment of the reserved marker %i carrying a GPS position is refused or dropped", (marker) => {
    const out = cleaned(jpeg([jpegSegment(marker, GPS)]));
    expect(out === null || !out.includes(GPS)).toBe(true);
  });
  it("a PNG pHYs chunk (9 bytes by the PNG spec) of another length carrying a GPS position is refused or dropped", () => {
    const out = cleaned(png([pngChunk("pHYs", GPS)]));
    expect(out === null || !out.includes(GPS)).toBe(true);
  });
  it("an EXIF chunk with a GPS position inside a WebP animation frame is refused or dropped", () => {
    const vp8x = webpChunk("VP8X", Buffer.from([0x02 | 0x08, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const anim = webpChunk("ANIM", Buffer.alloc(6));
    const frame = webpChunk("ANMF", Buffer.concat([Buffer.alloc(16), webpChunk("EXIF", GPS), vp8l]));
    const out = cleaned(riff([vp8x, anim, frame]));
    expect(out === null || !out.includes(GPS)).toBe(true);
  });
  it("FC-V4: a JPEG APP0 segment carrying a GPS position is refused or dropped", () => {
    const app0 = jpegSegment(0xe0, Buffer.concat([Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"), GPS]));
    const out = cleaned(jpeg([app0]));
    expect(out === null || !out.includes(GPS)).toBe(true);
  });
  it("FC-V4: a WebP ANIM chunk longer than 6 bytes carrying a GPS position is refused or dropped", () => {
    const vp8x = webpChunk("VP8X", Buffer.from([0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const anim = webpChunk("ANIM", Buffer.concat([Buffer.alloc(6), GPS]));
    const frame = webpChunk("ANMF", Buffer.concat([Buffer.alloc(16), vp8l]));
    const out = cleaned(riff([vp8x, anim, frame]));
    expect(out === null || !out.includes(GPS)).toBe(true);
  });
  it("a clean JPEG, PNG and still WebP are still accepted", () => {
    expect(cleaned(jpeg())).not.toBeNull();
    expect(cleaned(png())).not.toBeNull();
    expect(cleaned(riff([vp8l]))).not.toBeNull();
  });
});

describe("FC-V1 to FC-V3: reasons, a failed calibration and a cancel", () => {
  async function as(userId, sql, params) {
    await app.query("BEGIN");
    try {
      await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
      await app.query(sql, params);
      return null;
    } catch (e) {
      return e.code ?? String(e);
    } finally {
      await app.query("ROLLBACK").catch(() => {});
    }
  }
  it("FC-V1: a start before the last repair and a repair before the start answer different reasons", async () => {
    const t0 = clock.now().getTime();
    const a = await newAsset(w);
    const first = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description, startedAt: iso(t0 - 10 * HOUR) }, key());
    expect(first.status).toBe(201);
    const repair = { actionTaken: "Replaced the compressor and tested it", doneByKind: "VENDOR", vendorName: "Service Co" };
    const early = await w.engineer.browser.post(`${F}/breakdowns/${first.body.breakdown.id}/back-in-service`, { ...repair, repairedAt: iso(t0 - 11 * HOUR) });
    expect(early.status).toBe(422);
    expect(early.body.reason).toBe("BEFORE_START");
    const back = await w.engineer.browser.post(`${F}/breakdowns/${first.body.breakdown.id}/back-in-service`, { ...repair, repairedAt: iso(t0 - 2 * HOUR) });
    expect(back.status).toBe(200);
    const overlap = await w.engineer.browser.post(`${F}/assets/${a.id}/breakdowns`, { description, startedAt: iso(t0 - 5 * HOUR) }, key());
    expect(overlap.status).toBe(422);
    expect(overlap.body.reason).toBe("BEFORE_LAST_REPAIR");
  });

  it("FC-V2: PASS then FAIL: no valid-until date is shown, and the calibration is due", async () => {
    const doneOn = addDays(hospitalDate(clock.now()), -2);
    const a = await newAsset(w, { calibrationEveryMonths: 12 });
    const cal = (result) => w.engineer.browser.post(`${F}/assets/${a.id}/calibrations`, { doneOn, agency: "NABL Lab", certificateNo: `C-${randomUUID().slice(0, 8)}`, result }, key());
    expect((await cal("PASS")).status).toBe(201);
    const fail = await cal("FAIL");
    expect(fail.status).toBe(201);
    expect(fail.body.asset.calibrationDueOn <= doneOn).toBe(true);
    expect(fail.body.asset.calibrationValidUntil).toBeNull();
    const detail = await w.engineer.browser.get(`${F}/assets/${a.id}`);
    expect(detail.body.asset.calibrationValidUntil).toBeNull();
    expect(detail.body.asset.calibrationDueOn).toBe(doneOn);
  });

  it("FC-V3: cancelling an in-progress request cannot record work done, by whom and when", async () => {
    const r = await newRequest(w);
    await assign(w, r);
    await act(w.technician, r.id, "start");
    const got = await as(
      w.manager.user.id,
      `UPDATE fac_request SET state = 'CANCELLED', closed_at = now(), closed_by_id = $2::uuid, action_taken = 'Replaced the washer and tested the tap', done_by_id = $3::uuid, done_at = now(), version = version + 1 WHERE id = $1::uuid`,
      [r.id, w.manager.staffId, w.technician.staffId],
    );
    expect(got).toBe("HIS41");
  });
});
