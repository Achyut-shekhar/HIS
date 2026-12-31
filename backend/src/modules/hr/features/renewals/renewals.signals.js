// The red-flag signal of the registrations (slice 36, E1/E2): hr.registration_expired. Read only; any database handle.
// It counts the staff (one item per person) who still work here (ACTIVE or on NOTICE, with a live login) and hold a live grant of a role that needs a registration (role.required_profession), whose
// verified, unrevoked registration of that profession expired MORE than `threshold` days ago and has not been renewed. "Not renewed" is the renewals code's own registrationRenewedSql (the list, the
// job and this flag share it) and the day count is the shared daysLeft (valid_until is the LAST valid day, so a registration is expired from the day after, and day `threshold` itself does not count).
// The item names the staff NUMBER, the profession and the department; the owner is the HR manager role (no single person), so ownerStaffId is null. No patient data.
import { daysLeft } from "@his/shared/training-rules";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";
import { registrationRenewedSql } from "./renewals.repo.js";

const PROFESSION = { MEDICAL: "Medical", NURSING: "Nursing", PHARMACY: "Pharmacy" };

export function registrationExpiredSignal() {
  return {
    code: "hr.registration_expired",
    evaluate: async (db, { today, now, threshold }) => {
      const rows = await db.$queryRaw`
        SELECT st.id::text AS "staffId", st.employee_no AS "employeeNo", dp.name AS department, r.profession::text AS profession, r.valid_until::text AS "validUntil"
          FROM professional_registration r
          JOIN staff st ON st.id = r.staff_id AND st.status IN ('ACTIVE', 'NOTICE')
          LEFT JOIN department dp ON dp.id = st.department_id
         WHERE r.verified_at IS NOT NULL AND r.revoked_at IS NULL AND r.valid_until IS NOT NULL AND r.valid_until < ${today}::date
           AND NOT ${registrationRenewedSql(today)}
           AND EXISTS (SELECT 1 FROM user_role ur JOIN role ro ON ro.id = ur.role_id
                         JOIN app_user u ON u.id = ur.user_id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > ${now}::timestamptz)
                        WHERE u.staff_id = st.id AND ro.required_profession = r.profession
                          AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${now}::timestamptz))
         ORDER BY r.valid_until, st.employee_no, r.id`;
      const byStaff = new Map();
      for (const r of rows) {
        const days = -daysLeft(r.validUntil, today);
        if (days > threshold && !byStaff.has(r.staffId)) byStaff.set(r.staffId, { ...r, days });
      }
      const late = [...byStaff.values()].sort((a, b) => b.days - a.days || a.employeeNo.localeCompare(b.employeeNo));
      return {
        count: late.length,
        items: late.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((r) => ({
          ref: r.employeeNo,
          label: `${PROFESSION[r.profession] ?? "Professional"} registration expired ${r.days} ${r.days === 1 ? "day" : "days"} ago${r.department ? `, ${r.department}` : ""}`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: null,
          since: r.validUntil,
          linkKey: "expired_registrations",
          linkId: null,
        })),
      };
    },
  };
}
