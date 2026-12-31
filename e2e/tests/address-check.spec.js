// The journeys' check that no password, one-time password, two-step secret,
// code or recovery code reaches an address (support/journey.js secretsIn).
// No browser.
import { expect, test } from "@playwright/test";
import { secretsIn } from "../support/journey.js";

const ID = "3f8a1234-5678-4abc-9def-123456789abc"; // holds 123456 and 567890 inside its hex groups

test("address check: whole 6-digit codes, secrets and recovery codes in any spelling; a UUID is not a code", () => {
  expect(secretsIn(`http://localhost:5174/admin/logins/${ID}`, ["123456", "567890", "345678"])).toEqual([]);
  expect(secretsIn("http://localhost:5174/api/v1/auth/login/verify?code=123456", ["123456"])).toEqual(["123456"]);
  expect(secretsIn("http://localhost:5174/login/verify#123456", ["123456"])).toEqual(["123456"]);
  expect(secretsIn("http://localhost:5174/x?c=ABCDE-FGH23", ["ABCDE-FGH23"])).toEqual(["ABCDE-FGH23"]);
  expect(secretsIn("http://localhost:5174/x?c=abcdefgh23", ["ABCDE-FGH23"])).toEqual(["ABCDE-FGH23"]);
  expect(secretsIn("http://localhost:5174/x?s=jbsw%20y3dp", ["JBSWY3DP"])).toEqual(["JBSWY3DP"]); // URL-encoded, spaced, lower case
  expect(secretsIn("http://localhost:5174/x?p=Ab_cD-eF", ["Ab_cD-eF"])).toEqual(["Ab_cD-eF"]);
  expect(secretsIn("http://localhost:5174/x?p=%E0%A4", ["Ab_cD-eF"])).toEqual([]); // not decodable: checked as it is
});
