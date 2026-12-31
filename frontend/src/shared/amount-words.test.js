// Amounts in words on a receipt: the Indian way (thousand, lakh, crore), from
// integer paise, never a float.
import { describe, expect, it } from "vitest";
import { amountInWords } from "./amount-words.js";

describe("amountInWords", () => {
  it.each([
    [0, "Rupees Zero Only"],
    [5, "Rupees Zero and Five Paise Only"],
    [100, "Rupees One Only"],
    [1_000, "Rupees Ten Only"],
    [1_900, "Rupees Nineteen Only"],
    [2_000, "Rupees Twenty Only"],
    [4_500, "Rupees Forty Five Only"],
    [50_000, "Rupees Five Hundred Only"],
    [70_000, "Rupees Seven Hundred Only"],
    [125_050, "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only"],
    [100_001, "Rupees One Thousand and One Paise Only"],
    [10_000_000, "Rupees One Lakh Only"],
    [12_345_678, "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only"],
    [99_99_999_99, "Rupees Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine and Ninety Nine Paise Only"],
    [1_000_000_000, "Rupees One Crore Only"],
    [1_000_000_100, "Rupees One Crore One Only"],
    [2_50_00_000_00, "Rupees Two Crore Fifty Lakh Only"],
    [1_00_00_00_000_00, "Rupees One Hundred Crore Only"],
  ])("%i paise -> %s", (paise, words) => {
    expect(amountInWords(paise)).toBe(words);
  });

  it.each([12.5, -1, NaN, "500", null, Number.MAX_SAFE_INTEGER + 1])("refuses %s", (value) => {
    expect(() => amountInWords(value)).toThrow(TypeError);
  });
});
