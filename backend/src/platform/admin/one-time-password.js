// One-time passwords (decision D4): made by the server when a login is
// created or its password reset, never chosen by the administrator. 15
// random bytes as base64url give 20 characters from the demo seed's alphabet
// (A-Z, a-z, 0-9, - and _), 120 bits. The value goes back once in the
// response that made it (the API answers no-store) and is otherwise only
// ever kept as its argon2id hash: never logged, never in an error, an audit
// row, a security event or an idempotency record. The login must change it
// at the first login (mustChangePassword).
import { randomBytes } from "node:crypto";
import { newPassword } from "@his/shared/contracts/auth";

export const ONE_TIME_PASSWORD_LENGTH = 20;
export const ONE_TIME_PASSWORD_ALPHABET = /^[A-Za-z0-9_-]+$/;

/** A new one-time password. */
export function newOneTimePassword() {
  const password = randomBytes(15).toString("base64url");
  // Cannot fail; checked so a change to either rule fails loudly, not silently.
  if (password.length !== ONE_TIME_PASSWORD_LENGTH || !ONE_TIME_PASSWORD_ALPHABET.test(password) || !newPassword.safeParse(password).success) {
    throw new Error("newOneTimePassword: the password does not meet the rule for a new password");
  }
  return password;
}
