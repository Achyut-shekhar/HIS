// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { formatRupees, Money, RUPEE } from "./Money.jsx";
import "../test/render.jsx";

const show = (ui) => render(<MantineProvider env="test">{ui}</MantineProvider>);

describe("Money", () => {
  it("shows paise as rupees with the Indian grouping, in tabular figures", () => {
    show(<Money paise={125050} />);
    const el = screen.getByText(`${RUPEE}1,250.50`);
    expect(el.style.fontVariantNumeric).toBe("tabular-nums");
  });

  it("groups lakhs and crores, and keeps two decimals", () => {
    expect(formatRupees(1_000_000_000)).toBe(`${RUPEE}1,00,00,000.00`);
    expect(formatRupees(5)).toBe(`${RUPEE}0.05`);
    expect(formatRupees(0)).toBe(`${RUPEE}0.00`);
  });

  it("shows the empty text when there is no amount", () => {
    show(<Money paise={null} empty="No price" />);
    expect(screen.getByText("No price")).toBeTruthy();
  });

  it("refuses anything but whole paise", () => {
    expect(() => formatRupees(12.5)).toThrow(TypeError);
    expect(() => formatRupees(-1)).toThrow(TypeError);
  });
});
