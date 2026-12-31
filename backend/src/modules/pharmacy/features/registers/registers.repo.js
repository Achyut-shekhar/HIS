// The registers and the bounce list: reads of h1_register, narcotic_register and dispense_bounce.
// The rows are written by the hand-over (dispensing.repo.js insertRegisterRow); insert only. A ward line's row is written at dispense and the
// line may be cancelled afterwards (units back on the shelf): its row stays (registers are immutable) and says so (cancelledAt).

/** Rows of a register dated from..to (hospital dates, Asia/Kolkata days), oldest first, at most `limit`. */
export async function registerRows(db, register, { from, to, limit }) {
  if (register !== "h1" && register !== "narcotic") throw new Error("registerRows: register is h1 or narcotic");
  const rows =
    register === "h1"
      ? await db.$queryRaw`
          SELECT r.dispensed_at AS at, r.uhid, r.patient_name AS "patientName", r.prescriber_name AS "prescriberName",
                 r.prescriber_registration AS "registrationNo", r.item_name AS "itemName", r.item_strength AS strength,
                 r.batch_no AS "batchNo", r.quantity, u.display_name AS "dispensedBy",
                 l.cancelled_at AS "cancelledAt", l.cancel_reason AS "cancelReason"
            FROM h1_register r LEFT JOIN app_user u ON u.id = r.created_by_id LEFT JOIN ip_dispense_line l ON l.id = r.ip_dispense_line_id
           WHERE (r.dispensed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
           ORDER BY r.dispensed_at, r.id LIMIT ${limit}`
      : await db.$queryRaw`
          SELECT r.dispensed_at AS at, r.uhid, r.patient_name AS "patientName", r.prescriber_name AS "prescriberName",
                 r.prescriber_registration AS "registrationNo", r.item_name AS "itemName", r.item_strength AS strength,
                 r.batch_no AS "batchNo", r.quantity, u.display_name AS "dispensedBy",
                 l.cancelled_at AS "cancelledAt", l.cancel_reason AS "cancelReason"
            FROM narcotic_register r LEFT JOIN app_user u ON u.id = r.created_by_id LEFT JOIN ip_dispense_line l ON l.id = r.ip_dispense_line_id
           WHERE (r.dispensed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
           ORDER BY r.dispensed_at, r.id LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, at: r.at.toISOString(), cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null }));
}

/** The bounces recorded on a hospital date, oldest first, at most `limit`. */
export async function bouncesOnDate(db, { date, limit }) {
  const rows = await db.$queryRaw`
    SELECT b.created_at AS at, i.code, g.name, i.strength, b.reason::text AS reason, b.note, st.full_name AS "prescriberName", pt.uhid
      FROM dispense_bounce b
      JOIN dispense d ON d.id = b.dispense_id
      JOIN patient pt ON pt.id = d.patient_id
      JOIN drug_item i ON i.id = b.item_id
      JOIN drug_generic g ON g.id = i.generic_id
      JOIN staff st ON st.id = b.prescriber_staff_id
     WHERE (b.created_at AT TIME ZONE 'Asia/Kolkata')::date = ${date}::date
     ORDER BY b.created_at, b.id
     LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
}
