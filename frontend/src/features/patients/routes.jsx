// The patients screens, lazy-loaded. Each needs a hospital-wide grant of its
// permission (the server checks the same on every request). Registration and
// edit sit inside the read guard too, as the API needs read for both.
// URLs carry only patient ids (random UUIDs), never anything typed.
//
// The app passes the sections other modules add to a patient's page
// (sections.jsx; app/patient-sections.js), so this feature imports none of them.
import { useLocation } from "react-router";
import { RequirePermission } from "../platform/auth/index.js";
import { PATIENT_PERMISSIONS } from "./permissions.js";
import { checkSections, PatientSectionsOutlet } from "./sections.jsx";

export { PATIENT_PERMISSIONS };

/**
 * Renders `Page` afresh for every navigation (keyed by the location), so
 * Alt+S on the search screen and Alt+N on the registration screen start over.
 */
function remountPerVisit(Page) {
  return function PerVisit() {
    const { key } = useLocation();
    return <Page key={key} />;
  };
}

/** The patients routes, with `sections` (default none) on each patient's page. */
export function patientRoutes(sections = []) {
  checkSections(sections);
  return [
    // Merge history (slice 15): its own guard, as reading the history does not need patients.patient.read.
    {
      element: <RequirePermission code={PATIENT_PERMISSIONS.mergeRead} hospitalWide />,
      children: [
        {
          path: "/patients/merges",
          lazy: async () => ({ Component: (await import("./merge/MergeHistoryPage.jsx")).MergeHistoryPage }),
        },
        {
          path: "/patients/merges/:mergeId",
          lazy: async () => ({ Component: (await import("./merge/MergeDetailPage.jsx")).MergeDetailPage }),
        },
      ],
    },
    {
      element: <RequirePermission code={PATIENT_PERMISSIONS.read} hospitalWide />,
      children: [
        {
          element: <PatientSectionsOutlet sections={sections} />,
          children: [
            {
              path: "/patients",
              lazy: async () => ({ Component: remountPerVisit((await import("./search/PatientSearchPage.jsx")).PatientSearchPage) }),
            },
            {
              path: "/patients/:patientId",
              lazy: async () => ({ Component: (await import("./patient/PatientPage.jsx")).PatientPage }),
            },
          ],
        },
        {
          element: <RequirePermission code={PATIENT_PERMISSIONS.register} hospitalWide />,
          children: [
            {
              path: "/patients/new",
              lazy: async () => ({ Component: remountPerVisit((await import("./registration/RegisterPatientPage.jsx")).RegisterPatientPage) }),
            },
          ],
        },
        {
          element: <RequirePermission code={PATIENT_PERMISSIONS.update} hospitalWide />,
          children: [
            {
              path: "/patients/:patientId/edit",
              lazy: async () => ({ Component: (await import("./patient/EditPatientPage.jsx")).EditPatientPage }),
            },
          ],
        },
      ],
    },
  ];
}
