// The request photo through the API (slice 32, spec E2a): a raw body on its own path (2 MB, any Content-Type), the type recognised by magic bytes, metadata stripped before it reaches the
// database (checked on the stored bytes), a non-image with an image Content-Type refused, 2 MB + 1 byte refused, one photo per request and only while NEW by the raiser, and the photo served
// only to those who may read the request, with the headers of E2a. The 100 kb JSON limit stays for every other route.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { PHOTO_MAX_BYTES } from "@his/shared/facilities-rules";
import { createTestContext, ownerExec } from "#test/helpers.js";
import { GPS, exifSegment, jpeg, jpegOfSize, png, pngChunk } from "#test/facilities-photo-fixtures.js";
import { assign, F, key, newRequest, requestBody, requestWorld } from "#test/facilities-request-fixtures.js";

let ctx;
let w;
const R = `${F}/requests`;
const put = (who, id, bytes, type = "image/jpeg") => who.browser.put(`${R}/${id}/photo`, bytes, { "Content-Type": type });
const stored = async (id) => (await ownerExec("SELECT bytes, media_type, byte_size, sha256 FROM fac_request_photo WHERE request_id = $1::uuid", [id])).rows[0];

beforeAll(async () => {
  ctx = await createTestContext();
  w = await requestWorld(ctx);
}, 120_000);
afterAll(async () => {
  await ctx?.close();
});

describe("uploading", () => {
  it("a JPEG with GPS and camera EXIF is stored without them (the bytes in the database hold no GPS or make), with the right type, size and hash", async () => {
    const r = await newRequest(w);
    const res = await put(w.raiser, r.id, jpeg([exifSegment]));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await stored(r.id);
    expect(row.media_type).toBe("image/jpeg");
    expect(Buffer.from(row.bytes).includes(GPS)).toBe(false);
    expect(Buffer.from(row.bytes).includes(Buffer.from("Exif"))).toBe(false);
    expect(Buffer.from(row.bytes).equals(jpeg())).toBe(true);
    expect(res.body).toEqual({ mediaType: "image/jpeg", byteSize: row.byte_size });
    const seen = (await w.raiser.browser.get(`${R}/${r.id}`)).body.request;
    expect(seen).toMatchObject({ hasPhoto: true, photo: { mediaType: "image/jpeg", byteSize: row.byte_size } });
    expect(seen.events.map((e) => e.kind)).toEqual(["RAISED", "PHOTO_ADDED"]);
    expect(seen.youCan.addPhoto).toBe(false);
    expect(JSON.stringify(seen)).not.toContain(row.sha256.trim()); // the bytes and hash never appear in JSON
  });

  it("a PNG with tEXt and eXIf chunks is stored without them, whatever Content-Type it was sent with", async () => {
    const r = await newRequest(w);
    const res = await put(w.raiser, r.id, png([pngChunk("tEXt", Buffer.from("Author\0Somebody")), pngChunk("eXIf", GPS)]), "text/plain");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await stored(r.id);
    expect(row.media_type).toBe("image/png");
    expect(Buffer.from(row.bytes).includes(GPS)).toBe(false);
    expect(Buffer.from(row.bytes).includes(Buffer.from("tEXt"))).toBe(false);
    expect(Buffer.from(row.bytes).equals(png())).toBe(true);
  });

  it("HTML, SVG and a script with an image Content-Type are refused (415 photo_not_image) and nothing is stored; so is an empty body", async () => {
    const r = await newRequest(w);
    for (const [text, type] of [
      ["<html><script>alert(1)</script></html>", "image/png"],
      ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', "image/svg+xml"],
      ["%PDF-1.4 fake", "image/jpeg"],
      ["GIF89a not supported", "image/gif"],
    ]) {
      const res = await put(w.raiser, r.id, Buffer.from(text), type);
      expect(res.status, text).toBe(415);
      expect(res.body.code).toBe(PROBLEM.PHOTO_NOT_IMAGE);
    }
    const empty = await w.raiser.browser.put(`${R}/${r.id}/photo`, Buffer.alloc(0), { "Content-Type": "image/png" });
    expect(empty.status).toBe(415);
    expect((await w.raiser.browser.put(`${R}/${r.id}/photo`, undefined)).status).toBe(415);
    expect(await stored(r.id)).toBeUndefined();
  });

  it("a JPEG that does not parse (truncated, no end marker, a lying length) is refused", async () => {
    const r = await newRequest(w);
    expect((await put(w.raiser, r.id, jpeg().subarray(0, 40))).status).toBe(415);
    expect((await put(w.raiser, r.id, jpeg().subarray(0, jpeg().length - 2))).status).toBe(415);
    expect((await put(w.raiser, r.id, png().subarray(0, 40), "image/png")).status).toBe(415);
  });

  it("exactly 2 MB is accepted and 2 MB + 1 byte is refused (413 photo_too_large) with nothing stored", async () => {
    const big = await newRequest(w);
    const exact = jpegOfSize(PHOTO_MAX_BYTES);
    expect(exact.length).toBe(PHOTO_MAX_BYTES);
    const ok = await put(w.raiser, big.id, exact);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.byteSize).toBe(PHOTO_MAX_BYTES);
    const r = await newRequest(w);
    const res = await put(w.raiser, r.id, jpegOfSize(PHOTO_MAX_BYTES + 1));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe(PROBLEM.PHOTO_TOO_LARGE);
    expect(await stored(r.id)).toBeUndefined();
  });

  it("one photo per request (409 photo_exists), only the raiser adds it (403 not_your_request), only while NEW (409 request_not_open), nobody else can see to add it (404)", async () => {
    const r = await newRequest(w);
    expect((await put(w.raiser2, r.id, jpeg())).status).toBe(404);
    expect((await put(w.manager, r.id, jpeg())).status).toBe(403);
    expect((await put(w.raiser, r.id, jpeg())).status).toBe(200);
    const again = await put(w.raiser, r.id, jpeg());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe(PROBLEM.PHOTO_EXISTS);
    const a = await newRequest(w);
    await assign(w, a);
    const late = await put(w.raiser, a.id, jpeg());
    expect(late.status).toBe(409);
    expect(late.body.code).toBe(PROBLEM.REQUEST_NOT_OPEN);
    expect((await put(w.raiser, randomUUID(), jpeg())).status).toBe(404);
  });

  it("a compressed body is refused, and every other route keeps the 100 kb JSON limit", async () => {
    const r = await newRequest(w);
    const gz = await w.raiser.browser.put(`${R}/${r.id}/photo`, jpeg(), { "Content-Type": "image/jpeg", "Content-Encoding": "gzip" });
    expect([400, 415]).toContain(gz.status);
    const huge = requestBody(w, { description: "x".repeat(150_000) });
    const res = await w.raiser.browser.post(R, huge, key());
    expect(res.status).toBe(413);
  });
});

describe("serving", () => {
  it("the photo goes to those who may read the request, with the stored type, nosniff, inline filename, no-store and the sandbox policy; others get 404", async () => {
    const r = await newRequest(w);
    expect((await w.raiser.browser.get(`${R}/${r.id}/photo`)).status).toBe(404); // none yet
    await put(w.raiser, r.id, png([pngChunk("tEXt", Buffer.from("Author\0Somebody"))]), "text/plain");
    await assign(w, r);
    const mine = await w.raiser.browser.get(`${R}/${r.id}/photo`);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("image/png");
    expect(mine.headers["x-content-type-options"]).toBe("nosniff");
    expect(mine.headers["content-disposition"]).toBe('inline; filename="request-photo.png"');
    expect(mine.headers["cache-control"]).toBe("no-store");
    expect(mine.headers["content-security-policy"]).toBe("default-src 'none'; img-src 'self'; sandbox");
    expect(Buffer.from(mine.body).equals(png())).toBe(true);
    for (const who of [w.manager, w.engineer, w.superintendent, w.technician, w.nurse]) expect((await who.browser.get(`${R}/${r.id}/photo`)).status, "may read").toBe(200);
    for (const who of [w.raiser2, w.tech2, w.nurseOther, w.desk]) expect((await who.browser.get(`${R}/${r.id}/photo`)).status, "may not read").toBe(404);
    expect((await w.manager.browser.get(`${R}/${randomUUID()}/photo`)).status).toBe(404);
  });
});
