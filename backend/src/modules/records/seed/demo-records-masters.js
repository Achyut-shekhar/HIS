// The code lists the medical records demo cases need (slice 26): ICD-10 codes with their WHO titles (ICD-10, 2019 version, https://icd.who.int/browse10/2019/en) and a
// small LOCAL procedure list (MR5: the hospital loads ICD-10-PCS, ICD-9-CM Vol. 3 or its own list later; these are local names, not a coding system). Only the demo seed
// calls this, before the admission requests of the cases (the diagnosis codes are foreign keys). Only real ICD-10 codes are added, and only when missing: a re-run
// adds nothing and changes nothing.
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";

/** The ICD-10 codes the cases use or the officer may choose: injuries (S00-T98), the road traffic external causes (V01-Y98) and the causes of death. */
export const RECORDS_DEMO_ICD10 = Object.freeze(
  [
    { code: "A41.9", title: "Septicaemia, unspecified" },
    { code: "I21.9", title: "Acute myocardial infarction, unspecified" },
    { code: "K74.6", title: "Other and unspecified cirrhosis of liver" },
    { code: "K92.2", title: "Gastrointestinal haemorrhage, unspecified" },
    { code: "N18.9", title: "Chronic kidney disease, unspecified" },
    { code: "R57.2", title: "Septic shock" },
    { code: "S06.0", title: "Concussion" },
    { code: "S06.5", title: "Traumatic subdural haemorrhage" },
    { code: "S06.9", title: "Intracranial injury, unspecified" },
    { code: "S52.5", title: "Fracture of lower end of radius" },
    { code: "V02.1", title: "Pedestrian injured in collision with two- or three-wheeled motor vehicle, traffic accident" },
    { code: "V89.2", title: "Person injured in unspecified motor-vehicle accident, traffic" },
  ].map((c) => Object.freeze(c)),
);

/** The local procedure list. */
export const RECORDS_DEMO_PROCEDURES = Object.freeze(
  [
    { code: "LOC-CAST", title: "Application of a plaster cast" },
    { code: "LOC-CATHETER", title: "Urinary catheterisation" },
    { code: "LOC-IVLINE", title: "Intravenous cannulation" },
    { code: "LOC-NEBULISE", title: "Nebulisation" },
    { code: "LOC-PLEURAL", title: "Aspiration of pleural fluid" },
    { code: "LOC-SUTURE", title: "Suturing of a wound" },
  ].map((p) => Object.freeze({ ...p, system: "LOCAL" })),
);

/** Adds what is missing. Returns { icd10: n added, procedures: n added }. */
export async function seedDemoRecordsMasters(prisma) {
  return withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    let icd10 = 0;
    for (const c of RECORDS_DEMO_ICD10) icd10 += await tx.$executeRaw`INSERT INTO icd10_code (code, title, active) VALUES (${c.code}, ${c.title}, true) ON CONFLICT (code) DO NOTHING`;
    let procedures = 0;
    for (const p of RECORDS_DEMO_PROCEDURES) procedures += await tx.$executeRaw`INSERT INTO procedure_code (code, title, system, active) VALUES (${p.code}, ${p.title}, ${p.system}, true) ON CONFLICT (code) DO NOTHING`;
    return { icd10, procedures };
  });
}
