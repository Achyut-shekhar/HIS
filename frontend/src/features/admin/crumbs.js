// Breadcrumbs the administration screens share (PageHeader parents).
export const STAFF = Object.freeze({ label: "Staff", to: "/admin/staff" });
export const LOGINS = Object.freeze({ label: "Logins", to: "/admin/logins" });
/** A staff member's page, by id (a breadcrumb links only by fixed words and ids). */
export const staffRecord = (id) => Object.freeze({ label: "Staff record", to: `/admin/staff/${id}` });
