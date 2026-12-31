// @vitest-environment jsdom
// The badge says why a request cannot be approved, in words, for the slice 27 codes (BI-A9).
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { BlockedBadge } from "./RequestStatus.jsx";

describe("BlockedBadge words for the billing kinds", () => {
  it.each([
    ["payer_change_stale", "payer change no longer allowed"],
    ["package_changed", "package changed"],
    ["claim_close_stale", "claim changed"],
    ["rate_contract_changed", "rate contract changed"],
    ["stock_changed", "stock moved"],
    ["encounter_ended", "visit or admission ended"],
    ["item_changed", "medicine changed"],
  ])("%s is not the generic text", (code, words) => {
    render(
      <MantineProvider>
        <BlockedBadge blockedBy={code} />
      </MantineProvider>,
    );
    expect(screen.getByText(new RegExp(words)).textContent).not.toBe("Cannot be approved");
  });
});
