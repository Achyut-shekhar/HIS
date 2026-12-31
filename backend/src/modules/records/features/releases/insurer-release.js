// A pack of documents sent to a payer by a cashless insurance case is logged as a release of copies (slice 27, E6, BI16): requester INSURER, basis the patient's consent
// recorded on the case, origin INSURANCE, written already RELEASED by the billing desk, so medical records see every copy that left. The billing module calls this
// through this module's index.js inside the transaction that records the case step; the whole step fails if this does (HIS35 in record_release_guard and
// record_release_item_guard: no consent on the case, a medico-legal stay without the superintendent's approved release, a stay that is not the case's).
import { financialYearLabel } from "@his/shared/dates";
import { nextInSeries } from "#platform/numbering/index.js";
import { RELEASE_NUMBER_SERIES } from "./releases.service.js";

/** The release mode of a channel: PORTAL, EMAIL and NHCX are electronic (EMAIL), anything else goes as POST; the channel itself is on the case's step. */
const modeOf = (howSent) => (howSent === "OTHER" ? "POST" : "EMAIL");

/**
 * Writes the release and its one stay item. `tx` is the caller's withTx transaction (the actor is its user). Returns { releaseId, number }.
 * args: { caseId, patientId (the case's patient), admissionId, documents, howSent, payerName, consentSignedOn (YYYY-MM-DD), staffId, stepLabel, medicoLegalReleaseId, today }.
 */
export async function recordInsurerRelease(tx, a) {
  const number = `RL-${financialYearLabel(a.today)}-${String(await nextInSeries(tx, { series: RELEASE_NUMBER_SERIES, period: financialYearLabel(a.today) })).padStart(6, "0")}`;
  const purpose = `Cashless claim: ${a.stepLabel}, sent by ${a.howSent === "PORTAL" ? "the payer's portal" : a.howSent === "NHCX" ? "NHCX" : a.howSent === "EMAIL" ? "email" : "other means"}`;
  const [row] = await tx.$queryRaw`
    INSERT INTO record_release (number, status, origin, ins_case_id, medico_legal_release_id, patient_id, requester_kind, requester_name, purpose, legal_basis,
                                evidence_reference, evidence_date, needs_ms, requested_by_staff_id, released_by_staff_id, released_at, release_mode, release_copies, received_by)
    SELECT ${number}, 'RELEASED', 'INSURANCE', ${a.caseId}::uuid, ${a.medicoLegalReleaseId ?? null}::uuid, root.id, 'INSURER', ${a.payerName}, ${purpose}, 'PATIENT_CONSENT',
           'Consent recorded on the insurance case', ${a.consentSignedOn}::date, false, ${a.staffId}::uuid, ${a.staffId}::uuid, now(), ${modeOf(a.howSent)}, 1, ${a.payerName}
      FROM (SELECT coalesce((SELECT p.id FROM patient p WHERE p.id = ANY (patient_family_ids(${a.patientId}::uuid)) AND p.merged_into_id IS NULL LIMIT 1), ${a.patientId}::uuid) AS id) root
    RETURNING id::text AS id`;
  await tx.$executeRaw`INSERT INTO record_release_item (release_id, admission_id, documents) VALUES (${row.id}::uuid, ${a.admissionId}::uuid, ${a.documents}::text[])`;
  return { releaseId: row.id, number };
}
