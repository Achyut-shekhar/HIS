// The new-password rule is written once: the password change form and API use
// it through changePasswordRequest, and the demo seed checks DEMO_PASSWORD with it.
// The two-step login contracts are tried with the values a careless or hostile
// client could send: look-alike digits and letters, hidden characters, both
// factors at once, oversized input and unknown keys.
import { describe, expect, it } from "vitest";
import {
  changePasswordRequest,
  formatRecoveryCode,
  loginVerifyRequest,
  mfaEnrolConfirmRequest,
  mfaEnrolStartRequest,
  newPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  reauthRequest,
  REAUTH_MAX_AGE_SEC,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_LENGTH,
  recoveryCode,
  recoveryCodesRequest,
  TOTP_DIGITS,
  TOTP_STEP_SEC,
  totpCode,
} from "./auth.js";

const TOTP_MESSAGE = "Enter the 6-digit code from your authenticator app";
const RECOVERY_MESSAGE = "A recovery code has 10 letters and digits from 2 to 7, as printed";

function errorsOf(schema, value) {
  const r = schema.safeParse(value);
  if (r.success) return null;
  const out = {};
  for (const i of r.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

describe("newPassword", () => {
  it(`takes ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters and nothing else`, () => {
    expect([PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH]).toEqual([12, 256]);
    expect(newPassword.safeParse("a".repeat(PASSWORD_MIN_LENGTH)).success).toBe(true);
    expect(newPassword.safeParse("a".repeat(PASSWORD_MAX_LENGTH)).success).toBe(true);
    expect(newPassword.safeParse("a".repeat(PASSWORD_MIN_LENGTH - 1)).success).toBe(false);
    expect(newPassword.safeParse("a".repeat(PASSWORD_MAX_LENGTH + 1)).success).toBe(false);
    expect(newPassword.safeParse("").success).toBe(false);
    expect(newPassword.safeParse(12345678901234).success).toBe(false);
  });

  it("is the rule changePasswordRequest applies to the new password", () => {
    const issues = (np) => changePasswordRequest.safeParse({ currentPassword: "current one", newPassword: np }).error?.issues ?? [];
    expect(issues("a".repeat(PASSWORD_MIN_LENGTH - 1))).toMatchObject([{ path: ["newPassword"], message: `Use at least ${PASSWORD_MIN_LENGTH} characters` }]);
    expect(issues("a".repeat(PASSWORD_MAX_LENGTH + 1))).toMatchObject([{ path: ["newPassword"] }]);
    expect(issues("a".repeat(PASSWORD_MIN_LENGTH))).toEqual([]);
  });
});

describe("two-step login constants", () => {
  it("are the spec's: 6 digits, 30-second steps, 10 codes of 10 base32 characters, re-authentication within 5 minutes", () => {
    expect([TOTP_DIGITS, TOTP_STEP_SEC, RECOVERY_CODE_COUNT, RECOVERY_CODE_LENGTH, REAUTH_MAX_AGE_SEC]).toEqual([6, 30, 10, 10, 300]);
    expect(RECOVERY_CODE_ALPHABET).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567");
  });
});

describe("totpCode", () => {
  it("is exactly 6 ASCII digits once spaces are removed", () => {
    expect(totpCode.parse("123456")).toBe("123456");
    expect(totpCode.parse(" 123 456 ")).toBe("123456");
    expect(totpCode.parse("000000")).toBe("000000");
    expect(totpCode.parse("12\t34\n56")).toBe("123456");
  });

  it.each([
    ["five digits", "12345"],
    ["seven digits", "1234567"],
    ["a letter", "12345a"],
    ["a hyphen", "123-456"],
    ["a dot", "123.456"],
    ["a sign", "+12345"],
    ["Arabic-Indic digits", "\u0661\u0662\u0663\u0664\u0665\u0666"],
    ["Devanagari digits", "\u0967\u0968\u0969\u096A\u096B\u096C"],
    ["full-width digits", "\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16"],
    ["a zero-width space", "123\u200B456"],
    ["a NUL", "123456\u0000"],
    ["empty", ""],
    ["oversized", "1".repeat(10_000)],
  ])("refuses %s", (_label, value) => {
    expect(errorsOf(totpCode, value)).toEqual({ "": [TOTP_MESSAGE] });
  });

  it.each([null, undefined, 123456, true, ["123456"], { code: "123456" }])("refuses %j (not a string)", (value) => {
    expect(errorsOf(totpCode, value)).toEqual({ "": [TOTP_MESSAGE] });
  });
});

describe("recoveryCode", () => {
  it("is 10 base32 characters; dashes, spaces and letter case are ignored; parses to the bare upper-case form", () => {
    expect(recoveryCode.parse("ABCDE-FGH27")).toBe("ABCDEFGH27");
    expect(recoveryCode.parse("abcde-fgh27")).toBe("ABCDEFGH27");
    expect(recoveryCode.parse(" abcde fgh27 ")).toBe("ABCDEFGH27");
    expect(recoveryCode.parse("ab-cd-ef-gh-27")).toBe("ABCDEFGH27");
    expect(recoveryCode.parse("ABCDEFGH27")).toBe("ABCDEFGH27");
  });

  it.each([
    ["nine characters", "ABCDE-FGH2"],
    ["eleven characters", "ABCDE-FGH234"],
    ["a 0, 1, 8 or 9 (not base32)", "ABCDE-FGH01"],
    ["an 8 or 9", "ABCDE-FGH89"],
    ["an underscore", "ABCDE_FGH27"],
    ["padding", "ABCDEFGH2="],
    ["the dotless i, which upper-cases to I", "\u0131BCDE-FGH27"],
    ["the long s, which upper-cases to S", "\u017FBCDE-FGH27"],
    ["the Kelvin sign", "\u212ABCDE-FGH27"],
    ["Cyrillic letters that look Latin", "\u0410\u0412CDE-FGH27"],
    ["full-width letters", "\uFF21BCDE-FGH27"],
    ["a zero-width space", "ABCDE\u200BFGH27"],
    ["a text-direction override", "ABCDE-FGH27\u202E"],
    ["empty", ""],
    ["oversized", "A".repeat(10_000)],
  ])("refuses %s", (_label, value) => {
    expect(errorsOf(recoveryCode, value)).toEqual({ "": [RECOVERY_MESSAGE] });
  });

  it.each([null, undefined, 1234567890, ["ABCDEFGH27"]])("refuses %j (not a string)", (value) => {
    expect(errorsOf(recoveryCode, value)).toEqual({ "": [RECOVERY_MESSAGE] });
  });

  it("formatRecoveryCode shows a parsed code as XXXXX-XXXXX and refuses anything else", () => {
    expect(formatRecoveryCode("ABCDEFGH27")).toBe("ABCDE-FGH27");
    expect(formatRecoveryCode(recoveryCode.parse(formatRecoveryCode("ZZZZZ22222")))).toBe("ZZZZZ-22222");
    for (const bad of ["abcdefgh27", "ABCDE-FGH27", "ABCDEFGH2", "ABCDEFGH01", null, 42]) {
      expect(() => formatRecoveryCode(bad), String(bad)).toThrow(TypeError);
    }
  });
});

describe("loginVerifyRequest", () => {
  it("takes the code or a recovery code", () => {
    expect(loginVerifyRequest.parse({ code: "123 456" })).toEqual({ code: "123456" });
    expect(loginVerifyRequest.parse({ recoveryCode: "abcde-fgh27" })).toEqual({ recoveryCode: "ABCDEFGH27" });
  });

  it("needs exactly one of them", () => {
    expect(errorsOf(loginVerifyRequest, {})).toEqual({ code: ["Enter the 6-digit code or a recovery code"] });
    expect(errorsOf(loginVerifyRequest, { code: "123456", recoveryCode: "ABCDEFGH27" })).toEqual({
      recoveryCode: ["Enter the code or a recovery code, not both"],
    });
  });

  it("refuses a bad code on its own field, and any other key", () => {
    expect(errorsOf(loginVerifyRequest, { code: "12345" })).toEqual({ code: [TOTP_MESSAGE] });
    expect(errorsOf(loginVerifyRequest, { recoveryCode: "ABCDEFGH01" })).toEqual({ recoveryCode: [RECOVERY_MESSAGE] });
    for (const extra of [{ username: "itadmin" }, { userId: "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c" }, { challenge: "x" }]) {
      expect(loginVerifyRequest.safeParse({ code: "123456", ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
    expect(loginVerifyRequest.safeParse(JSON.parse('{"__proto__": {"code": "123456"}}')).success).toBe(false);
  });
});

describe("enrolment, recovery codes and re-authentication", () => {
  it("enrol start and new recovery codes take no fields", () => {
    for (const schema of [mfaEnrolStartRequest, recoveryCodesRequest]) {
      expect(schema.parse({})).toEqual({});
      expect(schema.safeParse({ secret: "JBSWY3DPEHPK3PXP" }).success).toBe(false);
      expect(schema.safeParse({ userId: "8f3b1c2a-1d2e-4f5a-9b6c-7d8e9f0a1b2c" }).success).toBe(false);
    }
  });

  it("enrol confirm takes the first code, and never a secret", () => {
    expect(mfaEnrolConfirmRequest.parse({ code: "654321" })).toEqual({ code: "654321" });
    expect(errorsOf(mfaEnrolConfirmRequest, {})).toEqual({ code: [TOTP_MESSAGE] });
    expect(mfaEnrolConfirmRequest.safeParse({ code: "654321", secret: "JBSWY3DPEHPK3PXP" }).success).toBe(false);
  });

  it("reauth takes the password, and at most one of the code and a recovery code", () => {
    expect(reauthRequest.parse({ password: "correct horse battery" })).toEqual({ password: "correct horse battery" });
    expect(reauthRequest.parse({ password: "pw", code: "123 456" })).toEqual({ password: "pw", code: "123456" });
    expect(reauthRequest.parse({ password: "pw", recoveryCode: "abcde-fgh27" })).toEqual({ password: "pw", recoveryCode: "ABCDEFGH27" });
    expect(errorsOf(reauthRequest, { password: "pw", code: "123456", recoveryCode: "ABCDEFGH27" })).toEqual({
      recoveryCode: ["Enter the code or a recovery code, not both"],
    });
  });

  it("reauth refuses a missing or oversized password, without echoing it", () => {
    expect(Object.keys(errorsOf(reauthRequest, {}))).toEqual(["password"]);
    expect(errorsOf(reauthRequest, { password: "" })).toEqual({ password: ["Enter your password"] });
    const long = "p".repeat(PASSWORD_MAX_LENGTH + 1);
    const errors = errorsOf(reauthRequest, { password: long });
    expect(Object.keys(errors)).toEqual(["password"]);
    expect(JSON.stringify(errors)).not.toContain("ppppp");
    expect(reauthRequest.safeParse({ password: "pw", username: "someone_else" }).success).toBe(false);
  });
});
