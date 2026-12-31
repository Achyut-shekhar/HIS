// The username offered when IT creates a login: "first.last" from the staff
// member's name, lower-case ASCII letters only (accents dropped). IT may
// change it; the contract decides what is allowed. Pure.
import { newUsername, USERNAME_MAX_LENGTH } from "@his/shared/contracts/admin";

/** A suggested username for `fullName`, or "" when none fits the rule (IT types one). */
export function suggestUsername(fullName) {
  const words = String(fullName ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  const base = words.length === 1 ? words[0] : `${words[0]}.${words.at(-1)}`;
  const cut = base.slice(0, USERNAME_MAX_LENGTH).replace(/[._-]+$/, "");
  return newUsername.safeParse(cut).success ? cut : "";
}
