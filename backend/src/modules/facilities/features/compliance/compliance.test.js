// Licences, statutory duties, the calendar, alerts, my items, counts and the pickers (slice 33, spec E4 to E6) through the API as the admin head, an owner, another holder of the work permission who
// owns nothing, someone with no role and the quality team. Dates are relative to today (never a date the code compares with the clock inside ten minutes of midnight: licence terms and duties
// are 2 or more days from today, a done date is 2 or more days back), except the month's-end and 29 February cases, which use fixed dates in the past. Each test makes its own licences and
// duties (names of their own) and never asserts on a whole list.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@his/shared/dates";
import { calendarItems, nextDueOn } from "@his/shared/facilities-compliance-rules";
import { asSystem, createTestContext, ownerExec } from "#test/helpers.js";
import { complianceWorld, F, key, newDuty, newLicence, rnd, termBody, today } from "#test/facilities-compliance-fixtures.js";
import { expiredLicencesOn, overdueDutiesOn } from "../../index.js";

let ctx;
let w;
beforeAll(async () => {
  ctx = await createTestContext();
  w = await complianceWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

const T = () => today();
const post = (who, path, body, withKey = false) => who.browser.post(`${F}${path}`, body, withKey ? key() : undefined);
const termIn = (from, until, over = {}) => termBody({ validFrom: from, validUntil: until, ...over });
const searchByName = async (who, q, extra = {}) => (await who.browser.post(`${F}/licences/search`, { q, ...extra })).body.licences;
const codeOf = (res) => [res.status, res.body.code];

describe("adding a licence", () => {
  it("is for the admin head; a licence with its first term has the standing, the flags and the days of its term", async () => {
    const name = `Pollution consent ${rnd()}`;
    const lic = await newLicence(w, { kind: "POLLUTION_CONTROL", name, renewalLeadDays: 60, firstTerm: termIn(addDays(T(), -300), addDays(T(), 20)) });
    expect(lic).toMatchObject({ name, kind: "POLLUTION_CONTROL", state: "ACTIVE", standing: "CURRENT", leadDays: 60, daysToExpiry: 20, hasOpenRenewal: false, owner: { id: w.owner.staffId } });
    expect(lic.flags).toEqual(["EXPIRING_30", "RENEWAL_DUE"]);
    expect(lic.terms).toHaveLength(1);
    expect(lic.currentTerm.current).toBe(true);
    expect(lic.youCan).toMatchObject({ edit: true, changeOwner: true, startRenewal: true, recordTerm: true, abandonRenewal: false, surrender: true });
    for (const who of [w.owner, w.other, w.plain, w.quality]) {
      expect((await post(who, "/licences", { kind: "OTHER", name: "Not allowed", authority: "Nobody" }, true)).status).toBe(403);
    }
  });

  it("answers a repeated Idempotency-Key with the first answer, and refuses an owner who may not own or does not exist", async () => {
    const k = key();
    const body = { kind: "TRADE", name: `Trade ${rnd()}`, authority: "Municipal corporation", ownerId: w.owner.staffId };
    const a = await w.admin.browser.post(`${F}/licences`, body, k);
    const b = await w.admin.browser.post(`${F}/licences`, body, k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(b.body.licence.id).toBe(a.body.licence.id);
    const noPerm = await post(w.admin, "/licences", { ...body, name: `Trade ${rnd()}`, ownerId: w.plain.staffId }, true);
    expect(codeOf(noPerm)).toEqual([422, "owner_not_allowed"]);
    const unknown = await post(w.admin, "/licences", { ...body, name: `Trade ${rnd()}`, ownerId: "11111111-1111-4111-8111-111111111111" }, true);
    expect(unknown.status).toBe(404);
    expect((await post(w.admin, "/licences", { ...body, name: `Trade ${rnd()}`, unitId: "11111111-1111-4111-8111-111111111111" }, true)).status).toBe(404);
  });

  it("refuses a term that ends before it starts, a no-expiry term with no reason, and an unknown field", async () => {
    const base = { kind: "OTHER", name: `Other ${rnd()}`, authority: "Some authority" };
    expect((await post(w.admin, "/licences", { ...base, firstTerm: termIn("2025-05-01", "2025-04-01") }, true)).status).toBe(422);
    expect((await post(w.admin, "/licences", { ...base, firstTerm: termBody({ validFrom: "2025-05-01", validUntil: null }) }, true)).status).toBe(422);
    expect((await post(w.admin, "/licences", { ...base, state: "SURRENDERED" }, true)).status).toBe(422);
  });

  it("links an asset of the register (when there is one), and refuses an unknown one", async () => {
    const found = (await ownerExec("SELECT id::text AS id FROM fac_asset WHERE status <> 'RETIRED' LIMIT 1")).rows[0];
    if (found) {
      const lic = await newLicence(w, { kind: "RADIATION", name: `Radiation ${rnd()}`, assetId: found.id });
      expect(lic.asset.id).toBe(found.id);
      const picked = await post(w.admin, "/compliance/lookups/assets", { q: lic.asset.name.slice(0, 3) });
      expect(picked.status).toBe(200);
      expect(picked.body.assets.length).toBeLessThanOrEqual(50);
    }
    expect((await post(w.admin, "/licences", { kind: "OTHER", name: `Asset ${rnd()}`, authority: "Some authority", assetId: "11111111-1111-4111-8111-111111111111" }, true)).status).toBe(404);
    expect((await post(w.owner, "/compliance/lookups/assets", { q: "abc" })).status).toBe(403);
  });
});

describe("the flags and the lists", () => {
  it("search shows each flag from the shared rules; the flag, kind and owner filters; every page of the paging", async () => {
    const tag = rnd();
    await newLicence(w, { name: `Seven ${tag}`, renewalLeadDays: 30, firstTerm: termIn(addDays(T(), -200), addDays(T(), 5)) });
    await newLicence(w, { name: `Thirty ${tag}`, firstTerm: termIn(addDays(T(), -200), addDays(T(), 25)) });
    await newLicence(w, { name: `Lead ${tag}`, renewalLeadDays: 90, firstTerm: termIn(addDays(T(), -200), addDays(T(), 80)) });
    await newLicence(w, { name: `Expired ${tag}`, kind: "DRUG", firstTerm: termIn(addDays(T(), -400), addDays(T(), -3)) });
    await newLicence(w, { name: `Forever ${tag}`, firstTerm: termBody({ validFrom: "2015-01-01", validUntil: null, noExpiryReason: "Registered for life" }) });
    await newLicence(w, { name: `Nothing ${tag}` });
    const got = Object.fromEntries((await searchByName(w.admin, tag)).map((l) => [l.name.split(" ")[0], l]));
    expect(got.Seven.flags).toEqual(["EXPIRING_7", "RENEWAL_DUE"]);
    expect(got.Thirty.flags).toEqual(["EXPIRING_30", "RENEWAL_DUE"]);
    expect(got.Lead.flags).toEqual(["RENEWAL_DUE"]);
    expect(got.Expired).toMatchObject({ standing: "EXPIRED", daysExpired: 3, currentTerm: null, flags: ["EXPIRED"] });
    expect(got.Expired.lastTerm.validUntil).toBe(addDays(T(), -3));
    expect(got.Forever.flags).toEqual(["NO_EXPIRY"]);
    expect(got.Nothing).toMatchObject({ standing: "NO_TERM", flags: [], currentTerm: null });
    expect((await searchByName(w.admin, tag, { flag: "EXPIRED" })).map((l) => l.name)).toEqual([`Expired ${tag}`]);
    expect((await searchByName(w.admin, tag, { kind: "DRUG" })).map((l) => l.id)).toEqual([got.Expired.id]);
    expect((await searchByName(w.admin, tag, { ownerId: w.admin.staffId })).length).toBe(0);
    const names = [];
    let cursor;
    for (let i = 0; i < 10; i += 1) {
      const page = await w.admin.browser.post(`${F}/licences/search`, { q: tag, ...(cursor ? { cursor } : {}) });
      names.push(...page.body.licences.map((l) => l.name));
      cursor = page.body.nextCursor;
      if (!cursor) break;
    }
    expect(names).toHaveLength(6);
    expect((await w.admin.browser.post(`${F}/licences/search`, { cursor: "not-a-cursor" })).status).toBe(422);
  });

  it("the Expired list names the expired licences longest first, and is for readers only", async () => {
    const tag = rnd();
    const old = await newLicence(w, { name: `Old ${tag}`, firstTerm: termIn(addDays(T(), -900), addDays(T(), -40)) });
    const recent = await newLicence(w, { name: `Recent ${tag}`, firstTerm: termIn(addDays(T(), -900), addDays(T(), -2)) });
    const res = await w.quality.browser.get(`${F}/licences/expired`);
    expect(res.status).toBe(200);
    const mine = res.body.licences.filter((l) => l.name.endsWith(tag));
    expect(mine.map((l) => [l.id, l.daysSince])).toEqual([[old.id, 40], [recent.id, 2]]);
    expect(mine[0]).toMatchObject({ expiredOn: addDays(T(), -40), owner: { id: w.owner.staffId } });
    expect((await w.plain.browser.get(`${F}/licences/expired`)).status).toBe(403);
  });

  it("a licence is open to its owner with the work permission, to readers, and to nobody else", async () => {
    const lic = await newLicence(w, { name: `Own ${rnd()}`, ownerId: w.owner.staffId });
    expect((await w.owner.browser.get(`${F}/licences/${lic.id}`)).status).toBe(200);
    expect((await w.quality.browser.get(`${F}/licences/${lic.id}`)).status).toBe(200);
    expect((await w.plain.browser.get(`${F}/licences/${lic.id}`)).status).toBe(403);
    expect((await w.owner.browser.get(`${F}/licences/11111111-1111-4111-8111-111111111111`)).status).toBe(404);
    expect((await w.plain.browser.post(`${F}/licences/search`, {})).status).toBe(403);
  });
});

describe("a renewal", () => {
  it("is started by the owner or the admin head with the application, never by another holder of the work permission, and not twice", async () => {
    const lic = await newLicence(w, { firstTerm: termIn(addDays(T(), -300), addDays(T(), 40)) });
    const body = { appliedOn: addDays(T(), -2), applicationRef: `APP-${rnd()}`, note: "Documents filed" };
    const other = await post(w.other, `/licences/${lic.id}/renewals`, body, true);
    expect(codeOf(other)).toEqual([403, "not_owner"]);
    expect((await post(w.plain, `/licences/${lic.id}/renewals`, body, true)).status).toBe(403);
    expect((await post(w.owner, `/licences/${lic.id}/renewals`, { ...body, appliedOn: addDays(T(), 3) }, true)).status).toBe(422);
    const ok = await post(w.owner, `/licences/${lic.id}/renewals`, body, true);
    expect(ok.status).toBe(201);
    expect(ok.body.licence.hasOpenRenewal).toBe(true);
    expect(ok.body.licence.flags).toContain("RENEWAL_STARTED");
    expect(ok.body.licence.renewals[0]).toMatchObject({ status: "OPEN", applicationRef: body.applicationRef });
    const again = await post(w.admin, `/licences/${lic.id}/renewals`, { ...body, applicationRef: `APP-${rnd()}` }, true);
    expect(codeOf(again)).toEqual([409, "renewal_open"]);
    expect(again.body.renewalId).toBe(ok.body.licence.renewals[0].id);
  });

  it("two renewals started at once leave one open and refuse the others", async () => {
    const lic = await newLicence(w, { firstTerm: termIn(addDays(T(), -300), addDays(T(), 40)) });
    const mk = (who) => post(who, `/licences/${lic.id}/renewals`, { appliedOn: addDays(T(), -1), applicationRef: `APP-${rnd()}` }, true);
    const results = await Promise.all([mk(w.owner), mk(w.admin), mk(w.owner)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.code === "renewal_open")).toBe(true);
    const open = (await ownerExec("SELECT count(*)::int AS n FROM fac_licence_renewal WHERE licence_id = $1::uuid AND status = 'OPEN'", [lic.id])).rows[0].n;
    expect(open).toBe(1);
  });

  it("recording the renewed term closes the renewal in the same transaction; the later term ends the old one's flags", async () => {
    const lic = await newLicence(w, { firstTerm: termIn(addDays(T(), -300), addDays(T(), 10)) });
    await post(w.owner, `/licences/${lic.id}/renewals`, { appliedOn: addDays(T(), -3), applicationRef: `APP-${rnd()}` }, true);
    const next = termIn(addDays(T(), 11), addDays(T(), 11 + 365), { licenceNumber: `L-NEW-${rnd()}` });
    const done = await post(w.owner, `/licences/${lic.id}/terms`, next, true);
    expect(done.status).toBe(201);
    expect(done.body.licence.hasOpenRenewal).toBe(false);
    expect(done.body.licence.renewals[0]).toMatchObject({ status: "RENEWED", termId: done.body.licence.terms[0].id });
    expect(done.body.licence.terms[0].licenceNumber).toBe(next.licenceNumber);
    expect(done.body.licence.flags).not.toContain("RENEWAL_STARTED");
    expect(done.body.licence.flags).not.toContain("EXPIRING_30");
    expect(done.body.licence.standing).toBe("CURRENT");
  });

  it("a term that overlaps another of the licence is refused (409 term_overlaps); one starting the day after is allowed; a no-expiry term blocks later ones", async () => {
    const lic = await newLicence(w, { firstTerm: termIn("2024-01-01", "2024-12-31") });
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/terms`, termIn("2024-12-31", "2025-12-31"), true))).toEqual([409, "term_overlaps"]);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/terms`, termIn("2023-06-01", "2024-01-01"), true))).toEqual([409, "term_overlaps"]);
    expect((await post(w.admin, `/licences/${lic.id}/terms`, termIn("2025-01-01", "2025-12-31"), true)).status).toBe(201);
    expect((await post(w.admin, `/licences/${lic.id}/terms`, termBody({ validFrom: "2026-01-01", validUntil: null, noExpiryReason: "Now permanent" }), true)).status).toBe(201);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/terms`, termIn("2030-01-01", "2030-12-31"), true))).toEqual([409, "term_overlaps"]);
    expect(codeOf(await post(w.other, `/licences/${lic.id}/terms`, termIn("2022-01-01", "2022-12-31"), true))).toEqual([403, "not_owner"]);
  });

  it("a renewed term can be recorded with no renewal started, and an open renewal can be abandoned once, with a reason", async () => {
    const lic = await newLicence(w, { firstTerm: termIn(addDays(T(), -300), addDays(T(), 40)) });
    expect((await post(w.owner, `/licences/${lic.id}/terms`, termIn(addDays(T(), 41), addDays(T(), 400)), true)).status).toBe(201);
    const lic2 = await newLicence(w);
    const started = await post(w.owner, `/licences/${lic2.id}/renewals`, { appliedOn: addDays(T(), -4), applicationRef: `APP-${rnd()}` }, true);
    const renewalId = started.body.licence.renewals[0].id;
    expect((await post(w.owner, `/licences/renewals/${renewalId}/abandon`, { reason: "no" })).status).toBe(422);
    expect((await post(w.other, `/licences/renewals/${renewalId}/abandon`, { reason: "Not going ahead" })).status).toBe(403);
    const gone = await post(w.owner, `/licences/renewals/${renewalId}/abandon`, { reason: "The service closed" });
    expect(gone.status).toBe(200);
    expect(gone.body.licence.renewals[0]).toMatchObject({ status: "ABANDONED", abandonReason: "The service closed" });
    expect(codeOf(await post(w.owner, `/licences/renewals/${renewalId}/abandon`, { reason: "Again please" }))).toEqual([409, "renewal_not_open"]);
    expect((await post(w.owner, "/licences/renewals/11111111-1111-4111-8111-111111111111/abandon", { reason: "Unknown one" })).status).toBe(404);
  });
});

describe("editing, the owner and surrender", () => {
  it("the admin head edits with the version shown (a stale one is 409) and changes the owner to someone allowed", async () => {
    const lic = await newLicence(w, { name: `Edit ${rnd()}` });
    const edited = await w.admin.browser.patch(`${F}/licences/${lic.id}`, { version: lic.version, authority: "Changed authority", renewalLeadDays: 120, unitId: null });
    expect(edited.status).toBe(200);
    expect(edited.body.licence).toMatchObject({ authority: "Changed authority", leadDays: 120, version: lic.version + 1 });
    expect((await w.admin.browser.patch(`${F}/licences/${lic.id}`, { version: lic.version, authority: "Stale one" })).status).toBe(409);
    expect((await w.owner.browser.patch(`${F}/licences/${lic.id}`, { version: lic.version + 1, authority: "Owner edit" })).status).toBe(403);
    expect((await post(w.owner, `/licences/${lic.id}/owner`, { ownerId: w.other.staffId })).status).toBe(403);
    const toOther = await post(w.admin, `/licences/${lic.id}/owner`, { ownerId: w.other.staffId });
    expect(toOther.status).toBe(200);
    expect(toOther.body.licence.owner.id).toBe(w.other.staffId);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/owner`, { ownerId: w.plain.staffId }))).toEqual([422, "owner_not_allowed"]);
  });

  it("a surrendered licence takes no edit, owner, renewal or term, leaves the expired list, and an open renewal is abandoned with it", async () => {
    const lic = await newLicence(w, { firstTerm: termIn(addDays(T(), -400), addDays(T(), -3)) });
    await post(w.owner, `/licences/${lic.id}/renewals`, { appliedOn: addDays(T(), -2), applicationRef: `APP-${rnd()}` }, true);
    expect((await post(w.owner, `/licences/${lic.id}/surrender`, { reason: "The service closed" })).status).toBe(403);
    expect((await post(w.admin, `/licences/${lic.id}/surrender`, { reason: "no" })).status).toBe(422);
    const s = await post(w.admin, `/licences/${lic.id}/surrender`, { reason: "The service closed for good" });
    expect(s.status).toBe(200);
    expect(s.body.licence).toMatchObject({ state: "SURRENDERED", flags: [], surrenderReason: "The service closed for good", hasOpenRenewal: false });
    expect(s.body.licence.renewals[0].status).toBe("ABANDONED");
    expect(s.body.licence.youCan).toMatchObject({ edit: false, changeOwner: false, startRenewal: false, recordTerm: false, surrender: false });
    const refused = [409, "licence_surrendered"];
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/terms`, termIn(addDays(T(), 1), addDays(T(), 400)), true))).toEqual(refused);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/renewals`, { appliedOn: addDays(T(), -1), applicationRef: "APP-X1" }, true))).toEqual(refused);
    expect(codeOf(await w.admin.browser.patch(`${F}/licences/${lic.id}`, { version: s.body.licence.version, name: "New name here" }))).toEqual(refused);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/owner`, { ownerId: w.owner.staffId }))).toEqual(refused);
    expect(codeOf(await post(w.admin, `/licences/${lic.id}/surrender`, { reason: "Surrender again" }))).toEqual(refused);
    expect((await w.admin.browser.get(`${F}/licences/expired`)).body.licences.some((l) => l.id === lic.id)).toBe(false);
    expect((await searchByName(w.admin, lic.name, { state: "SURRENDERED" })).some((l) => l.id === lic.id)).toBe(true);
  });
});

describe("statutory duties", () => {
  it("are added by the admin head with a first due date; Overdue after it, Due soon within the lead time; a repeated key answers the first", async () => {
    const overdue = await newDuty(w, { name: `Overdue ${rnd()}`, firstDueOn: addDays(T(), -10) });
    expect(overdue).toMatchObject({ dueOn: addDays(T(), -10), flags: ["OVERDUE"], daysOverdue: 10, complete: false, active: true, lastDoneOn: null, frequencyMonths: 3, mode: "FROM_DONE" });
    expect((await newDuty(w, { name: `Soon ${rnd()}`, firstDueOn: addDays(T(), 20), leadDays: 30 })).flags).toEqual(["DUE_SOON"]);
    expect((await newDuty(w, { name: `Far ${rnd()}`, firstDueOn: addDays(T(), 200) })).flags).toEqual([]);
    const k = key();
    const body = { name: `Repeat ${rnd()}`, kind: "AUDIT", frequencyMonths: null, firstDueOn: addDays(T(), 50), ownerId: w.owner.staffId };
    const a = await w.admin.browser.post(`${F}/duties`, body, k);
    const b = await w.admin.browser.post(`${F}/duties`, body, k);
    expect(a.status).toBe(201);
    expect(b.body.duty.id).toBe(a.body.duty.id);
    for (const who of [w.owner, w.other, w.plain, w.quality]) expect((await post(who, "/duties", body, true)).status).toBe(403);
    expect((await post(w.admin, "/duties", { ...body, name: `Bad ${rnd()}`, frequencyMonths: null, mode: "FIXED" }, true)).status).toBe(422);
    expect((await post(w.admin, "/duties", { ...body, name: `Bad ${rnd()}`, ownerId: w.plain.staffId }, true)).body.code).toBe("owner_not_allowed");
    const found = (await w.quality.browser.post(`${F}/duties/search`, { q: "Overdue", flag: "OVERDUE" })).body.duties;
    expect(found.some((d) => d.id === overdue.id)).toBe(true);
  });

  it("record done moves the next due date in the same transaction, from the date done: a month's end clamps and 29 February is honoured", async () => {
    const cases = [
      { done: "2024-01-31", months: 1, next: "2024-02-29" },
      { done: "2023-01-31", months: 1, next: "2023-02-28" },
      { done: "2024-02-29", months: 12, next: "2025-02-28" },
      { done: "2023-12-31", months: 2, next: "2024-02-29" },
      { done: "2023-08-31", months: 1, next: "2023-09-30" },
    ];
    for (const c of cases) {
      const d = await newDuty(w, { frequencyMonths: c.months, mode: "FROM_DONE", firstDueOn: addDays(c.done, -1) });
      const done = await post(w.owner, `/duties/${d.id}/done`, { doneOn: c.done, reference: `CERT-${rnd()}` }, true);
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      expect(done.body.duty.dueOn).toBe(c.next);
      expect(c.next).toBe(nextDueOn({ mode: "FROM_DONE", frequencyMonths: c.months, dueOn: addDays(c.done, -1), doneOn: c.done }));
      expect(done.body.duty.history[0]).toMatchObject({ doneOn: c.done, dueOnBefore: addDays(c.done, -1), dueOnAfter: c.next });
      expect(done.body.duty.lastDoneOn).toBe(c.done);
    }
  });

  it("record done on fixed dates steps from the first due date, never drifting off a month's end, whenever it was done", async () => {
    const d = await newDuty(w, { frequencyMonths: 1, mode: "FIXED", firstDueOn: "2023-01-31" });
    const steps = [
      ["2023-01-31", "2023-02-28"],
      ["2023-02-28", "2023-03-31"],
      ["2023-03-30", "2023-04-30"],
      ["2023-08-15", "2023-08-31"], // filed months late: the next date after both the date done and the due date
    ];
    for (const [done, next] of steps) {
      const res = await post(w.owner, `/duties/${d.id}/done`, { doneOn: done, reference: `ACK-${rnd()}` }, true);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.duty.dueOn).toBe(next);
    }
    const leap = await newDuty(w, { frequencyMonths: 12, mode: "FIXED", firstDueOn: "2024-02-29" });
    expect((await post(w.admin, `/duties/${leap.id}/done`, { doneOn: "2024-02-29", reference: `ACK-${rnd()}` }, true)).body.duty.dueOn).toBe("2025-02-28");
  });

  it("a Once duty becomes complete when done: no next date, no flags, and it takes no second record", async () => {
    const d = await newDuty(w, { name: `Once ${rnd()}`, frequencyMonths: null, firstDueOn: addDays(T(), -5) });
    const done = await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), -3), reference: `CERT-${rnd()}`, note: "Passed", filedAt: "Admin office, cabinet 2" }, true);
    expect(done.status).toBe(201);
    expect(done.body.duty).toMatchObject({ dueOn: null, complete: true, flags: [], daysOverdue: null });
    expect(done.body.duty.history[0].dueOnAfter).toBeNull();
    expect(codeOf(await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), -2), reference: `CERT-${rnd()}` }, true))).toEqual([409, "duty_inactive"]);
    expect(codeOf(await w.admin.browser.patch(`${F}/duties/${d.id}`, { version: done.body.duty.version, dueOn: addDays(T(), 40) }))).toEqual([409, "duty_inactive"]);
  });

  it("refuses a done date in the future or before the previous record (422 duty_done_not_allowed with the reason), and anyone but the owner or the admin head", async () => {
    const d = await newDuty(w, { frequencyMonths: 1, firstDueOn: addDays(T(), -30) });
    const future = await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), 2), reference: `CERT-${rnd()}` }, true);
    expect([future.status, future.body.code, future.body.reason]).toEqual([422, "duty_done_not_allowed", "IN_THE_FUTURE"]);
    expect((await post(w.other, `/duties/${d.id}/done`, { doneOn: addDays(T(), -4), reference: `CERT-${rnd()}` }, true)).body.code).toBe("not_owner");
    expect((await post(w.plain, `/duties/${d.id}/done`, { doneOn: addDays(T(), -4), reference: `CERT-${rnd()}` }, true)).status).toBe(403);
    expect((await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), -4), reference: "CERT-A" }, true)).status).toBe(201);
    const before = await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), -9), reference: `CERT-${rnd()}` }, true);
    expect([before.status, before.body.reason]).toEqual([422, "BEFORE_LAST_DONE"]);
    expect((await post(w.owner, `/duties/${d.id}/done`, { doneOn: addDays(T(), -4), reference: "CERT-B" }, true)).status).toBe(201); // the same day is allowed
  });

  it("edit (the due date starts the fixed steps), change owner, make inactive with a reason; an inactive duty takes nothing", async () => {
    const d = await newDuty(w, { name: `Change ${rnd()}`, frequencyMonths: 6, mode: "FIXED", firstDueOn: addDays(T(), 60) });
    const moved = await w.admin.browser.patch(`${F}/duties/${d.id}`, { version: d.version, dueOn: addDays(T(), 90), leadDays: 45, name: `Renamed ${rnd()}` });
    expect(moved.status).toBe(200);
    expect(moved.body.duty).toMatchObject({ dueOn: addDays(T(), 90), firstDueOn: addDays(T(), 90), leadDays: 45 });
    expect((await w.admin.browser.patch(`${F}/duties/${d.id}`, { version: d.version, leadDays: 50 })).status).toBe(409);
    expect((await w.admin.browser.patch(`${F}/duties/${d.id}`, { version: moved.body.duty.version, frequencyMonths: null })).status).toBe(422);
    expect((await post(w.owner, `/duties/${d.id}/owner`, { ownerId: w.other.staffId })).status).toBe(403);
    expect((await post(w.admin, `/duties/${d.id}/owner`, { ownerId: w.other.staffId })).body.duty.owner.id).toBe(w.other.staffId);
    expect((await post(w.admin, `/duties/${d.id}/deactivate`, { reason: "no" })).status).toBe(422);
    expect((await post(w.owner, `/duties/${d.id}/deactivate`, { reason: "No longer required" })).status).toBe(403);
    const off = await post(w.admin, `/duties/${d.id}/deactivate`, { reason: "The lift was removed" });
    expect(off.body.duty).toMatchObject({ active: false, flags: [], deactivatedReason: "The lift was removed" });
    const refused = [409, "duty_inactive"];
    expect(codeOf(await post(w.admin, `/duties/${d.id}/done`, { doneOn: addDays(T(), -3), reference: "CERT-Z1" }, true))).toEqual(refused);
    expect(codeOf(await post(w.admin, `/duties/${d.id}/deactivate`, { reason: "Once more please" }))).toEqual(refused);
    expect(codeOf(await post(w.admin, `/duties/${d.id}/owner`, { ownerId: w.owner.staffId }))).toEqual(refused);
    expect(codeOf(await w.admin.browser.patch(`${F}/duties/${d.id}`, { version: off.body.duty.version, leadDays: 60 }))).toEqual(refused);
    expect((await w.admin.browser.post(`${F}/duties/search`, { q: "Renamed", active: "INACTIVE" })).body.duties.some((x) => x.id === d.id)).toBe(true);
    expect((await w.admin.browser.post(`${F}/duties/search`, { q: "Renamed" })).body.duties.some((x) => x.id === d.id)).toBe(false);
  });
});

describe("the calendar, my items, the alerts and the counts", () => {
  it("the calendar lists expiries, renewal reminders and due dates in the range with their owners, filtered; more than 12 months is refused", async () => {
    const tag = rnd();
    const lic = await newLicence(w, { name: `Cal ${tag}`, kind: "LIFT", renewalLeadDays: 30, firstTerm: termIn(addDays(T(), -100), addDays(T(), 100)) });
    const duty = await newDuty(w, { name: `CalDuty ${tag}`, kind: "INSPECTION", firstDueOn: addDays(T(), 50) });
    const from = T();
    const to = addDays(T(), 150);
    const res = await post(w.quality, "/compliance/calendar", { from, to, ownerId: w.owner.staffId });
    expect(res.status).toBe(200);
    const mine = res.body.items.filter((i) => i.name.endsWith(tag));
    expect(mine.map((i) => [i.kind, i.on, i.subjectId])).toEqual([
      ["DUTY_DUE", addDays(T(), 50), duty.id],
      ["RENEWAL_REMINDER", addDays(T(), 70), lic.id],
      ["LICENCE_EXPIRY", addDays(T(), 100), lic.id],
    ]);
    expect(mine[0].owner.id).toBe(w.owner.staffId);
    const shared = calendarItems(
      { licences: [{ id: lic.id, name: lic.name, kind: lic.kind, ownerId: w.owner.staffId, unitId: null, state: "ACTIVE", leadDays: 30, terms: [{ validFrom: addDays(T(), -100), validUntil: addDays(T(), 100) }] }], duties: [] },
      from,
      to,
    );
    expect(shared.map((i) => i.on)).toEqual([addDays(T(), 70), addDays(T(), 100)]);
    const onlyLift = await post(w.quality, "/compliance/calendar", { from, to, kind: "LIFT" });
    expect(onlyLift.body.items.every((i) => i.subjectType === "LIFT")).toBe(true);
    expect((await post(w.quality, "/compliance/calendar", { from: "2027-01-01", to: "2028-01-01" })).status).toBe(422);
    expect((await post(w.quality, "/compliance/calendar", { from: "2027-01-01", to: "2027-12-31" })).status).toBe(200);
    expect((await post(w.plain, "/compliance/calendar", { from, to })).status).toBe(403);
  });

  it("my licences and duties are the caller's own with their flags, flagged first; counts follow, and the lookups name the possible owners", async () => {
    const mine = await complianceWorld(ctx); // an owner of their own, so earlier tests' items do not count
    const flagged = await newLicence(mine, { name: `Mine flagged ${rnd()}`, firstTerm: termIn(addDays(T(), -300), addDays(T(), 12)) });
    const calm = await newLicence(mine, { name: `Mine calm ${rnd()}`, firstTerm: termIn(addDays(T(), -30), addDays(T(), 700)) });
    const forever = await newLicence(mine, { name: `Mine forever ${rnd()}`, firstTerm: termBody({ validFrom: "2010-01-01", validUntil: null, noExpiryReason: "Registered for life" }) });
    const overdue = await newDuty(mine, { name: `Mine overdue ${rnd()}`, firstDueOn: addDays(T(), -6) });
    const res = await mine.owner.browser.get(`${F}/compliance/mine`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.subjectId).sort()).toEqual([flagged.id, calm.id, forever.id, overdue.id].sort());
    expect(res.body.items.slice(0, 2).every((i) => i.flags.length > 0)).toBe(true);
    expect(res.body.items.find((i) => i.subjectId === forever.id).flags).toEqual(["NO_EXPIRY"]);
    expect(res.body.items.find((i) => i.subjectId === calm.id).flags).toEqual([]);
    expect((await mine.owner.browser.get(`${F}/compliance/counts`)).body.mine).toBe(2); // the flagged licence and the overdue duty; no expiry and a calm licence are information
    expect((await mine.plain.browser.get(`${F}/compliance/counts`)).body).toEqual({ openAlerts: 0, mine: 0 });
    expect((await mine.plain.browser.get(`${F}/compliance/mine`)).status).toBe(403);
    const lookups = await mine.admin.browser.get(`${F}/compliance/lookups`);
    expect(lookups.status).toBe(200);
    expect(lookups.body.owners.map((o) => o.id)).toEqual(expect.arrayContaining([mine.owner.staffId, mine.admin.staffId]));
    expect(lookups.body.owners.some((o) => o.id === mine.plain.staffId)).toBe(false);
    expect((await mine.plain.browser.get(`${F}/compliance/lookups`)).status).toBe(403);
  });

  it("alerts: the admin head and readers see all, an owner only their own; the open filter hides what was renewed, done or surrendered", async () => {
    const mine = await complianceWorld(ctx);
    const lic = await newLicence(mine, { name: `Alerted ${rnd()}`, ownerId: mine.owner.staffId, firstTerm: termIn(addDays(T(), -300), addDays(T(), 5)) });
    const lic2 = await newLicence(mine, { name: `Alerted ${rnd()}`, ownerId: mine.admin.staffId, firstTerm: termIn(addDays(T(), -300), addDays(T(), 5)) });
    const duty = await newDuty(mine, { name: `Alerted ${rnd()}`, ownerId: mine.owner.staffId, firstDueOn: addDays(T(), -2) });
    const plant = (kind, id, dueOn, threshold) =>
      asSystem(
        ctx.prisma,
        (tx) =>
          tx.$executeRaw`INSERT INTO fac_compliance_alert (subject_kind, licence_id, duty_id, due_on, threshold, raised_on)
                         VALUES (${kind}::fac_alert_subject, ${kind === "LICENCE" ? id : null}::uuid, ${kind === "DUTY" ? id : null}::uuid, ${dueOn}::date, ${threshold}::fac_alert_threshold, ${T()}::date)`,
      );
    await plant("LICENCE", lic.id, addDays(T(), 5), "DAYS_7");
    await plant("LICENCE", lic2.id, addDays(T(), 5), "DAYS_7");
    await plant("DUTY", duty.id, addDays(T(), -2), "OVERDUE");
    const all = await post(mine.admin, "/compliance/alerts/search", { ownerId: mine.owner.staffId });
    expect(all.body.alerts.map((a) => a.subjectId).sort()).toEqual([lic.id, duty.id].sort());
    expect(all.body.alerts.find((a) => a.subjectId === lic.id)).toMatchObject({ threshold: "DAYS_7", open: true, subjectKind: "LICENCE", owner: { id: mine.owner.staffId } });
    const readsAll = await post(mine.owner, "/compliance/alerts/search", {}); // the facilities manager also reads every licence
    expect(readsAll.body.alerts.map((a) => a.subjectId)).toEqual(expect.arrayContaining([lic.id, lic2.id, duty.id]));
    expect((await post(w.owner, `/licences/${lic.id}/owner`, { ownerId: w.workOnly.staffId })).status).toBe(403);
    expect((await post(mine.admin, `/licences/${lic.id}/owner`, { ownerId: mine.workOnly.staffId })).status).toBe(200);
    const own = await post(mine.workOnly, "/compliance/alerts/search", {}); // only compliance.work: their own items only
    expect(own.body.alerts.map((a) => a.subjectId)).toEqual([lic.id]);
    expect((await mine.workOnly.browser.get(`${F}/compliance/counts`)).body.openAlerts).toBe(1);
    expect((await post(mine.admin, `/licences/${lic.id}/owner`, { ownerId: mine.owner.staffId })).status).toBe(200);
    expect((await post(mine.plain, "/compliance/alerts/search", {})).status).toBe(403);
    expect((await post(mine.admin, "/compliance/alerts/search", { subjectKind: "DUTY", ownerId: mine.owner.staffId })).body.alerts.map((a) => a.subjectId)).toEqual([duty.id]);
    expect((await mine.owner.browser.get(`${F}/compliance/counts`)).body.openAlerts).toBeGreaterThanOrEqual(3); // all open alerts, for a reader
    expect((await post(mine.owner, `/licences/${lic.id}/terms`, termIn(addDays(T(), 6), addDays(T(), 400)), true)).status).toBe(201);
    expect((await post(mine.owner, `/duties/${duty.id}/done`, { doneOn: addDays(T(), -1), reference: `CERT-${rnd()}` }, true)).status).toBe(201);
    expect((await post(mine.admin, "/compliance/alerts/search", { ownerId: mine.owner.staffId })).body.alerts).toEqual([]);
    const closed = await post(mine.admin, "/compliance/alerts/search", { ownerId: mine.owner.staffId, openOnly: false });
    expect(closed.body.alerts.map((a) => a.open)).toEqual([false, false]);
    expect((await post(mine.admin, `/licences/${lic2.id}/surrender`, { reason: "The service closed" })).status).toBe(200);
    expect((await post(mine.admin, "/compliance/alerts/search", { ownerId: mine.admin.staffId })).body.alerts).toEqual([]);
    const d = (await mine.admin.browser.get(`${F}/duties/${duty.id}`)).body.duty;
    expect(d.alerts).toHaveLength(1);
    expect(d.alerts[0].open).toBe(false);
  });
});

describe("what the digest reads (expiredLicencesOn, overdueDutiesOn)", () => {
  it("a licence on its valid-until day is not yet expired and the next day is (days since 1); a duty is overdue the day after its due date; a renewed one is not listed", async () => {
    const until = addDays(T(), -20);
    const lic = await newLicence(w, { name: `Digest ${rnd()}`, firstTerm: termIn(addDays(T(), -400), until) });
    const duty = await newDuty(w, { name: `Digest ${rnd()}`, firstDueOn: until });
    const ids = (rows) => rows.map((r) => r.id);
    const on = (date) => asSystem(ctx.prisma, async (tx) => ({ licences: await expiredLicencesOn(tx, date), duties: await overdueDutiesOn(tx, date) }));
    const before = await on(until);
    expect(ids(before.licences)).not.toContain(lic.id);
    expect(ids(before.duties)).not.toContain(duty.id);
    const after = await on(addDays(until, 1));
    expect(after.licences.find((r) => r.id === lic.id)).toEqual({ id: lic.id, name: lic.name, kind: "FIRE_SAFETY", ownerStaffId: w.owner.staffId, expiredOn: until, daysSince: 1 });
    expect(after.duties.find((r) => r.id === duty.id)).toMatchObject({ dueOn: until, daysSince: 1, ownerStaffId: w.owner.staffId });
    expect((await on(addDays(until, 30))).licences.find((r) => r.id === lic.id).daysSince).toBe(30);
    expect((await post(w.admin, `/licences/${lic.id}/terms`, termIn(addDays(until, 1), addDays(T(), 300)), true)).status).toBe(201);
    expect(ids((await on(T())).licences)).not.toContain(lic.id);
    const eom = await newLicence(w, { name: `Month end ${rnd()}`, firstTerm: termIn("2024-01-01", "2024-02-29") });
    expect(ids((await on("2024-02-29")).licences)).not.toContain(eom.id);
    expect((await on("2024-03-01")).licences.find((r) => r.id === eom.id)).toMatchObject({ expiredOn: "2024-02-29", daysSince: 1 });
  });
});
