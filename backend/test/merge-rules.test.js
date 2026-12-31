// Every column that references patient(id) has made its merge choice: the
// foreign keys in the database and PATIENT_MERGE_RULES must list the same
// columns. A new reference without a rule fails here, not at merge time.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MERGE_ACTIONS, PATIENT_MERGE_RULES } from "../src/modules/patients/merge-rules.js";
import { ownerClient } from "./helpers.js";

let owner;

beforeAll(async () => {
  owner = await ownerClient();
});

afterAll(async () => {
  await owner.end();
});

/** Every foreign key, in any schema, whose target is the patient table. */
async function foreignKeysToPatient() {
  const { rows } = await owner.query(`
    SELECT con.conname, n.nspname AS schema, c.relname AS table,
           array_agg(a.attname::text ORDER BY k.ord) AS columns,
           array_agg(fa.attname::text ORDER BY k.ord) AS target_columns
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(attnum, fattnum, ord)
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
      JOIN pg_attribute fa ON fa.attrelid = con.confrelid AND fa.attnum = k.fattnum
     WHERE con.contype = 'f' AND con.confrelid = 'public.patient'::regclass
     GROUP BY con.conname, n.nspname, c.relname`);
  return rows;
}

describe("PATIENT_MERGE_RULES", () => {
  it("lists exactly the columns that reference patient(id)", async () => {
    const fks = await foreignKeysToPatient();
    // A key in another schema would be named schema.table.column and fail the comparison.
    const found = fks.map((fk) => `${fk.schema === "public" ? "" : `${fk.schema}.`}${fk.table}.${fk.columns.join("+")}`).sort();
    expect(found).toEqual(Object.keys(PATIENT_MERGE_RULES).sort());
  });

  it("every reference is a single column pointing at patient.id", async () => {
    for (const fk of await foreignKeysToPatient()) {
      expect(fk.columns, fk.conname).toHaveLength(1);
      expect(fk.target_columns, fk.conname).toEqual(["id"]);
    }
  });

  it("no column that holds a patient id escapes the rules by having no foreign key", async () => {
    // A uuid column named like a patient reference must be one of the keys above.
    const { rows } = await owner.query(`
      SELECT c.relname || '.' || a.attname AS col
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
         AND a.atttypid = 'uuid'::regtype
         AND (a.attname ~ '(^|_)patient_id$' OR (c.relname ~ '^patient' AND a.attname ~ '(_into_id|candidate_id)$'))`);
    const missing = rows.map((r) => r.col).filter((col) => !Object.hasOwn(PATIENT_MERGE_RULES, col));
    expect(missing).toEqual([]);
  });

  it("every rule is a known action, and the rules cannot be changed at run time", () => {
    for (const [column, action] of Object.entries(PATIENT_MERGE_RULES)) expect(MERGE_ACTIONS, column).toContain(action);
    expect(Object.isFrozen(PATIENT_MERGE_RULES)).toBe(true);
    expect(Object.isFrozen(MERGE_ACTIONS)).toBe(true);
  });

  it("the merge pointer is written only by the merge; history stays where it was written", () => {
    expect(PATIENT_MERGE_RULES["patient.merged_into_id"]).toBe("set-by-merge");
    expect(PATIENT_MERGE_RULES["patient_identifier.patient_id"]).toBe("repoint");
    for (const col of ["patient_duplicate_decision.patient_id", "patient_duplicate_decision.candidate_id", "patient_revision.patient_id"]) {
      expect(PATIENT_MERGE_RULES[col], col).toBe("frozen");
    }
  });

  it("an OPD visit, its charges and its receipts stay on the record they were written for, which the app may never change", async () => {
    // Money and a token were issued against that record: the survivor reads them through merged_into_id.
    const opd = ["encounter.patient_id", "charge.patient_id", "charge_exception.patient_id", "receipt.patient_id"];
    for (const col of opd) {
      expect(PATIENT_MERGE_RULES[col], col).toBe("frozen");
      const [table, column] = col.split(".");
      const { rows } = await owner.query("SELECT has_column_privilege('his_app', $1, $2, 'UPDATE') AS ok", [table, column]);
      expect(rows[0].ok, col).toBe(false);
    }
  });
  it("the hourly ICU chart and the device episodes (slice 23) stay on the record they were written for, which the app may never change", async () => {
    // Clinical history of an admission: a merge never moves it (the survivor reads it through the family of ids), and no runtime role may update the column.
    for (const col of ["ip_icu_observation.patient_id", "ip_device_episode.patient_id"]) {
      expect(PATIENT_MERGE_RULES[col], col).toBe("frozen");
      const [table, column] = col.split(".");
      const { rows } = await owner.query("SELECT has_column_privilege('his_app', $1, $2, 'UPDATE') AS ok", [table, column]);
      expect(rows[0].ok, col).toBe(false);
    }
    // The census's device counts hold no patient at all (a number per run, unit and kind).
    const { rows } = await owner.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'census_device_count' AND column_name ~ 'patient_id|admission_id'");
    expect(rows[0].n).toBe(0);
  });
});
