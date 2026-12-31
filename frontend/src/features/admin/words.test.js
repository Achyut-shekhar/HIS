// The plain words of privileged access requests (spec section 10): who asks
// what, for whom; never an action or role code.
import { describe, expect, it } from "vitest";
import { PROFESSIONS, REGISTRATION_REVOKE_REASONS, REGISTRATION_STATUSES } from "@his/shared/contracts/hr";
import {
  expiresInWords,
  loginName,
  needsRegistrationWords,
  notInEffectWords,
  pendingActionWords,
  PRIVILEGED_OUTCOME_WORDS,
  privilegedAskWords,
  professionWords,
  refusalText,
  REGISTRATION_BLOCKED_WORDS,
  REGISTRATION_OUTCOME_WORDS,
  registrationRefusalText,
  registrationRequiredText,
  registrationStatusWords,
  revokeReasonWords,
  verifiedRegistrationWords,
} from "./words.js";

const target = { id: "t1", username: "zqmeena.zqpatel", displayName: "Zqmeena Zqpatel", staff: { fullName: "Zqmeena Zqpatel" } };
const requestedBy = { id: "r1", username: "zqit1", displayName: "Zqit One" };

describe("privileged access words", () => {
  it.each([
    [{ action: "GRANT_ROLE", role: { code: "it_admin", name: "IT administrator" }, unit: null }, "Zqit One asks to give IT administrator to Zqmeena Zqpatel (zqmeena.zqpatel)."],
    [{ action: "GRANT_ROLE", role: { code: "doctor", name: "Doctor" }, unit: { name: "Zqward three" } }, "Zqit One asks to give Doctor in Zqward three to Zqmeena Zqpatel (zqmeena.zqpatel)."],
    [{ action: "RESET_PASSWORD" }, "Zqit One asks to reset the password of Zqmeena Zqpatel (zqmeena.zqpatel)."],
    [{ action: "RESET_TWO_STEP" }, "Zqit One asks to reset two-step login of Zqmeena Zqpatel (zqmeena.zqpatel)."],
    [{ action: "SOMETHING_NEW" }, "Zqit One asks to change the access of Zqmeena Zqpatel (zqmeena.zqpatel)."],
  ])("%o", (detail, words) => {
    const text = privilegedAskWords({ target, requestedBy, ...detail });
    expect(text).toBe(words);
    expect(text).not.toMatch(/GRANT_ROLE|RESET_|SOMETHING_NEW|it_admin/);
  });

  it("falls back to the request's requester, then to Someone", () => {
    expect(privilegedAskWords({ action: "RESET_PASSWORD", target }, "Zqit Two")).toBe("Zqit Two asks to reset the password of Zqmeena Zqpatel (zqmeena.zqpatel).");
    expect(privilegedAskWords({ action: "RESET_PASSWORD", target: null })).toBe("Someone asks to reset the password of a login.");
  });

  it("names a login by its person and username, or the username alone", () => {
    expect(loginName({ username: "zqbot", displayName: "zqbot", staff: null })).toBe("zqbot");
    expect(loginName({ username: "zqasha", displayName: "Zqasha Zqrao", staff: null })).toBe("Zqasha Zqrao (zqasha)");
  });

  it("labels each waiting action, and an unknown one as a change of access", () => {
    expect(["GRANT_ROLE", "RESET_PASSWORD", "RESET_TWO_STEP", "X"].map(pendingActionWords)).toEqual(["Give a role", "Reset the password", "Reset two-step login", "Change access"]);
  });
});

describe("refusals in plain words", () => {
  it("separation of duties (D1) and a staff member who already has a login say what happened, never a code", () => {
    expect(refusalText({ code: "separation_of_duties", title: "x" })).toBe(
      "Not done: one login may not both keep staff records (HR) and give out logins or roles (IT). Revoke the other role first, or use another login.",
    );
    expect(refusalText({ code: "staff_has_login", title: "x" })).toBe("This staff member already has a login.");
  });
});

describe("professional registration words", () => {
  it("every profession, status and revoke reason has words, and never shows its code", () => {
    for (const p of PROFESSIONS) expect(professionWords(p)).not.toMatch(/^[A-Z_]+$/);
    for (const st of REGISTRATION_STATUSES) expect(registrationStatusWords(st)).not.toBe("Unknown");
    for (const r of REGISTRATION_REVOKE_REASONS) expect(revokeReasonWords(r)).not.toMatch(/_/);
    expect(REGISTRATION_STATUSES.map(registrationStatusWords)).toEqual(["Waiting for verification", "Verified", "Expired", "Name changed", "Revoked", "Rejected", "Withdrawn"]);
    expect(registrationStatusWords("SOMETHING_NEW")).toBe("Unknown");
    expect(professionWords("DENTAL")).toBe("Professional");
  });

  it.each([
    ["2026-12-27", "Expires in 12 days"],
    ["2026-12-16", "Expires in 1 day"],
    ["2026-12-15", "Expires after today"],
    [null, "Expires soon"],
  ])("last valid day %s, seen on 15 Dec 2026: %s", (validUntil, words) => {
    expect(expiresInWords(validUntil, "2026-12-15")).toBe(words);
  });

  it("the grant dialog and the login page", () => {
    expect(needsRegistrationWords("MEDICAL")).toBe("Needs a verified Medical (doctor) registration");
    expect(verifiedRegistrationWords({ profession: "PHARMACY", validUntil: "2027-03-31" })).toBe("Verified Pharmacy registration, valid until 31 Mar 2027");
    expect(verifiedRegistrationWords({ profession: "MEDICAL", validUntil: null })).toBe("Verified Medical (doctor) registration, no last valid day recorded");
    expect(notInEffectWords("MEDICAL")).toBe("Not in effect: no current Medical (doctor) registration");
    expect(notInEffectWords(undefined)).toBe("Not in effect: no current professional registration");
    expect(registrationRequiredText("PHARMACY")).toBe("Needs a verified Pharmacy registration. HR enters the registration on the staff record and a second person verifies it.");
  });

  it("refused registration writes in plain words, never a code", () => {
    const e = (code) => ({ name: "ApiError", code, message: "server words", problem: {} });
    expect(registrationRefusalText(e("self_change_forbidden"))).toBe("Nobody adds or revokes a registration on their own staff record. Ask someone else in HR.");
    expect(registrationRefusalText(e("conflict"))).toBe("Not sent: this staff member has left the hospital, so no new registration can be entered.");
    expect(registrationRefusalText(e("conflict"), { revoke: true })).toBe("Not done: this registration was never verified. Withdraw or reject its request instead.");
    expect(registrationRefusalText(e("reauth_required"), { revoke: true })).toBe("Not done: your password was not confirmed.");
    expect(registrationRefusalText(e("not_found"))).toBe("It is no longer there. Reload the page.");
    expect(registrationRefusalText(null)).toBeNull();
  });

  it("refused decisions in the kinds' own words", () => {
    expect(REGISTRATION_OUTCOME_WORDS.self_change_forbidden({})).toEqual({ message: "You cannot approve or reject a request about your own registration.", offerReject: false });
    expect(REGISTRATION_OUTCOME_WORDS.registration_expired({ validUntil: "2026-12-01" }).message).toContain("(1 Dec 2026)");
    expect(REGISTRATION_OUTCOME_WORDS.conflict({}).offerReject).toBe(true);
    expect(REGISTRATION_OUTCOME_WORDS.conflict({ reason: "staff_exited" }).message).toBe(
      "This staff member has left the hospital, so the registration cannot be verified. Reject it with a note.",
    );
    expect(REGISTRATION_OUTCOME_WORDS.conflict({ reason: "staff_renamed" })).toEqual({
      message: "The staff member's name was changed after this registration was entered, so it cannot be verified. Reject it; HR enters it again under the current name.",
      offerReject: true,
    });
    expect(REGISTRATION_BLOCKED_WORDS.staff_renamed).toBe("The staff member's name was changed after this registration was entered.");
    expect(PRIVILEGED_OUTCOME_WORDS.registration_required({ profession: "PHARMACY" }).message).toMatch(/^This role needs a verified Pharmacy registration/);
  });
});
