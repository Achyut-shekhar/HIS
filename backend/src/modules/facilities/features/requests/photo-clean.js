// Cleaning a request photo before it is stored (spec E2a): the bytes are recognised by their first bytes (never the Content-Type header), parsed as the container they claim to be, stripped of
// everything that is not needed to show the picture (a phone's GPS position, camera, owner, time, thumbnails), and cut at the end of the image so nothing is hidden behind it. A file that does not
// parse cleanly is refused. Pure JavaScript, no image library (so no decoding and no re-encoding: the picture's pixels are untouched).
//   JPEG  keeps the segments a still picture uses (SOFn, DHT, DAC, SOS, DQT, DRI, APP0), drops APP1..APP15 (EXIF, XMP, ICC, Adobe, ...) and COM, refuses any other marker; refuses a file with no frame header, no scan or no end-of-image marker; drops what follows the end marker.
//   PNG   keeps IHDR, PLTE, IDAT, IEND and the rendering chunks tRNS, gAMA, cHRM, sRGB, sBIT, bKGD, pHYs; drops tEXt, zTXt, iTXt, eXIf, tIME, iCCP, sPLT, hIST, the animation chunks and any
//         other ancillary chunk; verifies every chunk's CRC; refuses an unknown critical chunk; drops what follows IEND.
//   WebP  keeps VP8X, ICCP, ALPH, VP8, VP8L, ANIM, ANMF; drops EXIF, XMP and any other chunk, clears the EXIF and XMP flags of VP8X and rewrites the RIFF size.
// Cost: an ICC colour profile (JPEG, PNG) is dropped, so a wide-gamut photo can look slightly flat; acceptable for a photo of a fault.
import { crc32 } from "node:zlib";
import { sniffPhotoType } from "@his/shared/facilities-rules";

/** The photo is not a clean JPEG, PNG or WebP (the route answers 415 photo_not_image). */
export class PhotoRefused extends Error {
  constructor(reason) {
    super(`photo refused: ${reason}`);
    this.reason = reason;
  }
}
const refuse = (reason) => {
  throw new PhotoRefused(reason);
};

// ---- JPEG
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
// FC-P3: only the markers a still picture uses are kept (SOFn, DHT, DAC, SOS, DQT, DRI, APP0); any other (reserved 02..BF, JPG, JPGn, DNL, DHP, EXP, ...) refuses the file.
const JPEG_KEEP = new Set([...SOF, 0xc4, 0xcc, 0xda, 0xdb, 0xdd, 0xe0]);
const dropsJpegSegment = (marker) => (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

function cleanJpeg(b) {
  const out = [Buffer.from([0xff, 0xd8])];
  let i = 2;
  let sawFrame = false;
  let sawScan = false;
  for (;;) {
    // A marker: FF xx, possibly after fill bytes (FF FF ...).
    if (i >= b.length) refuse("jpeg: no end of image");
    if (b[i] !== 0xff) refuse("jpeg: expected a marker");
    while (i < b.length && b[i] === 0xff) i += 1;
    if (i >= b.length) refuse("jpeg: no end of image");
    const marker = b[i];
    i += 1;
    if (marker === 0x00) refuse("jpeg: bad marker");
    if (marker === 0xd9) {
      // End of image: everything after it is dropped.
      if (!sawFrame || !sawScan) refuse("jpeg: no picture data");
      out.push(Buffer.from([0xff, 0xd9]));
      return Buffer.concat(out);
    }
    if (marker === 0xd8) refuse("jpeg: second start of image");
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from([0xff, marker])); // no length
      continue;
    }
    if (i + 2 > b.length) refuse("jpeg: truncated segment");
    const length = b.readUInt16BE(i);
    if (length < 2 || i + length > b.length) refuse("jpeg: bad segment length");
    const segment = b.subarray(i - 2, i + length); // FF marker + length + data
    i += length;
    if (SOF.has(marker)) sawFrame = true;
    if (dropsJpegSegment(marker)) continue;
    // APP0 is kept only as a bare JFIF header (length 16, "JFIF\0", no thumbnail); any other APP0 (JFXX, a thumbnail, extra bytes) is dropped.
    if (marker === 0xe0 && !(length === 16 && b.toString("latin1", i - length + 2, i - length + 7) === "JFIF\0" && b[i - 2] === 0 && b[i - 1] === 0)) continue;
    if (!JPEG_KEEP.has(marker)) refuse("jpeg: a marker a still picture does not use");
    out.push(segment);
    if (marker === 0xda) {
      // Scan header; the entropy-coded data follows up to the next real marker (FF 00 is a stuffed byte, FF D0..D7 a restart).
      if (!sawFrame) refuse("jpeg: a scan before the frame header");
      sawScan = true;
      const start = i;
      while (i < b.length) {
        if (b[i] === 0xff) {
          const next = b[i + 1];
          if (next === undefined) refuse("jpeg: truncated scan");
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            i += 2;
            continue;
          }
          if (next === 0xff) {
            i += 1; // fill
            continue;
          }
          break;
        }
        i += 1;
      }
      out.push(b.subarray(start, i));
    }
  }
}

// ---- PNG
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "sBIT", "bKGD", "pHYs"]);

// FC-P3: the kept chunks with a fixed or bounded length (a longer one could carry hidden bytes).
const PNG_FIXED = { IHDR: [13], gAMA: [4], cHRM: [32], sRGB: [1], pHYs: [9], bKGD: [1, 2, 6] };
function pngLengthOk(type, length) {
  if (PNG_FIXED[type]) return PNG_FIXED[type].includes(length);
  if (type === "sBIT") return length >= 1 && length <= 4;
  if (type === "PLTE") return length >= 3 && length <= 768 && length % 3 === 0;
  if (type === "tRNS") return length >= 1 && length <= 256;
  return true;
}

function cleanPng(b) {
  const out = [PNG_SIGNATURE];
  let i = 8;
  let first = true;
  let sawData = false;
  for (;;) {
    if (i + 12 > b.length) refuse("png: no end chunk");
    const length = b.readUInt32BE(i);
    if (length > 0x7fffffff || i + 12 + length > b.length) refuse("png: bad chunk length");
    const type = b.toString("latin1", i + 4, i + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) refuse("png: bad chunk type");
    const body = b.subarray(i + 4, i + 8 + length); // type + data (what the CRC covers)
    if (crc32(body) !== b.readUInt32BE(i + 8 + length)) refuse("png: bad checksum");
    if (first && (type !== "IHDR" || length !== 13)) refuse("png: no header chunk");
    first = false;
    const chunk = b.subarray(i, i + 12 + length);
    i += 12 + length;
    if (type === "IEND") {
      if (length !== 0 || !sawData) refuse("png: no picture data");
      out.push(chunk);
      return Buffer.concat(out);
    }
    if (!pngLengthOk(type, length)) refuse("png: a chunk of a length its type does not have");
    if (type === "IDAT") sawData = true;
    if (PNG_KEEP.has(type)) out.push(chunk);
    else if (type[0] >= "A" && type[0] <= "Z") refuse("png: an unknown critical chunk"); // an uppercase first letter = critical
  }
}

// ---- WebP
const WEBP_KEEP = new Set(["VP8X", "ICCP", "ALPH", "VP8 ", "VP8L", "ANIM", "ANMF"]);
const WEBP_PICTURE = new Set(["VP8 ", "VP8L", "ANMF"]);
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

// FC-P3: inside an animation frame (16 bytes of frame header) only the picture sub-chunks are allowed; an EXIF or any other chunk nested there refuses the file.
const WEBP_FRAME_CHUNKS = new Set(["ALPH", "VP8 ", "VP8L"]);
function checkFrame(data) {
  if (data.length < 16) refuse("webp: bad animation frame");
  let j = 16;
  while (j < data.length) {
    if (j + 8 > data.length) refuse("webp: truncated frame chunk");
    const type = data.toString("latin1", j, j + 4);
    const size = data.readUInt32LE(j + 4);
    if (!WEBP_FRAME_CHUNKS.has(type) || j + 8 + size + (size & 1) > data.length) refuse("webp: a chunk a frame does not hold");
    j += 8 + size + (size & 1);
  }
}

function cleanWebp(b) {
  if (b.length < 20) refuse("webp: too short");
  const riffSize = b.readUInt32LE(4);
  if (riffSize < 12 || riffSize + 8 > b.length) refuse("webp: the declared size is longer than the file");
  const end = riffSize + 8; // anything after the RIFF is dropped
  const chunks = [];
  let i = 12;
  let sawPicture = false;
  while (i < end) {
    if (i + 8 > end) refuse("webp: truncated chunk header");
    const type = b.toString("latin1", i, i + 4);
    const size = b.readUInt32LE(i + 4);
    const padded = size + (size & 1);
    if (i + 8 + padded > end) refuse("webp: bad chunk length");
    if (WEBP_KEEP.has(type)) {
      const chunk = Buffer.from(b.subarray(i, i + 8 + padded));
      if (type === "VP8X") {
        if (size !== 10) refuse("webp: bad extended header");
        chunk[8] &= ~(VP8X_EXIF | VP8X_XMP);
      }
      if (type === "ANIM" && size !== 6) refuse("webp: bad animation header");
      if (type === "ANMF") checkFrame(b.subarray(i + 8, i + 8 + size));
      if (WEBP_PICTURE.has(type)) sawPicture = true;
      chunks.push(chunk);
    }
    i += 8 + padded;
  }
  if (!sawPicture) refuse("webp: no picture data");
  const body = Buffer.concat([Buffer.from("WEBP", "latin1"), ...chunks]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

/**
 * The cleaned photo: { mediaType, bytes } for a JPEG, PNG or WebP that parses; throws PhotoRefused otherwise.
 * The type comes from the magic bytes alone.
 */
export function cleanPhoto(input) {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const mediaType = sniffPhotoType(b);
  if (mediaType === null) refuse("not a JPEG, PNG or WebP");
  const bytes = mediaType === "image/jpeg" ? cleanJpeg(b) : mediaType === "image/png" ? cleanPng(b) : cleanWebp(b);
  return { mediaType, bytes };
}
