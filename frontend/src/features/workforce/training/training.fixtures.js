// Synthetic data and a strict fake API for the training tests (slice 31, training builder). Every answer is parsed with the shared answer schema
// (shared/src/contracts/hr-lifecycle.js), so a fixture the contract would not send fails the test; every route the fake answers must be one of the header's
// exact paths (or the two existing reads the filters use), and a call to anything else fails the test.
import { expect } from "vitest";
import {
  completionAnswer,
  coursesAnswer,
  courseAnswer,
  dueAnswer,
  pickerAnswer,
  requirementAnswer,
  requirementsAnswer,
  sessionAnswer,
  sessionsAnswer,
  staffTrainingAnswer,
} from "@his/shared/contracts/hr-lifecycle";
import { mockApi } from "../../../test/render.jsx";

export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const staffRef = (n, fullName, over = {}) => ({ id: uuid(`5a${n}`), fullName, employeeNo: `EMP-${9000 + Number(n)}`, designation: "Staff Nurse", department: "Nursing", ...over });
export const ANITA = staffRef("01", "Zq Anita Rawat");
export const BINA = staffRef("02", "Zq Bina Negi");
export const CHETAN = staffRef("03", "Zq Chetan Bisht", { designation: "Medical Officer", department: "Medicine" });

export const BLS = { id: uuid("c01"), code: "BLS", name: "Basic life support" };
export const FIRE = { id: uuid("c02"), code: "FIRE", name: "Fire safety" };
export const courseOf = (c, over = {}) => ({ ...c, validityMonths: 24, active: true, version: 1, ...over });

export const sessionBase = (over = {}) => ({
  id: uuid("5e1"),
  course: BLS,
  startsAt: "2026-12-28T04:30:00.000Z",
  endsAt: "2026-12-28T07:30:00.000Z",
  place: "Zq Seminar Hall",
  trainer: "Zq Dr Trainer",
  capacity: 10,
  booked: 1,
  seatsLeft: 9,
  status: "SCHEDULED",
  cancelReason: null,
  ...over,
});
export const attendeeOf = (staff, over = {}) => ({ staff, attendance: "NOT_MARKED", result: null, dueStatus: "DUE", markedByName: null, markedAt: null, ...over });
export const sessionFull = (over = {}) => ({
  ...sessionBase(),
  version: 1,
  attendees: [attendeeOf(ANITA)],
  attendeesNotShown: 0,
  attendanceOpensAt: "2026-12-28T04:30:00.000Z",
  attendanceClosesAt: "2027-01-04T07:30:00.000Z",
  youCan: { edit: true, book: true, cancel: true, mark: false },
  ...over,
});

export const dueCourse = (c, status, over = {}) => ({ course: c, status, completedOn: status === "DUE" ? null : "2026-01-10", validUntil: status === "DUE" ? null : "2028-01-09", daysLeft: status === "DUE" ? null : 400, ...over });
export const completionOf = (over = {}) => ({ id: uuid("d01"), course: BLS, completedOn: "2026-01-10", validUntil: "2028-01-09", source: "SESSION", sessionId: uuid("5e9"), issuer: null, certificateNo: null, voided: false, voidReason: null, ...over });

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
export const answers = {
  courses: (courses) => ok(coursesAnswer, { courses }),
  course: (course, status = 200) => ok(courseAnswer, { course }, status),
  requirements: (requirements) => ok(requirementsAnswer, { requirements }),
  requirement: (requirement, status = 200) => ok(requirementAnswer, { requirement }, status),
  sessions: (sessions) => ok(sessionsAnswer, { sessions }),
  session: (s, status = 200) => ok(sessionAnswer, { session: s }, status),
  due: (rows, nextCursor = null) => ok(dueAnswer, { rows, nextCursor }),
  people: (staff) => ok(pickerAnswer, { staff }),
  staffTraining: (body) => ok(staffTrainingAnswer, body),
  completion: (c, status = 200) => ok(completionAnswer, { completion: c }, status),
};

const ID = "[0-9a-f-]{36}";
const KNOWN = [
  /^GET \/auth\/me$/,
  /^GET \/hr\/training\/courses\?includeInactive=(true|false)$/,
  /^POST \/hr\/training\/courses$/,
  new RegExp(`^PATCH /hr/training/courses/${ID}$`),
  /^GET \/hr\/training\/requirements$/,
  /^POST \/hr\/training\/requirements$/,
  new RegExp(`^POST /hr/training/requirements/${ID}/remove$`),
  /^GET \/hr\/training\/sessions\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}(&courseId=[0-9a-f-]{36})?(&status=[A-Z]+)?$/,
  /^POST \/hr\/training\/sessions$/,
  new RegExp(`^(GET|PATCH) /hr/training/sessions/${ID}$`),
  new RegExp(`^POST /hr/training/sessions/${ID}/(attendees|attendees/remove|attendance|cancel)$`),
  /^POST \/hr\/training\/due\/search$/,
  /^POST \/hr\/training\/completions$/,
  new RegExp(`^POST /hr/training/completions/${ID}/void$`),
  /^POST \/hr\/training\/people\/search$/,
  new RegExp(`^GET /hr/staff/${ID}/training$`),
  /^GET \/hr\/me\/training$/,
  // existing reads the filters and the staff page use
  /^GET \/hr\/training\/lookups$/,
  /^GET \/hr\/designations$/,
  /^GET \/hr\/departments$/,
  new RegExp(`^GET /hr/staff/${ID}$`),
  new RegExp(`^GET /hr/staff/${ID}/registrations$`),
];
export const isKnownRoute = (key) => KNOWN.some((re) => re.test(key));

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
