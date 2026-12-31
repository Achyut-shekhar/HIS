// The database's own guarantees for biomedical waste (migration facilities_waste, SQLSTATE HIS41), tried directly in SQL as the app role (his_app): the shapes (1 to 999 bags, 1 g to 200 kg), the date
// rule, the recorder and the voider being the signed-in person, an entry that never changes except to be voided once or handed over once, a handed-over or voided entry never changing, no DELETE,
// a handover only to an active operator whose authorisation is valid on the handover date (the last day inclusive), made now and dated today, its operator weight added once, its lines written only with
// it, the entries it takes recorded before it started, and the deferred constraint triggers that make the lines equal the sums of the entries taken. Each statement runs in a transaction that is rolled
// back (the deferred checks are made to run with SET CONSTRAINTS ALL IMMEDIATE); the people, operators, entries and the committed handover are made through the API first.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, hospitalDate } from "@his/shared/dates";
import { createClock, createTestContext, testDb } from "#test/helpers.js";
import { movableDbToday } from "#test/db-today.js";
import { flushWaiting, key, newEntry, newOperator, plantEntry, W, wasteWorld } from "#test/facilities-waste-fixtures.js";

let ctx;
let w;
let app;
let dbToday;
let today;
const FAR = "2099-12-31";
let counter = 0;
const numberOf = () => `BMW-2627-9${String(10_000 + (counter += 1) + Math.floor(Math.random() * 80_000)).slice(-5)}`;

beforeAll(async () => {
  const t0 = Date.now();
  today = hospitalDate(new Date(t0));
  dbToday = await movableDbToday();
  await dbToday.set(today);
  ctx = await createTestContext({ clock: createClock(t0) });
  w = await wasteWorld(ctx);
  app = new pg.Client({ connectionString: testDb().appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await ctx?.close();
  await dbToday?.restore();
});

/** Runs fn in a transaction as `userId`; the SQLSTATE of the failure, or null when it worked. Always rolled back. */
async function as(userId, fn) {
  await app.query("BEGIN");
  try {
    if (userId) await app.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await fn(app);
    return null;
  } catch (e) {
    return e.code ?? String(e);
  } finally {
    await app.query("ROLLBACK").catch(() => {});
  }
}
const q = (sql, params = []) => (c) => c.query(sql, params);
const nurse = () => w.nurse.user.id;
const incharge = () => w.incharge.user.id;

const insertEntry = (over = {}) => {
  const v = { unit: w.unit.id, date: "public.hospital_today()", category: "'YELLOW'", bags: 2, grams: 2500, by: w.nurse.staffId, recorded: "now()", replaces: "NULL", ...over };
  return q(`INSERT INTO fac_waste_entry (unit_id, entry_date, category, bags, grams, recorded_by_id, recorded_at, replaces_id) VALUES ($1::uuid, ${v.date}, ${v.category}, $2::int, $3::int, $4::uuid, ${v.recorded}, ${v.replaces})`, [v.unit, v.bags, v.grams, v.by]);
};
const insertHandover = (operatorId, over = {}) => {
  const v = { by: w.incharge.staffId, at: "now()", date: "public.hospital_today()", grams: "NULL", ...over };
  return q(
    `INSERT INTO fac_waste_handover (number, operator_id, handover_date, handed_over_at, handed_over_by_id, vehicle_no, collector_name, operator_grams)
     VALUES ($1, $2::uuid, ${v.date}, ${v.at}, $3::uuid, 'UK07-AB-1234', 'Ramesh Kumar', ${v.grams}) RETURNING id`,
    [numberOf(), operatorId, v.by],
  );
};
/** A whole handover of one waiting entry in one transaction: the handover, the line, the entry taken. */
const handoverOf = (operatorId, entry, { lineGrams = entry.grams, lineBags = entry.bags } = {}) => async (c) => {
  const h = (await insertHandover(operatorId)(c)).rows[0].id;
  await c.query("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, $2::fac_waste_category, $3::int, $4::int)", [h, entry.category, lineBags, lineGrams]);
  await c.query("UPDATE fac_waste_entry SET handover_id = $1::uuid WHERE id = $2::uuid", [h, entry.id]);
  return h;
};

describe("entries", () => {
  it("are recorded by the signed-in person, now, waiting, with 1 to 999 bags and 1 g to 200 kg; the date is today or yesterday (a corrected entry takes its original's date); nothing is deleted", async () => {
    expect(await as(nurse(), insertEntry())).toBeNull();
    expect(await as(nurse(), insertEntry({ date: "public.hospital_today() - 1" }))).toBeNull();
    expect(await as(nurse(), insertEntry({ date: "public.hospital_today() - 2" }))).toBe("HIS41");
    expect(await as(nurse(), insertEntry({ date: "public.hospital_today() + 1" }))).toBe("HIS41");
    expect(await as(nurse(), insertEntry({ bags: 0 }))).toBe("23514");
    expect(await as(nurse(), insertEntry({ bags: 1000 }))).toBe("23514");
    expect(await as(nurse(), insertEntry({ bags: 999 }))).toBeNull();
    expect(await as(nurse(), insertEntry({ grams: 0 }))).toBe("23514");
    expect(await as(nurse(), insertEntry({ grams: 200_001 }))).toBe("23514");
    expect(await as(nurse(), insertEntry({ grams: 200_000 }))).toBeNull();
    expect(await as(nurse(), insertEntry({ grams: 1 }))).toBeNull();
    expect(await as(nurse(), insertEntry({ by: w.nurse2.staffId }))).toBe("HIS41"); // recorded for someone else
    expect(await as(nurse(), insertEntry({ recorded: "now() - interval '1 hour'" }))).toBe("HIS41");
    expect(await as(nurse(), insertEntry({ recorded: "now() + interval '1 hour'" }))).toBe("HIS41");
    expect(await as(null, insertEntry())).toBe("HIS01"); // no user context
    const e = await newEntry(w, {});
    expect(await as(nurse(), q("DELETE FROM fac_waste_entry WHERE id = $1::uuid", [e.id]))).toBe("42501");
  });

  it("never change what was recorded; a waiting entry is voided once, by the signed-in person, with a reason of 5 to 300 characters; a voided entry never changes", async () => {
    const e = await newEntry(w, {});
    for (const col of ["category = 'RED'", "bags = 9", "grams = 9", "unit_id = '" + w.unit2.id + "'", "entry_date = public.hospital_today() - 1", "recorded_by_id = '" + w.nurse2.staffId + "'", "recorded_at = now()"]) {
      expect(await as(nurse(), q(`UPDATE fac_waste_entry SET ${col} WHERE id = $1::uuid`, [e.id])), col).toBe("42501"); // no column grant
    }
    const void_ = (by, reason, at = "now()") => q(`UPDATE fac_waste_entry SET voided_at = ${at}, voided_by_id = $2::uuid, void_reason = $3 WHERE id = $1::uuid`, [e.id, by, reason]);
    expect(await as(nurse(), void_(w.nurse2.staffId, "Wrong bags counted"))).toBe("HIS41"); // by someone else
    expect(await as(nurse(), void_(w.nurse.staffId, "no"))).toBe("23514");
    expect(await as(nurse(), void_(w.nurse.staffId, "x".repeat(301)))).toBe("22001"); // the column is 300 characters
    expect(await as(nurse(), void_(w.nurse.staffId, "Wrong bags counted", "now() - interval '1 day'"))).toBe("HIS41");
    expect(await as(nurse(), void_(w.nurse.staffId, "Wrong bags counted"))).toBeNull();
    expect(await as(nurse(), async (c) => {
      await void_(w.nurse.staffId, "Wrong bags counted")(c);
      await void_(w.nurse.staffId, "Wrong bags counted again")(c);
    })).toBe("HIS41"); // once
    expect(await as(nurse(), q("UPDATE fac_waste_entry SET handover_id = NULL WHERE id = $1::uuid", [e.id]))).toBe("HIS41"); // an update that changes nothing is not a void or a handover
  });

  it("a corrected entry replaces a voided one of the same unit and date, once; a replacement of a waiting or another unit's entry is refused", async () => {
    const e = await newEntry(w, {});
    const voidThen = (fn) => async (c) => {
      await c.query("UPDATE fac_waste_entry SET voided_at = now(), voided_by_id = $2::uuid, void_reason = 'Wrong bags counted' WHERE id = $1::uuid", [e.id, w.nurse.staffId]);
      await fn(c);
    };
    const same = `(SELECT recorded_at FROM fac_waste_entry WHERE id = '${e.id}')`; // a correction keeps the recorded time of the bags it corrects
    expect(await as(nurse(), voidThen(insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'`, recorded: same })))).toBeNull();
    expect(await as(nurse(), voidThen(insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'` })))).toBe("HIS41"); // recorded now instead
    expect(await as(nurse(), voidThen(insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'`, unit: w.unit2.id, recorded: same })))).toBe("HIS41");
    expect(await as(nurse(), voidThen(insertEntry({ replaces: `'${e.id}'`, date: "public.hospital_today() - 1", recorded: same })))).toBe("HIS41");
    expect(await as(nurse(), insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'` }))).toBe("HIS41"); // the original is not voided
    expect(await as(nurse(), voidThen(async (c) => {
      await insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'`, recorded: same })(c);
      await insertEntry({ replaces: `'${e.id}'`, date: `'${e.date}'`, recorded: same })(c);
    }))).toBe("23505"); // once
  });
});

describe("operators", () => {
  it("are added active and new; the authorisation number is unique ignoring case and outer spaces; a change bumps the version; nothing is deleted", async () => {
    const op = await newOperator(w, FAR);
    const ins = (over = {}) => {
      const v = { name: "Carrier One", no: `AUTH-${Math.random().toString(36).slice(2, 9)}`, version: 0, active: true, phone: "NULL", ...over };
      return q(`INSERT INTO fac_waste_operator (name, authorisation_no, authorised_until, version, active, phone) VALUES ($1, $2, public.hospital_today(), $3::int, $4::boolean, ${v.phone})`, [v.name, v.no, v.version, v.active]);
    };
    expect(await as(incharge(), ins())).toBeNull();
    expect(await as(incharge(), ins({ version: 1 }))).toBe("HIS41");
    expect(await as(incharge(), ins({ active: false }))).toBe("HIS41");
    expect(await as(incharge(), ins({ name: "ab" }))).toBe("23514");
    expect(await as(incharge(), ins({ no: "ab" }))).toBe("23514");
    expect(await as(incharge(), ins({ phone: "'abc'" }))).toBe("23514");
    expect(await as(incharge(), ins({ no: ` ${op.authorisationNo.toLowerCase()} ` }))).toBe("23505");
    expect(await as(incharge(), q("UPDATE fac_waste_operator SET name = 'Carrier Two' WHERE id = $1::uuid", [op.id]))).toBe("HIS41"); // no version bump
    expect(await as(incharge(), q("UPDATE fac_waste_operator SET name = 'Carrier Two', version = version + 1 WHERE id = $1::uuid", [op.id]))).toBeNull();
    expect(await as(incharge(), q("DELETE FROM fac_waste_operator WHERE id = $1::uuid", [op.id]))).toBe("42501");
  });
});

describe("handovers", () => {
  it("go to an active operator whose authorisation is valid on the handover date (its last day is valid, the day after is not), by the signed-in person, now, dated today, with no operator weight yet", async () => {
    const e = await newEntry(w, {});
    const ok = await newOperator(w, FAR);
    const lastDay = await newOperator(w, today);
    const ended = await newOperator(w, addDays(today, -1));
    const inactive = await newOperator(w, FAR);
    await w.incharge.browser.patch(`${W}/operators/${inactive.id}`, { version: 0, active: false });
    const whole = (opId, over) => async (c) => {
      await insertHandover(opId, over)(c);
    };
    expect(await as(incharge(), whole(lastDay.id))).toBeNull();
    expect(await as(incharge(), whole(ok.id))).toBeNull();
    expect(await as(incharge(), whole(ended.id))).toBe("HIS41");
    expect(await as(incharge(), whole(inactive.id))).toBe("HIS41");
    expect(await as(incharge(), whole(ok.id, { by: w.incharge2.staffId }))).toBe("HIS41"); // someone else's name
    expect(await as(incharge(), whole(ok.id, { at: "now() + interval '1 minute'" }))).toBe("HIS41"); // never in the future
    expect(await as(incharge(), whole(ok.id, { at: "now() - interval '1 minute'" }))).toBe("HIS41");
    expect(await as(incharge(), whole(ok.id, { date: "public.hospital_today() - 1" }))).toBe("HIS41");
    expect(await as(incharge(), whole(ok.id, { grams: "5000" }))).toBe("HIS41"); // the operator weight comes after
    expect(await as(null, whole(ok.id))).toBe("HIS01");
    // with its entry, a whole handover passes the deferred checks
    expect(await as(incharge(), async (c) => {
      await handoverOf(lastDay.id, { id: e.id, category: "YELLOW", bags: 2, grams: 2500 })(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    })).toBeNull();
    // and the same on the day after its last day is refused
    expect(await as(incharge(), handoverOf(ended.id, { id: e.id, category: "YELLOW", bags: 2, grams: 2500 }))).toBe("HIS41");
  });

  it("have lines equal to the sums of the entries taken (at commit: the deferred checks), at least one entry, one line per category", async () => {
    const e = await newEntry(w, {});
    const e2 = await newEntry(w, { category: "BLUE", bags: 1, weightKg: "0.5" });
    const op = await newOperator(w, FAR);
    const immediate = (fn) => async (c) => {
      await fn(c);
      await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    };
    const entry = { id: e.id, category: "YELLOW", bags: 2, grams: 2500 };
    expect(await as(incharge(), immediate(handoverOf(op.id, entry, { lineGrams: 2499 })))).toBe("HIS41");
    expect(await as(incharge(), immediate(handoverOf(op.id, entry, { lineBags: 3 })))).toBe("HIS41");
    expect(await as(incharge(), immediate(handoverOf(op.id, entry)))).toBeNull();
    expect(await as(incharge(), immediate(async (c) => {
      await insertHandover(op.id)(c);
    }))).toBe("HIS41"); // no entry
    expect(await as(incharge(), immediate(async (c) => {
      const h = await handoverOf(op.id, entry)(c);
      await c.query("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, 'RED', 1, 100)", [h]);
    }))).toBe("HIS41"); // a line for a category nothing was taken from
    expect(await as(incharge(), immediate(async (c) => {
      const h = await handoverOf(op.id, entry)(c);
      await c.query("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, 'YELLOW', 1, 100)", [h]);
    }))).toBe("23505"); // one line per category
    expect(await as(incharge(), immediate(async (c) => {
      const h = (await insertHandover(op.id)(c)).rows[0].id;
      await c.query("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, 'YELLOW', 2, 2500)", [h]);
      await c.query("UPDATE fac_waste_entry SET handover_id = $1::uuid WHERE id = ANY($2::uuid[])", [h, [e.id, e2.id]]); // an entry taken that no line counts
    }))).toBe("HIS41");
    const bad = (await as(incharge(), q("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, 'YELLOW', 0, 100)", ["00000000-0000-4000-8000-000000000000"])));
    expect(bad).toBe("HIS41"); // a line without a handover of this transaction
  });

  it("take only entries recorded before they started; a voided entry is never taken", async () => {
    const op = await newOperator(w, FAR);
    const future = await plantEntry({ unitId: w.unit.id, staffId: w.nurse.staffId, category: "WHITE", bags: 1, grams: 100, recordedAt: "now() + interval '2 minutes'" });
    expect(await as(incharge(), handoverOf(op.id, { id: future, category: "WHITE", bags: 1, grams: 100 }))).toBe("HIS41");
    const v = await newEntry(w, {});
    await w.nurse.browser.post(`${W}/entries/${v.id}/correct`, { reason: "Entered the wrong bags", category: "YELLOW", bags: 1, weightKg: "1" }, key());
    expect(await as(incharge(), handoverOf(op.id, { id: v.id, category: "YELLOW", bags: 2, grams: 2500 }))).toBe("HIS41");
  });

  it("add the operator's weight once and change nothing else; lines are written only with their handover and never change; nothing is deleted", async () => {
    await flushWaiting(w, FAR);
    const e = await newEntry(w, {});
    const op = await newOperator(w, FAR);
    const made = await w.incharge.browser.post(`${W}/handovers`, { operatorId: op.id, vehicleNo: "UK07-AB-1234", collectorName: "Ramesh Kumar" }, key());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const h = made.body.handover.id;
    expect(await as(incharge(), q("UPDATE fac_waste_handover SET operator_grams = 2600 WHERE id = $1::uuid", [h]))).toBeNull();
    expect(await as(incharge(), async (c) => {
      await c.query("UPDATE fac_waste_handover SET operator_grams = 2600 WHERE id = $1::uuid", [h]);
      await c.query("UPDATE fac_waste_handover SET operator_grams = 2700 WHERE id = $1::uuid", [h]);
    })).toBe("HIS41");
    expect(await as(incharge(), q("UPDATE fac_waste_handover SET operator_grams = 0 WHERE id = $1::uuid", [h]))).toBe("23514");
    expect(await as(incharge(), q("UPDATE fac_waste_handover SET operator_grams = NULL WHERE id = $1::uuid", [h]))).toBe("HIS41");
    for (const col of ["vehicle_no = 'UK07-ZZ-0000'", "collector_name = 'Someone Else'", "number = 'BMW-2627-000001'", "handover_date = public.hospital_today() - 1", "operator_id = '" + op.id + "'"]) {
      expect(await as(incharge(), q(`UPDATE fac_waste_handover SET ${col} WHERE id = $1::uuid`, [h])), col).toBe("42501");
    }
    expect(await as(incharge(), q("DELETE FROM fac_waste_handover WHERE id = $1::uuid", [h]))).toBe("42501");
    expect(await as(incharge(), q("UPDATE fac_waste_handover_line SET grams = 1 WHERE handover_id = $1::uuid", [h]))).toBe("42501");
    expect(await as(incharge(), q("DELETE FROM fac_waste_handover_line WHERE handover_id = $1::uuid", [h]))).toBe("42501");
    expect(await as(incharge(), q("INSERT INTO fac_waste_handover_line (handover_id, category, bags, grams) VALUES ($1::uuid, 'RED', 1, 100)", [h]))).toBe("HIS41"); // not with its own handover
    expect(await as(incharge(), q("INSERT INTO fac_waste_left_out (handover_id, entry_id, reason) VALUES ($1::uuid, $2::uuid, 'Left out later on')", [h, e.id]))).toBe("HIS41");
    expect(await as(incharge(), q("DELETE FROM fac_waste_left_out WHERE handover_id = $1::uuid", [h]))).toBe("42501");
  });

  it("a handed-over entry never changes: it is not voided, not handed over again, not given back, not deleted (as the app role too)", async () => {
    await flushWaiting(w, FAR);
    const e = await newEntry(w, {});
    const op = await newOperator(w, FAR);
    const made = await w.incharge.browser.post(`${W}/handovers`, { operatorId: op.id, vehicleNo: "UK07-AB-1234", collectorName: "Ramesh Kumar" }, key());
    expect(made.status).toBe(201);
    const h = made.body.handover.id;
    expect(await as(nurse(), q("UPDATE fac_waste_entry SET voided_at = now(), voided_by_id = $2::uuid, void_reason = 'Wrong bags counted' WHERE id = $1::uuid", [e.id, w.nurse.staffId]))).toBe("HIS41");
    expect(await as(nurse(), q("UPDATE fac_waste_entry SET handover_id = NULL WHERE id = $1::uuid", [e.id]))).toBe("HIS41");
    expect(await as(incharge(), q("UPDATE fac_waste_entry SET handover_id = $2::uuid WHERE id = $1::uuid", [e.id, h]))).toBe("HIS41");
    expect(await as(incharge(), q("UPDATE fac_waste_entry SET grams = 1 WHERE id = $1::uuid", [e.id]))).toBe("42501");
    expect(await as(incharge(), q("DELETE FROM fac_waste_entry WHERE id = $1::uuid", [e.id]))).toBe("42501");
  });
});
