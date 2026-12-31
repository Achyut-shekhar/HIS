// The DEATH part of the end record's view (slice 25, E6): DeathDetail, the step ticks and the buttons. Registered with end-view.js (registerKindView) when this file is
// imported (by the death routes), so every GET and every write of a death record answers the same shape.
import { mayProposeDeathVoid, registrarDueDate, registrarState } from "@his/shared/stay-end-rules";
import { holds, iso, person } from "../../internal/common.js";
import { registerKindView } from "./end-view.js";
import * as repo from "./death.repo.js";
import { END } from "./stay-end.scope.js";

const lineOf = (text, interval) => (text === null || text === undefined ? null : { text, interval: interval ?? null });

/** CauseOfDeath from a row with the cause columns (a detail or a certificate version). */
export function causeView(r) {
  return {
    immediate: lineOf(r.causeImmediate, r.causeImmediateInterval),
    antecedentB: lineOf(r.causeB, r.causeBInterval),
    antecedentC: lineOf(r.causeC, r.causeCInterval),
    underlying: { line: r.underlyingLine, text: r.underlyingText },
    otherConditions: r.otherConditions ?? null,
    mannerOfDeath: r.mannerOfDeath,
  };
}

const certificateView = (c) => ({
  id: c.id,
  versionNo: c.versionNo,
  signedBy: person(c.signedById, c.signedByName),
  signedAt: iso(c.signedAt),
  amendmentReason: c.amendmentReason,
  cause: causeView(c),
});

export const handoverView = (h) =>
  h
    ? {
        handedTo: h.handedTo,
        handedAt: iso(h.handedAt),
        handedBy: person(h.handedById, h.handedByName),
        witness: person(h.witnessId, h.witnessName),
        relatives: h.handedTo === "RELATIVES" ? { name: h.relativeName, relation: h.relativeRelation, idProofType: h.idProofType, idProofLast4: h.idProofLast4, phone: h.relativePhone } : null,
        police: h.handedTo === "POLICE" ? { officerName: h.officerName, rank: h.officerRank, badgeNo: h.badgeNo, station: h.policeStation, reference: h.policeReference } : null,
      }
    : null;

/** DeathDetail of the record (row: the joined end record). */
async function detail(db, row, { today, summarySigned }) {
  const d = await repo.deathOf(db, row.endRecordId);
  if (!d) throw new Error("a death record has its detail: the database checks it at commit"); // a bug
  const certificates = await repo.certificatesOf(db, row.endRecordId);
  const handover = await repo.handoverOf(db, row.endRecordId);
  const registration = await repo.registrationOf(db, row.endRecordId);
  const proposal = await repo.latestVoidProposal(db, row.endRecordId);
  const dueDate = registrarDueDate(row.eventAt);
  return {
    timeOfDeath: iso(row.eventAt),
    resuscitationAttempted: d.resuscitationAttempted,
    resuscitationNote: d.resuscitationNote,
    cause: causeView(d),
    medicoLegal: d.medicoLegal,
    medicoLegalAuto: d.medicoLegalAuto,
    medicoLegalNote: d.medicoLegalNote,
    certificate: { latestVersionNo: certificates[0]?.versionNo ?? null, versions: certificates.map(certificateView) },
    relativesInformed: d.relativesRecordedAt
      ? {
          noRelativeKnown: d.relativesNoneKnown,
          name: d.relativesName,
          relation: d.relativesRelation,
          phone: d.relativesPhone,
          informedAt: iso(d.relativesInformedAt),
          note: d.relativesNote,
          informedBy: person(d.relativesInformedById, d.relativesInformedByName),
          recordedAt: iso(d.relativesRecordedAt),
        }
      : null,
    bodyLeft: d.bodyLeftAt ? { at: iso(d.bodyLeftAt), destination: d.bodyDestination, by: person(d.bodyLeftById, d.bodyLeftByName) } : null,
    handover: handoverView(handover),
    registrar: registration
      ? { reportedOn: registration.reportedOn, reference: registration.reference, certificateCopySent: registration.certificateCopySent, recordedBy: person(registration.recordedById, registration.recordedByName), recordedAt: iso(registration.recordedAt) }
      : null,
    registrarDueDate: dueDate,
    registrarState: registrarState({ dueDate, reportedOn: registration?.reportedOn ?? null, today }),
    summaryVersionId: await repo.signedSummaryId(db, row.id),
    summarySigned,
    voidProposal: proposal ? { approvalRequestId: proposal.approvalRequestId, status: proposal.status } : null,
  };
}

/** The ticks of the six steps. */
async function done(db, row, d, { summarySigned }) {
  const latest = d.certificate.versions[0] ?? null;
  return {
    CERTIFICATE_SIGNED: { done: latest !== null, at: latest?.signedAt ?? null, by: latest?.signedBy ?? null },
    SUMMARY_SIGNED: { done: summarySigned },
    RELATIVES_INFORMED: { done: d.relativesInformed !== null, at: d.relativesInformed?.recordedAt ?? null, by: d.relativesInformed?.informedBy ?? null },
    BODY_LEFT_WARD: { done: d.bodyLeft !== null, at: d.bodyLeft?.at ?? null, by: d.bodyLeft?.by ?? null },
    BODY_HANDED_OVER: { done: d.handover !== null, at: d.handover?.handedAt ?? null, by: d.handover?.handedBy ?? null },
    REGISTRAR_REPORTED: { done: d.registrar !== null, at: d.registrar?.recordedAt ?? null, by: d.registrar?.recordedBy ?? null, dueDate: d.registrarDueDate, overdue: d.registrarState === "OVERDUE" },
  };
}

/** The death buttons the caller may use (the services check again). */
async function youCan(db, row, caller, d) {
  const live = row.recordStatus === "RECORDED" || row.recordStatus === "ENDED";
  const userId = caller.userId;
  const base = { admissionId: row.id, userId };
  const flags = { printDeathSummary: false, printCertificate: false };
  if (!d || !live || !userId) return { ...flags, signCertificate: false, amendCertificate: false, recordRelativesInformed: false, recordBodyLeft: false, recordBodyHandover: false, recordRegistrarReport: false, proposeVoid: false };
  const certifier = holds(caller, END.CERTIFY) ? await repo.doctorMay(db, { ...base, permission: END.CERTIFY }) : false;
  const hasCertificate = d.certificate.latestVersionNo !== null;
  const nurse = holds(caller, END.RELEASE) ? await repo.nurseMay(db, base) : false;
  const recorder = holds(caller, END.DEATH) ? await repo.doctorMay(db, { ...base, permission: END.DEATH }) : false;
  const inWard = row.status === "IN_WARD";
  const proposer = holds(caller, END.VOID_PROPOSE) && mayProposeDeathVoid({ status: row.recordStatus, bodyLeftAt: d.bodyLeft?.at ?? null }) && inWard
    ? (await repo.doctorMay(db, { ...base, permission: END.VOID_PROPOSE })) && (await repo.pendingVoidProposal(db, row.endRecordId)) === null
    : false;
  const registrar = holds(caller, END.REGISTRAR) ? await repo.registrarMay(db, userId) : false;
  return {
    signCertificate: certifier && !hasCertificate,
    amendCertificate: certifier && hasCertificate,
    recordRelativesInformed: (nurse || recorder) && d.relativesInformed === null,
    recordBodyLeft: nurse && row.recordStatus === "RECORDED" && inWard,
    recordBodyHandover: nurse && row.recordStatus === "ENDED" && d.bodyLeft !== null && d.handover === null,
    recordRegistrarReport: registrar && d.registrar === null,
    proposeVoid: proposer,
    printCertificate: hasCertificate && (holds(caller, END.CERTIFY) || holds(caller, END.READ)),
    printDeathSummary: d.summarySigned && (holds(caller, END.READ) || holds(caller, END.DEATH) || holds(caller, "inpatient.discharge.read")),
  };
}

registerKindView("DEATH", { detail, done, youCan });
