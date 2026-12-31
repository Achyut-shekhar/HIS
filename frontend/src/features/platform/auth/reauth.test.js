// withReauth: a write refused with reauth_required asks for the password once
// and is sent again exactly once; anything else is the write's own outcome.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api.js";
import { notConfirmed, withReauth } from "./reauth.js";

const refused = () => new ApiError({ code: "reauth_required", title: "Confirm it is you to continue" }, 403);

describe("withReauth", () => {
  it("passes a success through without asking", async () => {
    const send = vi.fn().mockResolvedValue({ ok: 1 });
    const confirm = vi.fn();
    await expect(withReauth(send, confirm)).resolves.toEqual({ ok: 1 });
    expect(send).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("passes any other refusal through without asking", async () => {
    const err = new ApiError({ code: "last_admin" }, 409);
    const send = vi.fn().mockRejectedValue(err);
    const confirm = vi.fn();
    await expect(withReauth(send, confirm)).rejects.toBe(err);
    expect(send).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("on reauth_required asks, then sends once more and gives that answer", async () => {
    const send = vi.fn().mockRejectedValueOnce(refused()).mockResolvedValueOnce({ oneTimePassword: "x" });
    const confirm = vi.fn().mockResolvedValue(true);
    await expect(withReauth(send, confirm)).resolves.toEqual({ oneTimePassword: "x" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("sends at most twice: a second reauth_required is the answer, never a third send or a second question", async () => {
    const second = refused();
    const send = vi.fn().mockRejectedValueOnce(refused()).mockRejectedValueOnce(second).mockResolvedValue({ ok: 1 });
    const confirm = vi.fn().mockResolvedValue(true);
    await expect(withReauth(send, confirm)).rejects.toBe(second);
    expect(send).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("cancelled: the first refusal is the answer and nothing is sent again", async () => {
    const first = refused();
    const send = vi.fn().mockRejectedValueOnce(first).mockResolvedValue({ ok: 1 });
    const confirm = vi.fn().mockResolvedValue(false);
    const err = await withReauth(send, confirm).catch((e) => e);
    expect(err).toBe(first);
    expect(notConfirmed(err)).toBe(true);
    expect(send).toHaveBeenCalledOnce();
  });
});
