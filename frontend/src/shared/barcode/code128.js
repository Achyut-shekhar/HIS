// A small Code 128 (code set B) encoder for the sample label's barcode. Pure.
// Set B covers every printable ASCII character (space to ~), which is all a
// sample number ("SM-2627-000001") needs. No dependency is added.
//
//   encodeCode128("SM-2627-000001") -> "1101001000011..." (1 = bar, 0 = space, one character per module)
//
// A symbol is: Start B (104), the data characters (value = code - 32), a
// checksum ((104 + sum of value x position) mod 103) and Stop (106, 13 modules
// ending in a 2-module bar). Each symbol except Stop is 11 modules. A scanner
// needs a quiet zone of at least 10 modules on each side (the SVG adds it).

// Bar and space widths (bar first) of each value 0..106; 106 is the Stop pattern.
const PATTERNS = Object.freeze(
  [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
  ],
);

export const START_B = 104;
export const STOP = 106;
export const QUIET_ZONE_MODULES = 10;

/** The widths (bar, space, bar, ...) of symbol `value`, as a string of digits. */
export const patternOf = (value) => PATTERNS[value];

/** Whether `text` can be drawn: 1 to 40 printable ASCII characters. */
export const isEncodable = (text) => typeof text === "string" && /^[ -~]{1,40}$/.test(text);

/** The symbol values of `text`: Start B, the characters, the checksum, Stop. Throws for text that cannot be drawn. */
export function code128Values(text) {
  if (!isEncodable(text)) throw new TypeError("Code 128 (set B) draws 1 to 40 printable ASCII characters");
  const data = [...text].map((ch) => ch.charCodeAt(0) - 32);
  const checksum = data.reduce((sum, value, i) => sum + value * (i + 1), START_B) % 103;
  return [START_B, ...data, checksum, STOP];
}

/** The modules of `text` as a string of 1 (bar) and 0 (space), the quiet zone left out. */
export function encodeCode128(text) {
  let modules = "";
  for (const value of code128Values(text)) {
    [...PATTERNS[value]].forEach((width, i) => {
      modules += (i % 2 === 0 ? "1" : "0").repeat(Number(width));
    });
  }
  return modules; // the Stop pattern already ends with its 2-module bar
}

/** The bars as runs: [{ x, width }] in modules, from 0 (the quiet zone not counted), for drawing as rectangles. */
export function barRuns(modules) {
  const runs = [];
  let x = 0;
  while (x < modules.length) {
    if (modules[x] === "1") {
      let end = x;
      while (modules[end] === "1") end += 1;
      runs.push({ x, width: end - x });
      x = end;
    } else x += 1;
  }
  return runs;
}
