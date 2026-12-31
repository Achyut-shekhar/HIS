// Cleaning a request photo (slice 32, spec E2a): metadata is stripped by parsing the container (JPEG segments, PNG chunks, WebP chunks) in pure JavaScript, the end of the image cuts
// whatever follows it, and a file that does not parse cleanly is refused. The pictures here are synthetic (valid structure, arbitrary pixel data): the parser never decodes pixels.
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cleanPhoto, PhotoRefused } from "./photo-clean.js";

const GPS = Buffer.from("GPSLatitude 29.9457 N GPSLongitude 78.1642 E Make Apple Model iPhone 15");
const has = (bytes, needle) => Buffer.from(bytes).includes(needle);

// ---- JPEG builders
const seg = (marker, data) => {
  const b = Buffer.alloc(4 + data.length);
  b[0] = 0xff;
  b[1] = marker;
  b.writeUInt16BE(data.length + 2, 2);
  data.copy(b, 4);
  return b;
};
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const jfif = seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"));
const exif = seg(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), GPS]));
const xmp = seg(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GPS/>", "latin1"));
const icc = seg(0xe2, Buffer.from("ICC_PROFILE\0\x01\x01 profile bytes", "latin1"));
const adobe = seg(0xee, Buffer.from("Adobe\0\x64\x80\0\0\0\0", "latin1"));
const comment = seg(0xfe, Buffer.from("taken on my phone at the clinic", "latin1"));
const dqt = seg(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 7)]));
const sof0 = seg(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
const dht = seg(0xc4, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(16, 0), Buffer.from([1])]));
const sos = seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0]));
const entropy = (n = 4) => Buffer.concat([Buffer.from([0x12, 0xff, 0x00, 0x34]), Buffer.alloc(n - 4 > 0 ? n - 4 : 0, 0x55)]);
const jpeg = (...parts) => Buffer.concat([SOI, ...parts]);
const goodJpeg = (extra = []) => jpeg(jfif, ...extra, dqt, sof0, dht, sos, entropy(), EOI);

describe("JPEG", () => {
  it("is stored without the EXIF (GPS, make and model), XMP, ICC, Adobe and comment segments, and keeps the picture's own segments", () => {
    const out = cleanPhoto(goodJpeg([exif, xmp, icc, adobe, comment]));
    expect(out.mediaType).toBe("image/jpeg");
    for (const secret of [GPS, Buffer.from("Exif"), Buffer.from("xmpmeta"), Buffer.from("ICC_PROFILE"), Buffer.from("Adobe"), Buffer.from("clinic")]) expect(has(out.bytes, secret)).toBe(false);
    expect(out.bytes.equals(goodJpeg())).toBe(true); // exactly the picture without the metadata
  });

  it("cuts everything after the end of image: a script or a second picture hidden behind it", () => {
    const polyglot = Buffer.concat([goodJpeg(), Buffer.from("<script>alert(1)</script>")]);
    const out = cleanPhoto(polyglot);
    expect(has(out.bytes, Buffer.from("<script>"))).toBe(false);
    expect(out.bytes.equals(goodJpeg())).toBe(true);
  });

  it("keeps stuffed bytes and restart markers inside the scan, and fill bytes before a marker", () => {
    const scan = Buffer.concat([Buffer.from([0x01, 0xff, 0x00, 0xff, 0xd0, 0x02, 0xff, 0xff])]);
    const file = jpeg(jfif, dqt, sof0, dht, sos, scan, EOI);
    expect(cleanPhoto(file).bytes.includes(Buffer.from([0xff, 0x00, 0xff, 0xd0]))).toBe(true);
  });

  it("is refused when it has no end of image, no frame, no scan, a bad segment length, a second start, or is truncated", () => {
    const refused = (b) => expect(() => cleanPhoto(b)).toThrow(PhotoRefused);
    refused(jpeg(jfif, dqt, sof0, dht, sos, entropy())); // no EOI
    refused(jpeg(jfif, dqt, dht, sos, entropy(), EOI)); // no frame header
    refused(jpeg(jfif, dqt, sof0, dht, EOI)); // no scan
    refused(Buffer.concat([SOI, Buffer.from([0xff, 0xdb, 0xff, 0xff, 1, 2, 3])])); // a length longer than the file
    refused(Buffer.concat([SOI, Buffer.from([0xff, 0xdb, 0x00, 0x01, 1, 2, 3])])); // a length below 2
    refused(Buffer.concat([SOI, SOI, Buffer.from([0xff, 0xd9])]));
    refused(goodJpeg().subarray(0, 30));
    refused(Buffer.concat([SOI, Buffer.from([0xff, 0xe1])])); // a segment with no length
    refused(Buffer.from([0xff, 0xd8, 0xff]));
  });
});

// ---- PNG builders
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const chunk = (type, data = Buffer.alloc(0), badCrc = false) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((badCrc ? crc32(body) ^ 1 : crc32(body)) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
};
const ihdr = chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
const idat = chunk("IDAT", Buffer.from([0x78, 0x9c, 1, 2, 3, 4]));
const iend = chunk("IEND");
const goodPng = (extra = []) => Buffer.concat([SIG, ihdr, ...extra, idat, iend]);

describe("PNG", () => {
  it("is stored without tEXt, zTXt, iTXt, eXIf, tIME, iCCP and unknown ancillary chunks, and keeps IHDR, IDAT, IEND and the rendering chunks", () => {
    const keep = [chunk("gAMA", Buffer.from([0, 1, 0, 0])), chunk("pHYs", Buffer.alloc(9)), chunk("sRGB", Buffer.from([0]))];
    const drop = [
      chunk("tEXt", Buffer.from("Author\0Somebody at home")),
      chunk("zTXt", Buffer.from("Comment\0\0xx")),
      chunk("iTXt", Buffer.from("XML:com.adobe.xmp\0\0\0\0\0<GPS/>")),
      chunk("eXIf", GPS),
      chunk("tIME", Buffer.from([7, 232, 12, 23, 10, 0, 0])),
      chunk("iCCP", Buffer.from("profile\0\0data")),
      chunk("prVt", Buffer.from("private ancillary")),
    ];
    const out = cleanPhoto(goodPng([...keep, ...drop]));
    expect(out.mediaType).toBe("image/png");
    expect(out.bytes.equals(goodPng(keep))).toBe(true);
    expect(has(out.bytes, GPS)).toBe(false);
    expect(has(out.bytes, Buffer.from("Somebody"))).toBe(false);
  });

  it("cuts what follows IEND", () => {
    const out = cleanPhoto(Buffer.concat([goodPng(), Buffer.from("<html><script>x</script></html>")]));
    expect(out.bytes.equals(goodPng())).toBe(true);
  });

  it("is refused with a bad checksum, no header chunk, no IDAT, no IEND, an unknown critical chunk, or a chunk longer than the file", () => {
    const refused = (b) => expect(() => cleanPhoto(b)).toThrow(PhotoRefused);
    refused(Buffer.concat([SIG, chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), true), idat, iend]));
    refused(Buffer.concat([SIG, idat, ihdr, iend]));
    refused(Buffer.concat([SIG, ihdr, iend]));
    refused(Buffer.concat([SIG, ihdr, idat]));
    refused(goodPng([chunk("ABCD", Buffer.from("critical but unknown"))]));
    refused(Buffer.concat([SIG, ihdr, Buffer.from([0x7f, 0xff, 0xff, 0xff, 0x49, 0x44, 0x41, 0x54])]));
    refused(Buffer.concat([SIG, Buffer.from([0, 0, 0, 5])]));
  });
});

// ---- WebP builders
const riff = (...chunks) => {
  const body = Buffer.concat([Buffer.from("WEBP", "latin1"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};
const wchunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
};
const vp8x = (flags) => wchunk("VP8X", Buffer.concat([Buffer.from([flags, 0, 0, 0]), Buffer.from([0, 0, 0, 0, 0, 0])]));
const vp8 = wchunk("VP8 ", Buffer.from([1, 2, 3, 4, 5]));
const exifChunk = wchunk("EXIF", Buffer.concat([Buffer.from("Exif\0\0"), GPS]));
const xmpChunk = wchunk("XMP ", Buffer.from("<x:xmpmeta GPS/>"));

describe("WebP", () => {
  it("is stored without EXIF and XMP chunks, the VP8X flags for them cleared, the RIFF size right, and the rest kept", () => {
    const out = cleanPhoto(riff(vp8x(0x08 | 0x04 | 0x20), wchunk("ICCP", Buffer.from("icc!")), exifChunk, xmpChunk, vp8));
    expect(out.mediaType).toBe("image/webp");
    expect(has(out.bytes, GPS)).toBe(false);
    expect(has(out.bytes, Buffer.from("xmpmeta"))).toBe(false);
    expect(out.bytes.readUInt32LE(4)).toBe(out.bytes.length - 8);
    expect(out.bytes[20]).toBe(0x20); // only the ICC flag is left
    expect(out.bytes.equals(riff(vp8x(0x20), wchunk("ICCP", Buffer.from("icc!")), vp8))).toBe(true);
  });

  it("keeps a plain lossy picture as it is, and cuts bytes after the RIFF", () => {
    const plain = riff(vp8);
    expect(cleanPhoto(Buffer.concat([plain, Buffer.from("trailing <script>")])).bytes.equals(plain)).toBe(true);
  });

  it("is refused with no picture chunk, a chunk longer than the file, a RIFF size longer than the file, or a truncated header", () => {
    const refused = (b) => expect(() => cleanPhoto(b)).toThrow(PhotoRefused);
    refused(riff(vp8x(0), exifChunk));
    const bad = riff(vp8);
    bad.writeUInt32LE(9999, 16);
    refused(bad);
    const long = riff(vp8);
    long.writeUInt32LE(5000, 4);
    refused(long);
    refused(Buffer.from("RIFF\x04\0\0\0WEBP", "latin1"));
  });
});

describe("what is not an image", () => {
  it("HTML, SVG, PDF, a script, a ZIP, an empty file and random bytes are refused whatever they pretend to be", () => {
    for (const text of ["<html><body>hi</body></html>", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "%PDF-1.7 ...", "GIF89a....", "PK\x03\x04zip", "", "\x00\x00\x00\x00"]) {
      expect(() => cleanPhoto(Buffer.from(text, "latin1"))).toThrow(PhotoRefused);
    }
  });
});
