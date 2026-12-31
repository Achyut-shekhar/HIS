// The OPD screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (the server checks the same on every request), except the
// doctor's own queue: any grant of opd.consult.queue opens it, a unit's as
// well, since the server lists only the signed-in doctor's own patients. URLs
// carry only ids (random UUIDs) and fixed words: never a name, a UHID or
// anything typed.
// - /patients/:patientId/visits/new: New OPD visit (front office). It shows
//   the patient's banner, so it needs the patient read as well.
// - /opd/visits/:visitId: one visit (front office, cashier, doctor).
// - /pharmacy/prescriptions: today's signed prescriptions (pharmacist; opd.prescription.read).
// - /opd/left-open: Visits left open (front office, slice 9).
// - /opd/follow-ups and /opd/referrals: the front office's lists (slice 7).
// - /opd/appointments (+ /reminders, /to-rebook, /:appointmentId, /:appointmentId/check-in): appointments (slice 18).
// - /opd/schedules: Doctor schedules; /opd/appointments/mine: the doctor's own appointments (slice 18).
// - /opd/queue: the doctor's own queue. /opd/queues: every doctor's queue.
import { useLocation } from "react-router";
import { RequirePermission } from "../platform/auth/index.js";
import { OPD_PERMISSIONS } from "./permissions.js";

export { OPD_PERMISSIONS };

const PATIENT_READ = "patients.patient.read";

/** Renders `Page` afresh for every navigation (keyed by the location), so a form opened again starts over with a new attempt. */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

export const opdRoutes = [
  {
    element: <RequirePermission code={OPD_PERMISSIONS.visitCreate} hospitalWide />,
    children: [
      {
        element: <RequirePermission code={PATIENT_READ} hospitalWide />,
        children: [
          {
            path: "/patients/:patientId/visits/new",
            lazy: async () => ({ Component: remountPerVisit((await import("./visits/NewVisitPage.jsx")).NewVisitPage) }),
          },
        ],
      },
    ],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.visitRead} hospitalWide />,
    children: [{ path: "/opd/visits/:visitId", lazy: async () => ({ Component: (await import("./visits/VisitPage.jsx")).VisitPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.consultQueue} />,
    children: [{ path: "/opd/queue", lazy: async () => ({ Component: (await import("./queue/MyQueuePage.jsx")).MyQueuePage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.queueRead} hospitalWide />,
    children: [{ path: "/opd/queues", lazy: async () => ({ Component: (await import("./queue/OpdQueuesPage.jsx")).OpdQueuesPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.queueRead} hospitalWide />,
    children: [{ path: "/opd/left-open", lazy: async () => ({ Component: (await import("./queue/LeftOpenPage.jsx")).LeftOpenPage }) }],
  },
  {
    element: <RequirePermission code="opd.vitals.record" hospitalWide />,
    children: [
      { path: "/opd/vitals", lazy: async () => ({ Component: (await import("./vitals/VitalsWorklistPage.jsx")).VitalsWorklistPage }) },
      { path: "/opd/visits/:visitId/vitals", lazy: async () => ({ Component: remountPerVisit((await import("./vitals/RecordVitalsPage.jsx")).RecordVitalsPage) }) },
    ],
  },
  {
    element: <RequirePermission code="opd.consult.note" />,
    children: [
      { path: "/opd/visits/:visitId/consultation", lazy: async () => ({ Component: (await import("./consultation/ConsultationPage.jsx")).ConsultationPage }) },
    ],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.followUpRead} hospitalWide />,
    children: [{ path: "/opd/follow-ups", lazy: async () => ({ Component: (await import("./outcome/FollowUpsPage.jsx")).FollowUpsPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.referralRead} hospitalWide />,
    children: [{ path: "/opd/referrals", lazy: async () => ({ Component: (await import("./outcome/ReferralsPage.jsx")).ReferralsPage }) }],
  },
  // Slice 18 (appointments). /opd/appointments/reminders and /to-rebook are static, so they win over :appointmentId.
  {
    element: <RequirePermission code={OPD_PERMISSIONS.appointmentRead} hospitalWide />,
    children: [
      { path: "/opd/appointments", lazy: async () => ({ Component: (await import("./appointments/AppointmentsPage.jsx")).AppointmentsPage }) },
      { path: "/opd/appointments/to-rebook", lazy: async () => ({ Component: (await import("./appointments/ToRebookPage.jsx")).ToRebookPage }) },
      { path: "/opd/appointments/:appointmentId", lazy: async () => ({ Component: (await import("./appointments/AppointmentPage.jsx")).AppointmentPage }) },
    ],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.appointmentBook} hospitalWide />,
    children: [{ path: "/opd/appointments/reminders", lazy: async () => ({ Component: (await import("./appointments/RemindersPage.jsx")).RemindersPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.appointmentCheckin} hospitalWide />,
    children: [
      {
        element: <RequirePermission code={OPD_PERMISSIONS.visitCreate} hospitalWide />,
        children: [
          {
            path: "/opd/appointments/:appointmentId/check-in",
            lazy: async () => ({ Component: remountPerVisit((await import("./appointments/CheckInPage.jsx")).CheckInPage) }),
          },
        ],
      },
    ],
  },
  // Doctor schedules (read-only unless the user also holds opd.schedule.manage, which the page checks) and My appointments (any grant).
  {
    element: <RequirePermission code={OPD_PERMISSIONS.scheduleRead} hospitalWide />,
    children: [{ path: "/opd/schedules", lazy: async () => ({ Component: (await import("./schedules/SchedulesPage.jsx")).SchedulesPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.appointmentMine} />,
    children: [{ path: "/opd/appointments/mine", lazy: async () => ({ Component: (await import("./appointments/MyAppointmentsPage.jsx")).MyAppointmentsPage }) }],
  },
  {
    element: <RequirePermission code={OPD_PERMISSIONS.prescriptionRead} hospitalWide />,
    children: [
      {
        path: "/pharmacy/prescriptions",
        lazy: async () => ({ Component: (await import("./prescriptions/PrescriptionsPage.jsx")).PrescriptionsPage }),
      },
    ],
  },
];
