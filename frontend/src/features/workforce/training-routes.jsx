// Workforce routes for training (slice 31, Hospital HR 6 to 8; one builder fills this array and its own folder). Each is a route object with a lazy page behind a
// guard (RequirePermission with LIFECYCLE_PERMISSIONS codes from ./permissions.js); URLs carry only fixed words and ids (random UUIDs), never a name or anything typed.
// - /workforce/training: the Training calendar. /workforce/training/sessions/:sessionId: one session. /workforce/training/due: Training due.
//   /workforce/training/people/:staffId: the training of one person. /workforce/training/courses: Courses. All need hr.training.read (hr.training.manage shows the buttons; the server checks both).
// - /workforce/my-training: My training. Every login; the server answers 403 no_staff_record to one without a staff record, and the page says so.
import { RequirePermission } from "../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "./permissions.js";

export const workforceTrainingRoutes = [
  { path: "/workforce/my-training", lazy: async () => ({ Component: (await import("./training/MyTrainingPage.jsx")).MyTrainingPage }) },
  {
    element: <RequirePermission code={WORKFORCE_PERMISSIONS.trainingRead} />,
    children: [
      { path: "/workforce/training", lazy: async () => ({ Component: (await import("./training/CalendarPage.jsx")).CalendarPage }) },
      { path: "/workforce/training/sessions/:sessionId", lazy: async () => ({ Component: (await import("./training/SessionPage.jsx")).SessionPage }) },
      { path: "/workforce/training/due", lazy: async () => ({ Component: (await import("./training/DuePage.jsx")).DuePage }) },
      { path: "/workforce/training/people/:staffId", lazy: async () => ({ Component: (await import("./training/PersonTrainingPage.jsx")).PersonTrainingPage }) },
      { path: "/workforce/training/courses", lazy: async () => ({ Component: (await import("./training/CoursesPage.jsx")).CoursesPage }) },
    ],
  },
];
