// The demo seed must not refuse itself at random. Demo patients are shuffled and the case patients of the other seeds are picked by the random
// UHID order, so an allergy planted on a demo patient can land on a patient the seed orders a medicine for. A saved medicine order or prescription
// line needs a written reason for an allergy match (shared/src/prescription-rules.js), and the seeds give none except where a scenario plans one
// (amoxicillin for the penicillin case of the OPD seed, diclofenac for the diclofenac intolerance of N9). This test pins the rule: no allergy that
// any demo seed plants at random may match a medicine the seeds order without a reason. (The 2026-12-24 failure: the planted ibuprofen allergy
// landed on N9, who is given ibuprofen, 422 medication_reasons_required.)
import { describe, expect, it } from "vitest";
import { allergyMatches } from "@his/shared/prescription-rules";
import { SEED_DRUGS } from "#modules/pharmacy/index.js";
import { SAMPLE_ALLERGIES } from "./modules/patients/seed/demo-patients.js";
import { MERGE_ALLERGIES } from "./modules/patients/seed/demo-merges.js";

/** The medicines the demo seeds order or prescribe with a reason planned for the scenario, and only for that case. */
const WITH_PLANNED_REASON = new Set(["Amoxicillin", "Diclofenac"]);

describe("demo seed allergies", () => {
  const planted = [...SAMPLE_ALLERGIES, ...MERGE_ALLERGIES];
  const ordered = SEED_DRUGS.filter((d) => !WITH_PLANNED_REASON.has(d.name)).map((d) => ({ name: d.name, allergyTerms: d.terms }));

  it("plants at least the known allergies", () => {
    expect(planted.length).toBeGreaterThanOrEqual(4);
  });

  it.each(planted.map((a) => [a.substance, a]))("%s matches no medicine the seeds order without a reason", (_name, allergy) => {
    const hits = ordered.filter((g) => allergyMatches(g, [allergy]).length > 0).map((g) => g.name);
    expect(hits).toEqual([]);
  });
});
