// How well scorer v1 separates the same person from look-alikes (§4.6a), on
// 300 labelled synthetic pairs. Name similarities come from the database's
// his_name_key in one query, exactly as retrieval computes them. The floors
// are a regression gate: if a change misses one, tune the rules, not the floors.
//   recall:  the same person is shown (LIKELY or POSSIBLE) in >= 90% of SAME pairs
//   false LIKELY: a look-alike needs a decision in <= 5% of DIFFERENT pairs
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { personName } from "@his/shared/contracts/patients";
import { createPrisma } from "#platform/db/client.js";
import { testDb } from "#test/helpers.js";
import { BAND, scoreCandidate } from "./duplicate-check.policy.js";
import { LABELLED_PAIRS_TODAY, labelledPairs } from "./fixtures/labelled-pairs.js";

const RECALL_FLOOR = 0.9;
const FALSE_LIKELY_CEILING = 0.05;

let prisma;
beforeAll(() => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 1 });
});
afterAll(() => prisma.$disconnect());

const pairs = labelledPairs();

/** [{ s, rs }] per pair: similarity of the folded names, and of the relatives' (null when one is missing). */
async function similarities() {
  const col = (f) => pairs.map(f);
  const rows = await prisma.$queryRaw`
    SELECT t.ord::int AS ord,
           similarity(his_name_key(t.a), his_name_key(t.b))::float8 AS s,
           CASE WHEN t.ra IS NULL OR t.rb IS NULL THEN NULL
                ELSE similarity(his_name_key(t.ra), his_name_key(t.rb))::float8 END AS rs
      FROM unnest(${col((p) => p.a.fullName)}::text[], ${col((p) => p.b.fullName)}::text[],
                  ${col((p) => p.a.relativeName)}::text[], ${col((p) => p.b.relativeName)}::text[])
           WITH ORDINALITY AS t(a, b, ra, rb, ord)
     ORDER BY t.ord`;
  expect(rows).toHaveLength(pairs.length);
  return rows;
}

function table(results) {
  const bands = [BAND.LIKELY, BAND.POSSIBLE, "hidden"];
  const lines = ["", "Duplicate scorer v1 on 300 labelled synthetic pairs", `${"".padEnd(26)}${bands.map((b) => b.padStart(10)).join("")}`];
  const groups = [["SAME", (r) => r.label === "SAME"], ["DIFFERENT", (r) => r.label === "DIFFERENT"]];
  for (const kind of [...new Set(results.filter((r) => r.label === "DIFFERENT").map((r) => r.kind))]) groups.push([`  ${kind}`, (r) => r.kind === kind]);
  // SAME pairs by one change they include (a pair with several changes counts once under each)
  for (const change of [...new Set(results.flatMap((r) => r.changes))].sort()) {
    groups.push([`  same+${change}`, (r) => r.label === "SAME" && r.changes.includes(change)]);
  }
  for (const [name, test] of groups) {
    const rows = results.filter(test);
    lines.push(`${name.padEnd(26)}${bands.map((b) => String(rows.filter((r) => (r.band ?? "hidden") === b).length).padStart(10)).join("")}`);
  }
  return lines;
}

describe("duplicate scorer quality (labelled pairs)", () => {
  it("the fixture is 150 SAME and 150 DIFFERENT pairs, the same on every run, all valid registrations", () => {
    expect(pairs.filter((p) => p.label === "SAME")).toHaveLength(150);
    expect(pairs.filter((p) => p.label === "DIFFERENT")).toHaveLength(150);
    expect(labelledPairs()).toEqual(pairs);
    for (const p of pairs) {
      for (const side of [p.a, p.b]) {
        expect(personName.safeParse(side.fullName).success, side.fullName).toBe(true);
        expect(side.birthDate <= LABELLED_PAIRS_TODAY, side.birthDate).toBe(true);
        expect(side.mobile).toMatch(/^9\d{9}$/);
      }
    }
  });

  it(`shows the same person in >= ${RECALL_FLOOR * 100}% of SAME pairs and asks for a decision on <= ${FALSE_LIKELY_CEILING * 100}% of DIFFERENT pairs`, async () => {
    const sims = await similarities();
    const results = pairs.map((p, i) => {
      const { s, rs } = sims[i];
      const r = scoreCandidate(p.b, { ...p.a, nameSimilarity: s, relativeSimilarity: rs, sameIdentifier: false }, { today: LABELLED_PAIRS_TODAY });
      return { ...p, ...r, s, rs };
    });
    const same = results.filter((r) => r.label === "SAME");
    const different = results.filter((r) => r.label === "DIFFERENT");
    const recall = same.filter((r) => r.band !== null).length / same.length;
    const falseLikely = different.filter((r) => r.band === BAND.LIKELY).length / different.length;
    const likely = results.filter((r) => r.band === BAND.LIKELY);
    const precision = likely.length ? likely.filter((r) => r.label === "SAME").length / likely.length : 1;

    const lines = table(results);
    lines.push(`recall ${recall.toFixed(3)} (floor ${RECALL_FLOOR}); false LIKELY ${falseLikely.toFixed(3)} (ceiling ${FALSE_LIKELY_CEILING}); LIKELY precision ${precision.toFixed(3)}`);
    // Misses, by what changed (names are synthetic): for tuning, never for the floors.
    const missed = same.filter((r) => r.band === null).map((r) => `  missed SAME (${r.changes.join(", ")}): s=${r.s.toFixed(2)} score=${r.score}`);
    const wrong = different.filter((r) => r.band === BAND.LIKELY).map((r) => `  LIKELY ${r.kind}: s=${r.s.toFixed(2)} score=${r.score} ${r.reasons.join(",")}`);
    process.stdout.write(`${[...lines, ...missed, ...wrong].join("\n")}\n`);

    expect(recall).toBeGreaterThanOrEqual(RECALL_FLOOR);
    expect(falseLikely).toBeLessThanOrEqual(FALSE_LIKELY_CEILING);
  });
});
