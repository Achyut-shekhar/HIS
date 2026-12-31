// The red-flag signal of the complaints (slice 36, E1/E2): quality.complaint_overdue. Read only; any database handle.
// It counts the OPEN complaints whose reply due date plus `threshold` days is before `today` (the shared isComplaintOverdue judges "overdue"; the threshold only adds days: a due date that is
// today is never overdue). The item names the complaint NUMBER and the department, never the text, the contact or the patient. The item owner is the head of the department that handles
// it: a live holder of head_of_department in that department, eligible the way the alert engine's DEPARTMENT_HEADS level is (the lowest employee number when several), or null.
import { daysBetween } from "@his/shared/dates";
import { isComplaintOverdue } from "@his/shared/feedback-rules";
import { RED_FLAG_ITEM_LIMITS } from "@his/shared/red-flag-rules";

export function complaintOverdueSignal() {
  return {
    code: "quality.complaint_overdue",
    evaluate: async (db, { today, now, threshold }) => {
      const rows = await db.$queryRaw`
        SELECT c.id::text AS id, c.number, d.name AS department, c.reply_due_on::text AS "replyDueOn",
               (SELECT s.id::text
                  FROM user_role ur JOIN role r ON r.id = ur.role_id
                  JOIN app_user u ON u.id = ur.user_id AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > ${now}::timestamptz)
                  JOIN staff s ON s.id = u.staff_id AND s.status IN ('ACTIVE', 'NOTICE')
                 WHERE r.code = 'head_of_department' AND s.department_id = c.department_id
                   AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > ${now}::timestamptz) AND ur.unit_id IS NULL
                   AND (r.required_profession IS NULL OR public.his_staff_has_current_registration(s.id, r.required_profession))
                 ORDER BY s.employee_no, s.id LIMIT 1) AS "headId"
          FROM qa_complaint c JOIN department d ON d.id = c.department_id
         WHERE c.status = 'OPEN' AND c.reply_due_on < ${today}::date`;
      const late = rows
        .filter((r) => isComplaintOverdue({ status: "OPEN", replyDueOn: r.replyDueOn }, today))
        .map((r) => ({ ...r, days: daysBetween(r.replyDueOn, today) }))
        .filter((r) => r.days > threshold)
        .sort((a, b) => b.days - a.days || a.number.localeCompare(b.number) || (a.id < b.id ? -1 : 1));
      return {
        count: late.length,
        items: late.slice(0, RED_FLAG_ITEM_LIMITS.itemsMax).map((r) => ({
          ref: r.number,
          label: `Reply ${r.days} ${r.days === 1 ? "day" : "days"} overdue, ${r.department}`.slice(0, RED_FLAG_ITEM_LIMITS.labelMax),
          ownerStaffId: r.headId ?? null,
          since: r.replyDueOn,
          linkKey: "complaint",
          linkId: r.id,
        })),
      };
    },
  };
}
