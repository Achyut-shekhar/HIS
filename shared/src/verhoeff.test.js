import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isVerhoeffValid, verhoeffCheckDigit, VERHOEFF_TABLES } from "./verhoeff.js";

const { D, P, INV } = VERHOEFF_TABLES;

/** 10 random digits (first 1-9) plus their check digit: the shape of a UHID. */
function randomCheckedNumber() {
  const body = String(randomInt(1_000_000_000, 10_000_000_000));
  return body + verhoeffCheckDigit(body);
}

describe("Verhoeff check digit", () => {
  // Published vectors and the spec's verified vectors. Known vectors are a weak
  // guard on the tables: a hand-copied table once had row 4 of the permutation
  // wrong and still passed every vector here; only the swap tests caught it.
  it.each([
    ["236", "3"],
    ["12345", "1"],
    ["142857", "0"],
    ["4821993701", "0"],
    ["1000000000", "8"],
    ["9999999999", "3"],
    ["123456789012", "0"],
    ["0", "4"],
    ["75872", "2"],
  ])("%s gets check digit %s", (digits, check) => {
    expect(verhoeffCheckDigit(digits)).toBe(check);
    expect(isVerhoeffValid(digits + check)).toBe(true);
  });

  it("accepts the example UHID 48219937010 and refuses 48219937016", () => {
    expect(isVerhoeffValid("48219937010")).toBe(true);
    expect(isVerhoeffValid("48219937016")).toBe(false);
  });

  const sample = () => Array.from({ length: 2000 }, randomCheckedNumber);

  it("catches every single-digit typo on 2,000 random UHIDs", () => {
    const missed = [];
    let tried = 0;
    for (const n of sample()) {
      expect(isVerhoeffValid(n)).toBe(true);
      for (let i = 0; i < n.length; i++) {
        for (let d = 0; d <= 9; d++) {
          if (String(d) === n[i]) continue;
          const typo = n.slice(0, i) + d + n.slice(i + 1);
          tried++;
          if (isVerhoeffValid(typo)) missed.push(typo);
        }
      }
    }
    expect(tried).toBe(2000 * 11 * 9);
    expect(missed).toEqual([]);
  });

  it("catches every swap of two neighbouring digits on 2,000 random UHIDs", () => {
    const missed = [];
    let tried = 0;
    for (const n of sample()) {
      for (let i = 0; i < n.length - 1; i++) {
        if (n[i] === n[i + 1]) continue;
        const swapped = n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2);
        tried++;
        if (isVerhoeffValid(swapped)) missed.push(swapped);
      }
    }
    expect(tried).toBeGreaterThan(2000 * 8); // about 9 of the 10 neighbour pairs differ
    expect(missed).toEqual([]);
  });

  it("catches every neighbour swap of every digit pair at every position (exhaustive, 11 digits)", () => {
    // Detection does not depend on the other digits (cancellation in a group),
    // so one context per position and pair decides it. Positions count from
    // the right; positions 0-9 cover every residue of the 8-cycle.
    const missed = [];
    for (let pos = 0; pos < 10; pos++) {
      for (let a = 0; a <= 9; a++) {
        for (let b = 0; b <= 9; b++) {
          if (a === b) continue;
          // digits[k] is position k from the right; a filler digit elsewhere makes the number valid.
          const filler = pos === 0 ? 2 : 0;
          const base = Array(11).fill(0);
          base[pos] = a;
          base[pos + 1] = b;
          let valid = null;
          for (let f = 0; f <= 9 && !valid; f++) {
            base[filler] = f;
            const s = base.toReversed().join("");
            if (isVerhoeffValid(s)) valid = s;
          }
          expect(valid, `no valid filler for pos ${pos}, ${a}${b}`).not.toBeNull();
          const digits = [...valid].reverse();
          [digits[pos], digits[pos + 1]] = [digits[pos + 1], digits[pos]];
          const swapped = digits.reverse().join("");
          if (isVerhoeffValid(swapped)) missed.push(swapped);
        }
      }
    }
    expect(missed).toEqual([]);
  });

  it("refuses anything that is not a string of digits, including the empty string", () => {
    for (const bad of ["", "12a", " 123", "12 3", "-12", "٣٤٥", "１２３", 12345, null, undefined, ["1", "2"]]) {
      expect(() => verhoeffCheckDigit(bad), String(bad)).toThrow(TypeError);
    }
    for (const bad of ["", "7", "12a3", "4821 9937 010", "4821-9937-010", "٤٨٢١٩٩٣٧٠١٠", "４８２１９９３７０１０", 48219937010, null, undefined]) {
      expect(isVerhoeffValid(bad), String(bad)).toBe(false);
    }
  });
});

describe("Verhoeff tables (computed from their definitions)", () => {
  const range = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const isPermutation = (row) => [...row].sort((x, y) => x - y).join() === range.join();

  it("D is the group D5: identity 0, every element invertible, associative, not commutative", () => {
    for (const j of range) {
      expect(D[0][j]).toBe(j);
      expect(D[j][0]).toBe(j);
      expect(isPermutation(D[j]), `row ${j}`).toBe(true);
      expect(isPermutation(range.map((k) => D[k][j])), `column ${j}`).toBe(true);
      expect(D[j][INV[j]]).toBe(0);
      expect(D[INV[j]][j]).toBe(0);
    }
    for (const a of range) for (const b of range) for (const c of range) {
      if (D[D[a][b]][c] !== D[a][D[b][c]]) expect.fail(`not associative at ${a},${b},${c}`);
    }
    expect(D[1][5]).not.toBe(D[5][1]);
  });

  it("P[i] is sigma to the power i, and sigma to the 8th is the identity", () => {
    expect(P).toHaveLength(8);
    expect(P[0]).toEqual(range);
    expect(P[1]).toEqual([1, 5, 7, 6, 2, 8, 3, 0, 9, 4]);
    for (let i = 0; i < 8; i++) {
      expect(isPermutation(P[i]), `P[${i}]`).toBe(true);
      expect(P[(i + 1) % 8]).toEqual(P[i].map((x) => P[1][x]));
    }
  });

  it("neighbouring digits never commute: every adjacent swap changes the result at every position", () => {
    // With D a group, a swap of a and b at positions i and i+1 goes undetected
    // only if P[i][a]*P[i+1][b] equals P[i][b]*P[i+1][a]. Checking every case
    // proves detection for numbers of any length.
    const commuting = [];
    for (let i = 0; i < 8; i++) {
      for (const a of range) for (const b of range) {
        if (a !== b && D[P[i][a]][P[(i + 1) % 8][b]] === D[P[i][b]][P[(i + 1) % 8][a]]) commuting.push([i, a, b]);
      }
    }
    expect(commuting).toEqual([]);
  });

  it("is read-only", () => {
    expect(() => {
      D[4][2] = 0;
    }).toThrow(TypeError);
    expect(() => {
      P.push([]);
    }).toThrow(TypeError);
    expect(D[4][2]).toBe(1);
  });
});
