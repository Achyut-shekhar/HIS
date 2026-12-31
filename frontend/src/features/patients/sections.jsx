// What other modules add to a patient's page, handed in by the app
// (app/patient-sections.js), so the patients feature never imports them (OPD
// adds its New OPD visit button and the Visits card). A section is
//   { id, mayShow: (can) => boolean (useAuth().can; hospital-wide checks as
//     the section's routes make them),
//     Action (optional: a component ({ patient }) shown beside the page's
//       own action, for an ACTIVE patient only),
//     Card (optional: a component ({ patient }) shown under the details) }.
// Components may be lazy: the page wraps each in Suspense.
import { createContext, useContext } from "react";
import { Outlet } from "react-router";

const PatientSectionsContext = createContext(Object.freeze([]));

/** Throws when `sections` is not a list the page can use. */
export function checkSections(sections) {
  if (!Array.isArray(sections)) throw new TypeError("patient sections: a list");
  const ids = new Set();
  for (const s of sections) {
    if (typeof s?.id !== "string" || ids.has(s.id)) throw new TypeError("patient sections: each needs its own id");
    if (typeof s.mayShow !== "function") throw new TypeError(`patient sections: ${s.id} has no mayShow`);
    if (!s.Action && !s.Card) throw new TypeError(`patient sections: ${s.id} shows nothing`);
    ids.add(s.id);
  }
  return sections;
}

/** A layout route: the patient screens read the sections with usePatientSections(). */
export function PatientSectionsOutlet({ sections }) {
  return (
    <PatientSectionsContext.Provider value={sections}>
      <Outlet />
    </PatientSectionsContext.Provider>
  );
}

/** The sections the user may see (`can`: useAuth().can). */
export function usePatientSections(can) {
  return useContext(PatientSectionsContext).filter((s) => s.mayShow(can));
}
