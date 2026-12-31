// The completeness check of an ended stay (slice 26, E3), computed from the facts the other modules' tables hold (charts.repo.factsOf) and the officer's own ticks and
// exceptions. Pure: no database here. The items that apply, their status, their owner, where each can still be fixed after the stay ended (null: it cannot), and
// "accepted as missing" are the contract's CompletenessItem. Round notes are written and signed in one step (there are no round note drafts); the unsigned drafts that
// can exist are the discharge summary's and the OT operation note's and anaesthesia record's.
import { ACCEPT_ONLY_RECORDS_TEXT, COMPLETENESS_ITEMS, applicableItemIds, itemResolved } from "@his/shared/records-rules";

/** Where an item can still be fixed once the stay has ended (slices 24 and 25 refuse the rest), in words; items not listed cannot be fixed. */
export const FIX_AT = Object.freeze({
  ORDERS_RESOLVED: "The laboratory or radiology releases the report, or the order is cancelled",
  DEATH_CERTIFICATE_SIGNED: "Wards and beds, Stay ends: the doctor signs the certificate of cause of death",
  RELATIVES_INFORMED: "Wards and beds, Stay ends: the nurse records that the relatives were informed",
  BODY_HANDED_OVER: "Wards and beds, Stay ends: the nurse records the body handover",
  REGISTRAR_REPORT: "Stay ends: record the report to the registrar",
  MS_ACKNOWLEDGED: "Stay ends: the medical superintendent acknowledges the absconding",
  MLC_REGISTER_COMPLETE: "Emergency department: complete the medico-legal register entry",
  FILE_RECEIVED: "On this page: Receive the file",
  PAPER_FILED: "On this page: tick Paper pages filed",
});

/** Whether the stay is medico-legal by any of the three sources (an emergency case marked MLC, the death's own flag, the review's flag): the flag only. */
export const medicoLegalOf = (f) => f.edMlc === true || f.deathMlc === true || f.reviewMlc === true;

/** { status, detail } of one item from the facts `f` and the chart row `chart` (null before the first save). */
function judge(id, f, chart) {
  const ok = (v, detail = null) => ({ status: v ? "ok" : "missing", detail });
  const of = (n, total) => ({ status: n === total ? "ok" : "missing", detail: `${n} of ${total} OT cases` });
  switch (id) {
    case "GENERAL_CONSENT": return ok(f.consent);
    case "NURSING_ASSESSMENT": return ok(f.assessment);
    case "ROUND_NOTE_SIGNED": return ok(f.roundNote);
    case "NO_UNSIGNED_DRAFTS": {
      const drafts = [f.summaryDraft ? "the discharge summary" : null, f.otNoteDrafts > 0 ? "an operation note" : null, f.otAnaesthesiaDrafts > 0 ? "an anaesthesia record" : null].filter(Boolean);
      return { status: drafts.length === 0 ? "ok" : "missing", detail: drafts.length === 0 ? null : `Not signed: ${drafts.join(", ")}` };
    }
    case "ORDERS_RESOLVED": return { status: f.ordersOpen === 0 ? "ok" : "missing", detail: f.ordersOpen === 0 ? null : `${f.ordersOpen} order${f.ordersOpen === 1 ? "" : "s"} without a released report` };
    case "OT_CHECKLIST": return of(f.otChecklistOk, f.otCases);
    case "OT_NOTE_SIGNED": return of(f.otNoteSigned, f.otCases);
    case "OT_CONSENT": return of(f.otConsentOk, f.otCases);
    case "DISCHARGE_SUMMARY_SIGNED":
    case "REFERRAL_SUMMARY_SIGNED":
    case "DEATH_SUMMARY_SIGNED": return ok(f.summarySigned);
    case "LAMA_RECORD": return ok(f.lamaRecord);
    case "PATIENT_LEFT": return ok(f.endStatus === "ENDED");
    case "REFERRAL_LETTER": return ok(f.referralRecord);
    case "DEATH_CERTIFICATE_SIGNED": return ok(f.certificate);
    case "RELATIVES_INFORMED": return ok(f.relatives);
    case "BODY_HANDED_OVER": return ok(f.bodyHandover);
    case "REGISTRAR_REPORT": return ok(f.registration);
    case "MS_ACKNOWLEDGED": return ok(f.acknowledged);
    case "MLC_REGISTER_COMPLETE": return ok(f.mlcEntry);
    case "FILE_RECEIVED": return ok(Boolean(chart?.fileReceivedOn));
    case "PAPER_FILED": return ok(chart?.paperPagesFiled === true);
    default: throw new TypeError(`unknown completeness item ${id}`);
  }
}

/**
 * The completeness of a stay. `f`: one row of factsOf; `chart`: the chart row or null; `exceptions`: [{ itemId, reason, at, byId, byName }].
 * Returns { items: [CompletenessItem], resolved, total, medicoLegal }.
 */
export function completenessOf(f, chart, exceptions) {
  const medicoLegal = medicoLegalOf(f);
  const ids = applicableItemIds({ endKind: f.endKind, medicoLegal: f.edMlc === true, hasOtCases: f.otCases > 0 });
  const byItem = new Map(exceptions.map((x) => [x.itemId, x]));
  const items = ids.map((id) => {
    const def = COMPLETENESS_ITEMS[id];
    const { status, detail } = judge(id, f, chart);
    const x = status === "missing" ? byItem.get(id) : undefined;
    return {
      id,
      label: def.label,
      status,
      owner: def.owner,
      detail,
      manual: def.manual,
      fixAt: status === "ok" ? null : (FIX_AT[id] ?? null),
      accepted: x ? { reason: x.reason, by: { staffId: x.byId, fullName: x.byName }, at: new Date(x.at).toISOString() } : null,
    };
  });
  return { items, resolved: items.filter(itemResolved).length, total: items.length, medicoLegal };
}

/** What a clinician's row shows for a missing item: where it is fixed, or that only medical records can accept it. */
export const deficiencyFixAt = (item) => item.fixAt ?? ACCEPT_ONLY_RECORDS_TEXT;
