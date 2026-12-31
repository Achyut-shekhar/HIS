// app_setting: known keys, checked shapes, reads with defaults, audited writes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "#platform/db/client.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { ownerClient, ownerExec, testDb } from "#test/helpers.js";
import { getCensusFirstDate, getHandoverFirstDate, getRefreshTokenRetentionDays, getRoundDueTime, getSetting, SETTING_KEYS, setSetting } from "./index.js";

let prisma;
let owner;
const set = (key, value) => withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => setSetting(tx, key, value));
const clear = () => ownerExec("DELETE FROM app_setting");

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 2 });
  owner = await ownerClient();
});
afterAll(async () => {
  await clear();
  await prisma.$disconnect();
  await owner.end();
});

describe("settings", () => {
  it("are unset until written: no census start date, 90 days of refresh tokens", async () => {
    await clear();
    expect(await getCensusFirstDate(prisma)).toBeNull();
    expect(await getRefreshTokenRetentionDays(prisma)).toBe(90);
    expect(await getSetting(prisma, SETTING_KEYS.CENSUS_FIRST_DATE)).toBeNull();
  });

  it("are written under the acting user, can be changed, and are audited without the value", async () => {
    await set(SETTING_KEYS.CENSUS_FIRST_DATE, "2026-12-19");
    expect(await getCensusFirstDate(prisma)).toBe("2026-12-19");
    await set(SETTING_KEYS.CENSUS_FIRST_DATE, "2026-12-20");
    expect(await getCensusFirstDate(prisma)).toBe("2026-12-20");
    await set(SETTING_KEYS.REFRESH_TOKEN_RETENTION_DAYS, 45);
    expect(await getRefreshTokenRetentionDays(prisma)).toBe(45);
    const { rows } = await owner.query("SELECT created_by_id::text AS by, count(*) OVER ()::int AS n FROM app_setting WHERE key = 'census_first_date'");
    expect(rows).toEqual([{ by: SYSTEM_USER_ID, n: 1 }]);
    const audit = await owner.query("SELECT action FROM audit_event WHERE table_name = 'app_setting' ORDER BY occurred_at");
    expect(audit.rows.length).toBeGreaterThanOrEqual(3);
  });

  it("round_due_time defaults to 12:00, takes HH:MM only and refuses anything else (the database CHECK)", async () => {
    await clear();
    expect(await getRoundDueTime(prisma)).toBe("12:00");
    await set(SETTING_KEYS.ROUND_DUE_TIME, "16:30");
    expect(await getRoundDueTime(prisma)).toBe("16:30");
    for (const value of ["24:00", "9:00", "12:60", "12:00:00", "noon", " 12:00"]) {
      const err = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO app_setting (key, value) VALUES ('round_due_time', ${value})`).catch((e) => e);
      expect(pgCode(err), value).toBe("23514");
    }
    await clear();
  });

  it("refuse an unknown key, a malformed value and a date that does not exist (the database CHECKs)", async () => {
    await expect(set("surprise", "1")).rejects.toThrow(/unknown setting/);
    for (const [key, value] of [["census_first_date", "19-12-2026"], ["census_first_date", "2026-02-31"], ["census_first_date", "2026-12-19 "], ["refresh_token_retention_days", "0"], ["refresh_token_retention_days", "ninety"], ["refresh_token_retention_days", "-5"], ["refresh_token_retention_days", "10000"]]) {
      const err = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO app_setting (key, value) VALUES (${key}, ${value})`).catch((e) => e);
      expect(["23514", "22008"], `${key}=${value}`).toContain(pgCode(err)); // CHECK violation, or the date cast refusing a day that does not exist
    }
    const raw = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO app_setting (key, value) VALUES ('not_a_key', '1')`).catch((e) => e);
    expect(pgCode(raw)).toBe("23514");
  });

  it("handover_first_date is off until set, takes a date that exists and refuses the rest (slice 21)", async () => {
    await clear();
    expect(await getHandoverFirstDate(prisma)).toBeNull();
    await set(SETTING_KEYS.HANDOVER_FIRST_DATE, "2026-12-20");
    expect(await getHandoverFirstDate(prisma)).toBe("2026-12-20");
    for (const value of ["20-12-2026", "2026-02-31", "2026-12-20 ", "tomorrow"]) {
      const err = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`INSERT INTO app_setting (key, value) VALUES ('handover_first_date', ${value})`).catch((e) => e);
      expect(["23514", "22008"], value).toContain(pgCode(err));
    }
    await clear();
  });

  it("the app role can change only the value of a setting, never delete one", async () => {
    expect(pgCode(await prisma.$executeRaw`DELETE FROM app_setting`.catch((e) => e))).toBe("42501");
    expect(pgCode(await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.$executeRaw`UPDATE app_setting SET key = 'census_first_date'`).catch((e) => e))).toBe("42501");
  });
});
