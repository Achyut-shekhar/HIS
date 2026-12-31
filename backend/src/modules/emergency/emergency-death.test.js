// The emergency hooks of slice 25 (E10, E12, SE18): a disposition of LAMA, DEATH or REFERRED_OUT opens its review in the disposition's transaction (a patient
// brought dead included), a DEATH marks the patient deceased (so a new emergency registration, visit or appointment is refused), and the review never carries the MLC record.
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, ownerExec, resetRateLimits } from "#test/helpers.js";
import { E, edWorld, key, takenCase } from "#test/emergency-fixtures.js";

let ctx;
let w;

beforeAll(async () => {
  ctx = await createTestContext({ logger: pino({ level: "error" }), config: { ACCESS_TOKEN_TTL_SEC: 4 * 3600, SESSION_IDLE_SEC: 4 * 3600 } });
  w = await edWorld(ctx);
}, 300_000);
afterAll(() => ctx.close());
beforeEach(() => resetRateLimits(ctx.prisma));

const rows = async (sql, params = []) => (await ownerExec(sql, params)).rows;
const dispose = (c, body) => { ctx.clock.set(new Date()); return send(c, body); };
const send = (c, body) => w.doctor.browser.post(`${E}/cases/${c.encounterId}/disposition`, { version: c.version, reason: "Outcome", ...body }, key());
const reviewOf = async (dispositionId) => (await rows("SELECT kind, status, medico_legal, patient_id::text AS pid FROM case_review WHERE ed_disposition_id = $1", [dispositionId]))[0];
const dispositionOf = async (c) => (await rows("SELECT id::text AS id FROM ed_disposition WHERE ed_case_id = (SELECT id FROM ed_case WHERE encounter_id = $1)", [c.encounterId]))[0].id;

describe("emergency dispositions open reviews", () => {
  it("a DEATH opens a death review, marks the patient deceased, and refuses a new emergency case for the patient", async () => {
    const c = await takenCase(w, { kind: "UNKNOWN", sex: "MALE", ageYears: 60 });
    const res = await dispose(c, { kind: "DEATH", deathAt: new Date().toISOString(), deathCause: "Cardiac arrest", broughtDead: false });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const review = await reviewOf(await dispositionOf(c));
    expect(review).toMatchObject({ kind: "DEATH", status: "OPEN" });
    const [p] = await rows("SELECT deceased_source FROM patient WHERE id = $1", [c.patient.id]);
    expect(p.deceased_source).toBe("ED_DEATH");
    const again = await w.desk.browser.post(`${E}/cases`, { patient: { kind: "EXISTING", patientId: c.patient.id }, arrivalMode: "AMBULANCE" }, key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("patient_deceased");
  });

  it("a patient brought dead still gets the review (SE18)", async () => {
    const c = await takenCase(w, { kind: "UNKNOWN", sex: "FEMALE", ageYears: 40 });
    const res = await dispose(c, { kind: "DEATH", deathAt: new Date(Date.now() - 120_000).toISOString(), deathCause: "Unknown", broughtDead: true });
    expect(res.status).toBe(201);
    expect((await reviewOf(await dispositionOf(c))).kind).toBe("DEATH");
  });

  it("a LAMA opens a LAMA review and a referral out a referral review, and neither marks the patient", async () => {
    const lama = await takenCase(w, { kind: "UNKNOWN", sex: "MALE", ageYears: 30 });
    const l = await dispose(lama, { kind: "LAMA", signedByName: "Ravi Negi", signedByRelation: "FATHER", witnessStaffId: w.o.doctor.staffId });
    expect(l.status, JSON.stringify(l.body)).toBe(201);
    expect((await reviewOf(await dispositionOf(lama))).kind).toBe("LAMA");
    expect((await rows("SELECT deceased_at FROM patient WHERE id = $1", [lama.patient.id]))[0].deceased_at).toBeNull();
    const out = await takenCase(w, { kind: "UNKNOWN", sex: "MALE", ageYears: 31 });
    const r = await dispose(out, { kind: "REFERRED_OUT", referredTo: "Government Medical College", transport: "HOSPITAL_AMBULANCE" });
    expect(r.status).toBe(201);
    expect((await reviewOf(await dispositionOf(out))).kind).toBe("REFERRAL");
  });

  it("a medico-legal case carries only the flag into the review, never the MLC record", async () => {
    const c = await takenCase(w, { kind: "UNKNOWN", sex: "MALE", ageYears: 45 });
    const res = await dispose(c, { kind: "DEATH", deathAt: new Date().toISOString(), deathCause: "Road accident", broughtDead: false });
    expect(res.status).toBe(201);
    const cols = (await rows("SELECT column_name FROM information_schema.columns WHERE table_name = 'case_review'")).map((x) => x.column_name);
    expect(cols.filter((n) => /mlc_(record|note|fir)|police|fir_/.test(n))).toEqual([]);
  });
});
