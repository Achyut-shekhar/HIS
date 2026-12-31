// @vitest-environment jsdom
// The Background jobs screen (slice 17): schedules in words, runs, overdue in red, the link to a census day, no buttons.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { jobRunCounts } from "@his/shared/contracts/census";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const run = (over = {}) => ({ id: "00000000-0000-4000-8000-0000000000a1", runKey: "2026-12-17", status: "SUCCEEDED", startedAt: "2026-12-17T18:35:00.000Z", finishedAt: "2026-12-17T18:36:00.000Z", claimedBy: "worker-1", counts: jobRunCounts.parse({ lines: 31, charges: 29, exceptions: 2 }), errorCode: null, ...over });
const job = (over = {}) => ({
  name: "inpatient.midnight_census",
  label: "Midnight census",
  schedule: "Every day at 00:05",
  cron: "5 0 * * *",
  keyKind: "DATE",
  lastRun: run(),
  lastSuccessAt: "2026-12-17T18:36:00.000Z",
  overdue: false,
  overdueKeys: [],
  deadlineText: "Due by 02:00 the next day",
  link: "census",
  runs: [run()],
  ...over,
});
const jobs = (list) => ({ body: { now: "2026-12-18T05:00:00.000Z", refreshSeconds: 60, jobs: list } });

describe("Background jobs", () => {
  it("shows the schedule in words, the runs and a link to the census day", async () => {
    mockApi({
      "GET /auth/me": me(["platform.jobs.read"]),
      "GET /platform/jobs": jobs([job(), job({ name: "platform.purge_refresh_tokens", label: "Clear old sign-in tokens", schedule: "Every day at 03:30", link: null, deadlineText: null, runs: [run({ runKey: "2026-12-17", status: "SKIPPED", counts: {}, errorCode: null })] })]),
    });
    renderApp({ path: "/admin/jobs" });
    const census = await screen.findByLabelText("Midnight census");
    expect(census.textContent).toContain("Every day at 00:05");
    expect(census.textContent).toContain("Due by 02:00 the next day");
    expect(census.textContent).toContain("lines: 31, charges: 29, exceptions: 2");
    expect(within(census).getByRole("link", { name: "Open the census of 2026-12-17" }).getAttribute("href")).toBe("/inpatient/census/2026-12-17");
    const purge = screen.getByLabelText("Clear old sign-in tokens");
    expect(within(purge).queryByRole("link")).toBeNull();
    expect(purge.textContent).toContain("Skipped");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryAllByRole("button").filter((b) => /run|retry/i.test(b.textContent))).toHaveLength(0);
  });

  it("shows an overdue job in red with the keys that were not done", async () => {
    mockApi({
      "GET /auth/me": me(["platform.jobs.read"]),
      "GET /platform/jobs": jobs([job({ overdue: true, overdueKeys: ["2026-12-16"], lastRun: null, lastSuccessAt: null, runs: [] })]),
    });
    renderApp({ path: "/admin/jobs" });
    expect(await screen.findByText("1 job is overdue.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Not done: 2026-12-16")).toBeTruthy();
    expect(screen.getAllByText("Never")).toHaveLength(2);
    expect(screen.getByText("No runs yet.")).toBeTruthy();
  });

  it("is closed to a user without the permission", async () => {
    mockApi({ "GET /auth/me": me(["platform.users.read"]) });
    renderApp({ path: "/admin/jobs" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });

  it("shows a run that needs review in orange with its counts in words and a link to Not billed", async () => {
    const review = run({ id: "00000000-0000-4000-8000-0000000000a2", runKey: "2026-12-17", status: "NEEDS_REVIEW", counts: { DONE_NO_CHARGE: 2, DONE_AFTER_REVERSAL: 0, EXCEPTION_WAITING: 1 } });
    mockApi({
      "GET /auth/me": me(["platform.jobs.read"]),
      "GET /platform/jobs": jobs([job({ name: "billing.not_billed_check", label: "Not billed check", schedule: "Every day at 02:00", link: "not_billed", deadlineText: null, lastRun: review, runs: [review] })]),
    });
    renderApp({ path: "/admin/jobs" });
    const card = await screen.findByLabelText("Not billed check");
    expect(card.textContent).toContain("Needs review");
    expect(card.textContent).toContain("done, no charge: 2, done after reversal: 0, exceptions waiting: 1");
    expect(within(card).getByText(/Needs review: 2026-12-17/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Open Not billed" }).getAttribute("href")).toBe("/billing/not-billed");
    expect(screen.getByText("1 job needs review.", { exact: false })).toBeTruthy();
    expect(screen.queryByText("Overdue")).toBeNull();
  });
});
