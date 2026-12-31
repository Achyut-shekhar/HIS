// A movable hospital date for the database, for test files whose app clock
// jumps to other days (the OPD clock and concurrency tests): the guards that
// compare with hospital_today() (a receipt only in a session of today, a call
// or finish only on the visit's day) must see the same day as the app.
//
//   const dbToday = await movableDbToday();  // before createTestContext
//   await dbToday.set("2031-04-01");         // with ctx.clock.set(...)
//   await dbToday.restore();                 // in afterAll, after ctx.close()
//
// It replaces hospital_today() in this worker's own database copy (files on
// one worker run one at a time) with one that reads a date from the table
// his_test_clock.today, falling back to the real date while none is set, and
// restore() puts the migration's definition back and drops the schema. Make
// it before the context: the app's connections then never cached a plan of
// the original. Never used on any database but a test copy.
import { ownerClient } from "./helpers.js";

/** { set(date "YYYY-MM-DD"), restore() } for the current worker's test database. */
export async function movableDbToday() {
  const owner = await ownerClient();
  const [{ db, def }] = (
    await owner.query("SELECT current_database() AS db, pg_get_functiondef('public.hospital_today()'::regprocedure) AS def")
  ).rows;
  if (!/^his_test[a-z0-9_]*$/.test(db)) {
    await owner.end();
    throw new Error(`movableDbToday: refusing to change hospital_today() in "${db}"`);
  }
  await owner.query(`
    CREATE SCHEMA his_test_clock;
    CREATE TABLE his_test_clock.today (one boolean PRIMARY KEY DEFAULT true CHECK (one), today date NOT NULL);
    GRANT USAGE ON SCHEMA his_test_clock TO his_app;
    GRANT SELECT ON his_test_clock.today TO his_app;
    CREATE OR REPLACE FUNCTION public.hospital_today() RETURNS date
      LANGUAGE sql STABLE PARALLEL SAFE
      AS $$ SELECT coalesce((SELECT t.today FROM his_test_clock.today t), public.hospital_date(now())) $$;`);
  return {
    set: async (date) => {
      await owner.query("INSERT INTO his_test_clock.today (today) VALUES ($1::date) ON CONFLICT (one) DO UPDATE SET today = EXCLUDED.today", [date]);
    },
    restore: async () => {
      try {
        await owner.query(def);
        await owner.query("DROP SCHEMA his_test_clock CASCADE");
      } finally {
        await owner.end();
      }
    },
  };
}
