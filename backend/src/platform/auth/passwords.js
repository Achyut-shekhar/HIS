// argon2id password hashing (64 MiB, 3 passes, ~90 ms). Never call these inside
// a database transaction: they would hold a connection for the whole hash.
import { hash, verify } from "@node-rs/argon2";

const OPTIONS = { algorithm: 2 /* Argon2id */, memoryCost: 65536, timeCost: 3, parallelism: 1 };

export function hashPassword(password) {
  return hash(password, OPTIONS);
}

let dummyHash;

/**
 * Verifies a password. With no stored hash (unknown user, or a user who cannot
 * log in) it still runs one verify against a dummy hash, so response time does
 * not reveal which usernames exist.
 */
export async function verifyPassword(storedHash, password) {
  if (!storedHash) {
    dummyHash ??= await hash("dummy password for timing", OPTIONS);
    await verify(dummyHash, password).catch(() => false);
    return false;
  }
  return verify(storedHash, password).catch(() => false);
}
