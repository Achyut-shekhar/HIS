// The .env half of db:bootstrap (scripts/bootstrap-env.js). Pure: no file and
// no database is touched; secrets come from fixed makers so nothing random
// (or real) appears in a failure message.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfig } from "#config";
import { onlyAppends, parseEnv, planEnvFile, secretMakers } from "../scripts/bootstrap-env.js";

const example = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env.example"), "utf8");

const fixed = {
  password: () => "fixed-password",
  csrfSecret: () => "fixed-csrf-secret-fixed-csrf-secret-0123",
  jwtPrivateKey: () => "FIXEDJWT",
  totpEncKey: () => "FIXEDTOTP",
};

// A .env as an earlier bootstrap wrote it: everything but TOTP_ENC_KEY, the slice 17 housekeeping login (his_maint) and the slice 35
// patient feedback login (his_patient).
const OLD = [
  "# comment kept",
  "HOSPITAL_TIME_ZONE=Asia/Kolkata",
  "",
  "HIS_DB_HOST=localhost",
  "HIS_DB_PORT=5432",
  "HIS_DB_NAME=his_dev",
  "HIS_OWNER_PASSWORD=owner pw",
  "HIS_APP_PASSWORD=app pw",
  "DATABASE_URL=postgresql://his_app:app%20pw@localhost:5432/his_dev",
  "MIGRATION_DATABASE_URL=postgresql://his_owner:owner%20pw@localhost:5432/his_dev",
  "JWT_PRIVATE_KEY=existing-jwt",
  "CSRF_SECRET=existing-csrf",
  "  indented=kept as it is",
  "PORT=4000",
  "",
];

describe("planEnvFile on an existing .env", () => {
  const MAINT_TAIL =
    "HIS_MAINT_PASSWORD=fixed-password\nHIS_PATIENT_PASSWORD=fixed-password\n" +
    "MAINT_DATABASE_URL=postgresql://his_maint:fixed-password@localhost:5432/his_dev\n" +
    "PATIENT_DATABASE_URL=postgresql://his_patient:fixed-password@localhost:5432/his_dev\n";
  const NEW_LOGINS = ["HIS_MAINT_PASSWORD", "HIS_PATIENT_PASSWORD", "MAINT_DATABASE_URL", "PATIENT_DATABASE_URL"];
  it("only appends TOTP_ENC_KEY, the his_maint login and the his_patient login, keeping every byte (LF)", () => {
    const text = OLD.join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan).toMatchObject({ added: ["TOTP_ENC_KEY", ...NEW_LOGINS], changed: [], removed: [] });
    expect(plan.text).toBe(`${text}TOTP_ENC_KEY=FIXEDTOTP\n${MAINT_TAIL}`);
    expect(onlyAppends(text, plan)).toBe(true);
  });

  it("keeps CRLF line endings", () => {
    const text = OLD.join("\r\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.text).toBe(`${text}TOTP_ENC_KEY=FIXEDTOTP\r\n${MAINT_TAIL.replaceAll("\n", "\r\n")}`);
    expect(onlyAppends(text, plan)).toBe(true);
  });

  it("adds a line ending first when the file has none at the end", () => {
    const text = OLD.slice(0, -1).join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.text).toBe(`${text}\nTOTP_ENC_KEY=FIXEDTOTP\n${MAINT_TAIL.trimEnd().replaceAll("\n", "\n")}`);
    expect(onlyAppends(text, plan)).toBe(true);
  });

  it("keeps a key that is already set, even one the API would refuse", () => {
    const text = [
      ...OLD.slice(0, -1),
      "TOTP_ENC_KEY=too-short",
      "HIS_MAINT_PASSWORD=m pw",
      "MAINT_DATABASE_URL=postgresql://his_maint:elsewhere@db/x",
      "HIS_PATIENT_PASSWORD=p pw",
      "PATIENT_DATABASE_URL=postgresql://his_patient:elsewhere@db/x",
      "",
    ].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan).toMatchObject({ added: [], changed: [], removed: [] });
    expect(plan.text).toBe(text);
  });

  it("never rewrites an existing MAINT_DATABASE_URL, even when the password in .env is different", () => {
    const text = [...OLD.slice(0, -1), "HIS_MAINT_PASSWORD=new pw", "MAINT_DATABASE_URL=postgresql://his_maint:old@elsewhere/x", ""].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.changed).toEqual([]);
    expect(parseEnv(plan.text).get("MAINT_DATABASE_URL")).toBe("postgresql://his_maint:old@elsewhere/x");
    expect(parseEnv(plan.text).get("HIS_MAINT_PASSWORD")).toBe("new pw");
  });

  it("fills an empty MAINT_DATABASE_URL= line in place from the his_maint password", () => {
    const text = [...OLD.slice(0, -1), "HIS_MAINT_PASSWORD=m pw", "MAINT_DATABASE_URL=", ""].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.changed).toEqual(["MAINT_DATABASE_URL"]);
    expect(parseEnv(plan.text).get("MAINT_DATABASE_URL")).toBe("postgresql://his_maint:m%20pw@localhost:5432/his_dev");
  });

  it("on a .env that already has the his_maint login, only appends the his_patient login", () => {
    const text = [...OLD.slice(0, -1), "TOTP_ENC_KEY=t", "HIS_MAINT_PASSWORD=m pw", "MAINT_DATABASE_URL=postgresql://his_maint:m%20pw@localhost:5432/his_dev", ""].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan).toMatchObject({ added: ["HIS_PATIENT_PASSWORD", "PATIENT_DATABASE_URL"], changed: [], removed: [] });
    expect(plan.text).toBe(`${text}HIS_PATIENT_PASSWORD=fixed-password\nPATIENT_DATABASE_URL=postgresql://his_patient:fixed-password@localhost:5432/his_dev\n`);
    expect(onlyAppends(text, plan)).toBe(true);
  });

  it("never rewrites an existing PATIENT_DATABASE_URL, and fills an empty one from the his_patient password", () => {
    const kept = [...OLD.slice(0, -1), "HIS_PATIENT_PASSWORD=new pw", "PATIENT_DATABASE_URL=postgresql://his_patient:old@elsewhere/x", ""].join("\n");
    expect(parseEnv(planEnvFile(kept, fixed).text).get("PATIENT_DATABASE_URL")).toBe("postgresql://his_patient:old@elsewhere/x");
    const empty = [...OLD.slice(0, -1), "HIS_PATIENT_PASSWORD=p pw", "PATIENT_DATABASE_URL=", ""].join("\n");
    const plan = planEnvFile(empty, fixed);
    expect(plan.changed).toEqual(["PATIENT_DATABASE_URL"]);
    expect(parseEnv(plan.text).get("PATIENT_DATABASE_URL")).toBe("postgresql://his_patient:p%20pw@localhost:5432/his_dev");
  });

  it("fills an empty TOTP_ENC_KEY= line in place", () => {
    const text = [...OLD.slice(0, 12), "TOTP_ENC_KEY=", ...OLD.slice(12)].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan).toMatchObject({ added: NEW_LOGINS, changed: ["TOTP_ENC_KEY"], removed: [] });
    expect(plan.text).toBe(text.replace("TOTP_ENC_KEY=\n", () => "TOTP_ENC_KEY=FIXEDTOTP\n") + MAINT_TAIL);
    expect(onlyAppends(text, plan)).toBe(false);
  });

  it("reports (by name) a connection string it would rewrite, and is then not append-only", () => {
    const text = OLD.map((l) => (l.startsWith("DATABASE_URL=") ? "DATABASE_URL=postgresql://elsewhere/x" : l)).join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.changed).toEqual(["DATABASE_URL"]);
    expect(onlyAppends(text, plan)).toBe(false);
  });

  it("reports (by name) obsolete keys and repeated defaults it would drop", () => {
    const text = [...OLD.slice(0, -1), "JWT_KID=old", "JWT_ISSUER=his-api", "JWT_AUDIENCE=custom", ""].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.removed).toEqual(["JWT_KID", "JWT_ISSUER"]);
    expect(plan.text).toContain("JWT_AUDIENCE=custom");
    expect(plan.text).not.toMatch(/JWT_KID|JWT_ISSUER/);
    expect(onlyAppends(text, plan)).toBe(false);
  });

  it("notices a repeated key whose first line it would rewrite", () => {
    const text = [...OLD.slice(0, 3), "PORT=3000", ...OLD.slice(3)].join("\n");
    const plan = planEnvFile(text, fixed);
    expect(plan.changed).toEqual([]);
    expect(onlyAppends(text, plan)).toBe(false);
  });
});

describe("planEnvFile on the example (a first run)", () => {
  it("fills every secret, including TOTP_ENC_KEY, where the example puts it", () => {
    const plan = planEnvFile(example, fixed);
    const env = parseEnv(plan.text);
    expect(env.get("TOTP_ENC_KEY")).toBe("FIXEDTOTP");
    expect(env.get("HIS_APP_PASSWORD")).toBe("fixed-password");
    expect(env.get("DATABASE_URL")).toBe("postgresql://his_app:fixed-password@localhost:5432/his_dev");
    expect(env.get("PATIENT_DATABASE_URL")).toBe("postgresql://his_patient:fixed-password@localhost:5432/his_dev");
    expect(plan.added).toEqual([]);
    expect(plan.text.indexOf("TOTP_ENC_KEY=")).toBeGreaterThan(plan.text.indexOf("CSRF_SECRET="));
  });

  it("with the real makers, writes a TOTP_ENC_KEY the API accepts (and different each run)", () => {
    const one = parseEnv(planEnvFile(example).text);
    const two = parseEnv(planEnvFile(example).text);
    expect(one.get("TOTP_ENC_KEY")).not.toBe(two.get("TOTP_ENC_KEY"));
    const config = loadConfig({ ...Object.fromEntries(one), NODE_ENV: "test", APP_ORIGINS: "http://localhost:5173" });
    expect(config.TOTP_ENC_KEY.symmetricKeySize).toBe(32);
  });

  it("the real TOTP key maker gives 32 random bytes in base64", () => {
    const key = secretMakers.totpEncKey();
    expect(key).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(key, "base64")).toHaveLength(32);
  });
});
