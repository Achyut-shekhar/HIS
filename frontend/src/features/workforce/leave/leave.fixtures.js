// Synthetic data and a strict fake API for the leave, swap and My shifts tests (slice 30, leave builder). Every answer is parsed with the shared answer
// schema (shared/src/contracts/workforce.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the
// header's exact paths (or the few existing routes the screens also call), and a call to anything else fails the test.
import { expect } from "vitest";
import {
  coverOptionsAnswer,
  leave as leaveSchema,
  leaveAnswer,
  leaveApprovalDetail,
  leaveRequestedAnswer,
  leavesAnswer,
  myLeaveAnswer,
  myShiftsAnswer,
  swap as swapSchema,
  swapAgreedAnswer,
  swapAnswer,
  swapApprovalDetail,
  swapOptionsAnswer,
  swapsAnswer,
} from "@his/shared/contracts/workforce";
import { mockApi } from "../../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const ME_STAFF = uuid("5a01");

export const staffRef = (n, fullName, over = {}) => ({ id: uuid(`5a${n}`), fullName, employeeNo: `EMP-${9000 + Number(n)}`, designation: "Staff Nurse", ...over });
export const ME = staffRef("01", "Zq Meena Rawat");
export const OTHER = staffRef("02", "Zq Kavita Negi");
export const THIRD = staffRef("03", "Zq Asha Bisht");

export const entryRef = (n, date, shift, over = {}) => {
  const start = { MORNING: "02:30:00", EVENING: "08:30:00", NIGHT: "14:30:00", GENERAL: "03:30:00" }[shift];
  const end = { MORNING: "08:30:00", EVENING: "14:30:00", NIGHT: "02:30:00", GENERAL: "11:30:00" }[shift];
  const endDate = shift === "NIGHT" ? new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : date;
  return { entryId: uuid(`e${n}`), rosterId: uuid("c1"), scopeName: "Zq Ward", date, shift, startsAt: `${date}T${start}.000Z`, endsAt: `${endDate}T${end}.000Z`, ...over };
};

export const leaveOf = (over = {}) =>
  leaveSchema.parse({
    id: uuid("1e1"),
    staff: ME,
    type: "CASUAL",
    from: "2026-12-30",
    to: "2026-12-31",
    status: "WAITING",
    reason: null,
    requestedByName: "Zq Meena Rawat",
    requestedByYou: true,
    shifts: [],
    uncoveredCount: 0,
    approvalRequestId: uuid("a1"),
    decidedByName: null,
    decidedAt: null,
    cancelReason: null,
    createdAt: "2026-12-22T04:00:00.000Z",
    youCan: { cancel: false, decide: false },
    ...over,
  });

export const swapOf = (over = {}) =>
  swapSchema.parse({
    id: uuid("5f1"),
    status: "PROPOSED",
    proposer: OTHER,
    partner: ME,
    give: entryRef("1", "2026-12-28", "MORNING"),
    take: null,
    approvalRequestId: null,
    decidedByName: null,
    createdAt: "2026-12-22T04:00:00.000Z",
    youCan: { agree: true, decline: true, withdraw: false },
    ...over,
  });

export const myShift = (n, date, shift, over = {}) => ({ ...entryRef(n, date, shift), status: "ON_DUTY", source: "PLANNED", youCan: { proposeSwap: true }, ...over });

// ---- Answers, validated
const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  myShifts: (shifts, from = "2026-12-22", to = "2027-01-18") => ok(myShiftsAnswer, { staff: ME, from, to, shifts }),
  myLeave: (leave) => ok(myLeaveAnswer, { leave }),
  mySwaps: (swaps) => ok(swapsAnswer, { swaps }),
  coverOptions: (staff, shifts) => ok(coverOptionsAnswer, { staff, shifts }),
  coverShift: (n, date, shift, options, over = {}) => ({ ...entryRef(n, date, shift), published: true, options, ...over }),
  leaveRequested: (leave) => ok(leaveRequestedAnswer, { leave, approvalRequest: { id: uuid("a1") } }, 201),
  leaves: (leave, nextCursor = null) => ok(leavesAnswer, { leave, nextCursor }),
  leave: (leave) => ok(leaveAnswer, { leave }),
  swapOptions: (entry, partners) => ok(swapOptionsAnswer, { entry, partners }),
  swapCreated: (swap) => ok(swapAnswer, { swap }, 201),
  swap: (swap) => ok(swapAnswer, { swap }),
  swapAgreed: (swap) => ok(swapAgreedAnswer, { swap, approvalRequest: { id: uuid("a2") } }),
  leaveDetail: (leave, extra = {}) => leaveApprovalDetail.parse({ leave, ...extra }),
  swapDetail: (swap, extra = {}) => swapApprovalDetail.parse({ swap, ...extra }),
};

// ---- The routes a leave test may fake: the header's exact paths (a query only where the header has one), and the existing routes the screens also use
const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/approvals\/inbox$/,
  new RegExp(`^GET /approvals/${ID}$`),
  new RegExp(`^POST /approvals/${ID}/withdraw$`),
  /^GET \/hr\/staff\?q=[^&]+$/,
  /^GET \/hr\/me\/leave$/,
  /^POST \/hr\/me\/leave$/,
  /^POST \/hr\/me\/leave\/cover-options$/,
  /^POST \/hr\/leave$/,
  /^POST \/hr\/leave\/cover-options$/,
  /^POST \/hr\/leave\/search$/,
  new RegExp(`^GET /hr/leave/${ID}$`),
  new RegExp(`^POST /hr/leave/${ID}/cancel$`),
  /^GET \/hr\/me\/shifts\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
  /^GET \/hr\/me\/swaps$/,
  /^POST \/hr\/swaps\/options$/,
  /^POST \/hr\/swaps$/,
  new RegExp(`^POST /hr/swaps/${ID}/(agree|decline|withdraw)$`),
];
export const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

/** mockApi over `routes`, refusing at once a route that is not one of the contract's; check(): every call made was to a known route. */
export function strictApi(routes) {
  for (const key of Object.keys(routes)) expect(isKnownRoute(key), `${key} is not a route of the contract header`).toBe(true);
  const api = mockApi(routes);
  return {
    ...api,
    check: () => {
      for (const c of api.calls) if (c.path !== "/auth/csrf") expect(isKnownRoute(`${c.method} ${c.path}`), `unexpected call ${c.method} ${c.path}`).toBe(true);
    },
  };
}
