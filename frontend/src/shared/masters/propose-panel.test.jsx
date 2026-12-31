// @vitest-environment jsdom
// The panel's outcome survives a parent that re-keys it while the answer is on its way (a per-call mutate callback would be dropped).
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProposePanel } from "./ProposePanel.jsx";

function Parent({ propose, onSent }) {
  const [gen, setGen] = useState(0);
  return (
    <MantineProvider>
      <MemoryRouter>
        <ProposePanel
          key={gen}
          change={{ op: "X" }}
          check={{
            mutateAsync: vi.fn(),
            reset: vi.fn(),
            isPending: false,
            error: null,
          }}
          propose={propose}
          onSent={(a) => {
            onSent(a);
            setGen((g) => g + 1); // the page re-keys the form on the answer
          }}
        />
      </MemoryRouter>
    </MantineProvider>
  );
}

describe("ProposePanel", () => {
  it("reports the answer even when the parent re-keys the panel before the answer arrives", async () => {
    let resolve;
    const propose = {
      mutateAsync: vi.fn(() => new Promise((r) => (resolve = r))),
      reset: vi.fn(),
      isPending: false,
      error: null,
    };
    const onSent = vi.fn();
    const { unmount } = render(<Parent propose={propose} onSent={onSent} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Send for approval" }),
    );
    resolve({ request: { id: "r1" } });
    await vi.waitFor(() =>
      expect(onSent).toHaveBeenCalledWith({ request: { id: "r1" } }),
    );
    unmount();
  });
});
