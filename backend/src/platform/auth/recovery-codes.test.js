// Recovery codes (D9): 10 codes of 10 base32 characters, shown XXXXX-XXXXX,
// stored as argon2id hashes, matched in the parsed form the shared contract
// produces. No database.
import { describe, expect, it } from "vitest";
import { RECOVERY_CODE_COUNT, recoveryCode } from "@his/shared/contracts/auth";
import { matchRecoveryCode, newRecoveryCodes } from "./recovery-codes.js";

const parsed = (formatted) => recoveryCode.parse(formatted);

describe("recovery codes", () => {
  it("a set is 10 distinct XXXXX-XXXXX codes and their argon2id hashes, never the codes themselves", async () => {
    const { codes, hashes } = await newRecoveryCodes();
    expect(RECOVERY_CODE_COUNT).toBe(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(hashes).toHaveLength(10);
    for (const h of hashes) {
      expect(h.startsWith("$argon2id$")).toBe(true);
      expect(h).toContain("m=65536,t=3,p=1"); // the password parameters
    }
    const joined = hashes.join(" ");
    for (const c of codes) {
      expect(joined).not.toContain(c);
      expect(joined).not.toContain(parsed(c));
    }
  });

  it("matches a code as typed (any case, spaces, dash) to its stored hash, and nothing else", async () => {
    const { codes, hashes } = await newRecoveryCodes(3);
    const stored = hashes.map((codeHash, i) => ({ id: `id-${i}`, codeHash }));
    expect(await matchRecoveryCode(stored, parsed(codes[1]))).toBe("id-1");
    expect(await matchRecoveryCode(stored, parsed(` ${codes[2].toLowerCase().replace("-", " - ")} `))).toBe("id-2");
    const other = (await newRecoveryCodes(1)).codes[0];
    expect(await matchRecoveryCode(stored, parsed(other))).toBeNull();
    // Only the parsed form is ever compared: the formatted one, or nothing, matches nothing.
    expect(await matchRecoveryCode(stored, codes[0])).toBeNull();
    expect(await matchRecoveryCode(stored, undefined)).toBeNull();
    expect(await matchRecoveryCode([], parsed(codes[0]))).toBeNull();
  });

  it("a damaged stored hash is a non-match, not an error", async () => {
    const { codes } = await newRecoveryCodes(1);
    expect(await matchRecoveryCode([{ id: "x", codeHash: "$argon2id$broken" }], parsed(codes[0]))).toBeNull();
  });
});
