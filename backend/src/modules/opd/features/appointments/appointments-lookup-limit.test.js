// The appointment search answers patients' names, UHIDs and phones, so it draws on the same per-user lookup limit as the
// patient search (slice 18, after the review): one point per search, a first page that finds nothing costs the miss extra,
// a search past the limit is 429 rate_limited, and the budget is shared, so neither search can be used to get round the other.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPatientsModule } from "#modules/patients/index.js";
import { createTestContext, loginAs, ownerClient, probeModule } from "#test/helpers.js";
import { createOpdModule } from "../../index.js";

// A window of 6 points: two misses (1 + 2 extra each) use it up; the third search is refused.
const limits = { window: { points: 6, durationSec: 600 }, day: { points: 1000, durationSec: 86_400 }, numberMissExtra: 2 };
let ctx;

beforeAll(async () => {
  ctx = await createTestContext({ modules: [createPatientsModule({ limits }), createOpdModule({ lookupLimits: limits }), probeModule] });
});
afterAll(() => ctx?.close());

const searchAppointments = (browser, q) => browser.post("/api/v1/opd/appointments/search", { q });
const searchPatients = (browser, mobile) => browser.post("/api/v1/patients/search", { by: "mobile", mobile });
async function limitedEvents(userId) {
  const owner = await ownerClient();
  try {
    return (await owner.query("SELECT detail FROM security_event WHERE kind = 'record_lookup_limited' AND user_id = $1", [userId])).rows;
  } finally {
    await owner.end();
  }
}

describe("the appointment search and the patient lookup limit", () => {
  it("counts each search, charges a miss extra, refuses past the limit, and shares the budget with the patient search", async () => {
    const { user, browser } = await loginAs(ctx, { roles: ["front_office"] });
    // Two numbers that match no appointment: 3 points each.
    expect((await searchAppointments(browser, "9000000001")).status).toBe(200);
    expect((await searchAppointments(browser, "9000000002")).status).toBe(200);
    const refused = await searchAppointments(browser, "9000000003");
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe("rate_limited");
    expect(refused.headers["retry-after"]).toMatch(/^\d+$/);
    // The same budget: the patient search is refused too.
    expect((await searchPatients(browser, "9000000004")).status).toBe(429);
    // The crossing is written once.
    expect((await limitedEvents(user.id)).length).toBe(1);
  });

  it("a patient search first uses the budget the appointment search then runs into", async () => {
    const { browser } = await loginAs(ctx, { roles: ["front_office"] });
    expect((await searchPatients(browser, "9000000011")).status).toBe(200);
    expect((await searchPatients(browser, "9000000012")).status).toBe(200);
    expect((await searchAppointments(browser, "9000000013")).status).toBe(429);
  });
});
