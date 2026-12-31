// The suggested username: "first.last", or "" when nothing fits the rule.
import { describe, expect, it } from "vitest";
import { newUsername } from "@his/shared/contracts/admin";
import { suggestUsername } from "./username.js";

describe("suggestUsername", () => {
  it.each([
    ["Zqasha Devi Zqsharma", "zqasha.zqsharma"],
    ["Zqravi", "zqravi"],
    ["  zqmeena   zqpatel ", "zqmeena.zqpatel"],
    ["Zqjosé Zqmuñoz", "zqjose.zqmunoz"],
    ["Zq O'Zqbrien", "zq.zqbrien"],
    ["Zqanil Kumar-Zqrao", "zqanil.zqrao"],
  ])("%s -> %s", (name, username) => {
    expect(suggestUsername(name)).toBe(username);
    expect(newUsername.safeParse(username).success).toBe(true);
  });

  it("keeps to 32 characters and never ends with a dot", () => {
    const s = suggestUsername(`${"a".repeat(31)} ${"b".repeat(10)}`);
    expect(s.length).toBeLessThanOrEqual(32);
    expect(s).toBe("a".repeat(31));
  });

  it.each([["Admin"], ["Root"], ["Li"], [""], [null], ["123"], ["सुनील"]])("offers nothing for %s", (name) => {
    expect(suggestUsername(name)).toBe("");
  });
});
