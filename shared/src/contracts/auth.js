// Request schemas for /api/v1/auth, shared by the API (validation) and the web
// app (form validation), so a rule is written once. Messages never repeat the
// typed value: a code or a password must not reach a log or a screen twice.
import { z } from "zod";
import { emptyRequest, hold } from "./common.js";

const username = z
  .string()
  .trim()
  .min(1, "Enter your username")
  .max(64)
  .transform((s) => s.toLowerCase());

export const PASSWORD_MIN_LENGTH = 12;
// Long passphrases are allowed; the cap only stops oversized inputs to argon2.
export const PASSWORD_MAX_LENGTH = 256;

const password = z.string().min(1, "Enter your password").max(PASSWORD_MAX_LENGTH);

/** The rule for a new password, wherever one is set (a password change, and the demo seed's DEMO_PASSWORD). */
export const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH);

export const loginRequest = z.object({ username, password }).strict();

export const changePasswordRequest = z
  .object({
    currentPassword: password,
    newPassword,
  })
  .strict()
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: "The new password must differ from the current one",
    path: ["newPassword"],
  });

// ---- Two-step login (TOTP, RFC 6238) and re-authentication

export const TOTP_DIGITS = 6;
export const TOTP_STEP_SEC = 30;
/** Recovery codes issued at enrolment and on regeneration, each usable once. */
export const RECOVERY_CODE_COUNT = 10;
/** Characters in a recovery code (RFC 4648 base32), shown as XXXXX-XXXXX. */
export const RECOVERY_CODE_LENGTH = 10;
export const RECOVERY_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Sensitive actions need the password (and code) confirmed this recently, in seconds (D6). */
export const REAUTH_MAX_AGE_SEC = 300;

const TOTP_MESSAGE = "Enter the 6-digit code from your authenticator app";
/** A TOTP code: exactly 6 ASCII digits once spaces are removed ("123 456" is fine). */
export const totpCode = z
  .string({ error: TOTP_MESSAGE })
  .max(32, hold(TOTP_MESSAGE))
  .overwrite((s) => s.replace(/\s+/g, ""))
  .regex(/^[0-9]{6}$/, TOTP_MESSAGE);

const RECOVERY_MESSAGE = "A recovery code has 10 letters and digits from 2 to 7, as printed";
/**
 * A recovery code: 10 base32 characters, dashes and spaces ignored, any
 * letter case. Checked as typed (ASCII only), then upper-cased, so Unicode
 * case mapping can never turn another character into a code letter (the
 * Turkish dotless i upper-cases to I). Parses to the 10 characters alone,
 * upper-case, without the dash: the form to hash and compare.
 */
export const recoveryCode = z
  .string({ error: RECOVERY_MESSAGE })
  .max(40, hold(RECOVERY_MESSAGE))
  .overwrite((s) => s.replace(/[\s-]+/g, ""))
  .regex(/^[A-Za-z2-7]{10}$/, hold(RECOVERY_MESSAGE))
  .overwrite((s) => s.toUpperCase());

/** A recovery code as shown and printed: XXXXX-XXXXX. Throws on anything but the parsed form of recoveryCode. */
export function formatRecoveryCode(code) {
  if (typeof code !== "string" || !/^[A-Z2-7]{10}$/.test(code)) throw new TypeError("formatRecoveryCode needs a parsed recovery code");
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

const NOT_BOTH = "Enter the code or a recovery code, not both";

/** POST /auth/login/verify: the second step, with { code } or { recoveryCode }. */
export const loginVerifyRequest = z
  .object({ code: totpCode.optional(), recoveryCode: recoveryCode.optional() })
  .strict()
  .refine((v) => v.code !== undefined || v.recoveryCode !== undefined, {
    error: "Enter the 6-digit code or a recovery code",
    path: ["code"],
  })
  .refine((v) => v.code === undefined || v.recoveryCode === undefined, { error: NOT_BOTH, path: ["recoveryCode"] });

/** POST /auth/mfa/enrol/start: no fields. Answers { secret, otpauthUri }. */
export const mfaEnrolStartRequest = emptyRequest;

/** POST /auth/mfa/enrol/confirm: the first code from the new authenticator. */
export const mfaEnrolConfirmRequest = z.object({ code: totpCode }).strict();

/** POST /auth/mfa/recovery-codes: no fields (needs a recent re-authentication). */
export const recoveryCodesRequest = emptyRequest;

/**
 * POST /auth/reauth: the password, and the code or a recovery code when the
 * user has two-step login (the server decides whether one is required).
 */
export const reauthRequest = z
  .object({ password, code: totpCode.optional(), recoveryCode: recoveryCode.optional() })
  .strict()
  .refine((v) => v.code === undefined || v.recoveryCode === undefined, { error: NOT_BOTH, path: ["recoveryCode"] });
