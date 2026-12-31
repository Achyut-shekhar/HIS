// Synthetic photos for the request photo tests (slice 32): valid JPEG and PNG structure with metadata a phone would write (GPS position, make and model), and a JPEG of an exact size.
import { crc32 } from "node:zlib";

export const GPS = Buffer.from("GPSLatitude 29.9457 N GPSLongitude 78.1642 E Make Apple Model iPhone 15");
const seg = (marker, data) => {
  const b = Buffer.alloc(4 + data.length);
  b[0] = 0xff;
  b[1] = marker;
  b.writeUInt16BE(data.length + 2, 2);
  data.copy(b, 4);
  return b;
};
export const exifSegment = seg(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), GPS]));
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const jfif = seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"));
const dqt = seg(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 7)]));
const sof0 = seg(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
const dht = seg(0xc4, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(16, 0), Buffer.from([1])]));
const sos = seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0]));

/** A JPEG with `extra` segments (for example the EXIF with GPS) after JFIF; `scanBytes` of entropy data (default 4) so its size can be chosen. */
export function jpeg(extra = [], scanBytes = 4) {
  const scan = Buffer.concat([Buffer.from([0x12, 0xff, 0x00, 0x34]), Buffer.alloc(Math.max(0, scanBytes - 4), 0x55)]);
  return Buffer.concat([SOI, jfif, ...extra, dqt, sof0, dht, sos, scan, EOI]);
}
/** A JPEG of exactly `size` bytes with no metadata. */
export function jpegOfSize(size) {
  const base = jpeg([], 4).length;
  return jpeg([], 4 + (size - base));
}

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const pngChunk = (type, data = Buffer.alloc(0)) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "latin1"), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
};
/** A PNG with `extra` chunks after IHDR. */
export const png = (extra = []) =>
  Buffer.concat([SIG, pngChunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), ...extra, pngChunk("IDAT", Buffer.from([0x78, 0x9c, 1, 2, 3, 4])), pngChunk("IEND")]);
