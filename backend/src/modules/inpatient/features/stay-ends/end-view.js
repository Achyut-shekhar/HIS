// The end record as the screens read it (slice 25, EndRecordView in shared/src/contracts/stay-ends.js): one place builds it, so every write answers what GET answers.
// The detail of each kind is built here for LAMA, referral and absconding; the death part (its detail, steps and buttons) joins through `registerKindView`.
import { END_STEP_LABELS, END_STEPS, isWithdrawable, mayRecordDeparture, openSteps } from "@his/shared/stay-end-rules";
import { reviewIdOfSource } from "#modules/quality/index.js";
import { iso, patientView, person } from "../../internal/common.js";
import { holds } from "../../internal/common.js";
import * as repo from "./stay-end.repo.js";
import { END } from "./stay-end.scope.js";
import { DISCHARGE } from "../discharge/discharge.scope.js";

const SIGNED = /^-?(?:0|[1-9][0-9]*)$/;
/** A signed amount of paise from the text of a BIGINT column (the balance at the event: negative means dues). Billing's helper is not reachable from here. */
export function signedPaise(text) {
  if (typeof text !== "string" || !SIGNED.test(text) || text.length > 17) throw new TypeError("a balance is the text of a BIGINT column");
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new RangeError("the balance is outside the safe integer range");
  return n === 0 ? 0 : n;
}

/** The kind views other parts of the slice register (DEATH): { detail(db, row) -> object, done(db, row, detail) -> { STEP: { at, by, dueDate?, overdue? } }, youCan(ctx) -> flags }. */
const kindViews = new Map();
export function registerKindView(kind, view) {
  kindViews.set(kind, view);
}

const patientOf = (row, today) => (({ id, uhid, fullName, sex, ageText, ageYears }) => ({ id, uhid, fullName, sex, ageText, ageYears }))(patientView(row, today));

const lamaView = (d) => ({
  counsellingDone: true,
  counselledBy: person(d.counselledById, d.counselledByName),
  risksExplained: d.risksExplained,
  reasonCategory: d.reasonCategory,
  reasonText: d.reasonText,
  formSignedBy: d.formSignedBy,
  patientUnableToSign: d.patientUnableToSign,
  signerName: d.signerName,
  signerRelation: d.signerRelation,
  patientAgeYears: d.patientAgeYears,
  witness: person(d.witnessId, d.witnessName),
  formSignedAt: iso(d.formSignedAt),
  paperFormNo: d.paperFormNo,
});
const referralView = (d, summarySigned) => ({
  reasonCategory: d.reasonCategory,
  reasonText: d.reasonText,
  receivingHospital: d.receivingHospital,
  acceptedBy: { name: d.acceptedByName, department: d.acceptedByDepartment, phone: d.acceptedByPhone },
  acceptanceConfirmed: d.acceptanceConfirmed,
  acceptanceConfirmedAt: iso(d.acceptanceConfirmedAt),
  summarySentVia: d.summarySentVia,
  transport: d.transport,
  escort: d.escort,
  condition: d.condition,
  summarySigned,
});
const abscondView = (d) => ({
  noticedAt: iso(d.noticedAt),
  lastSeenAt: iso(d.lastSeenAt),
  searchDone: d.searchDone,
  msInformedAt: iso(d.msInformedAt),
  relatives: { informed: d.relativesInformed, name: d.relativeName, relation: d.relativeRelation, at: iso(d.relativeInformedAt) },
  securityInformed: d.securityInformed,
  police: d.policeInformed ? { informed: true, station: d.policeStation, reference: d.policeReference } : { informed: false, reason: d.policeNotInformedReason },
  acknowledgement: d.acknowledgedAt ? { at: iso(d.acknowledgedAt), by: person(d.acknowledgedById, d.acknowledgedByName), note: d.acknowledgeNote } : null,
});

/** The step list of a record: every END_STEPS step of its kind with its tick. `done` maps a step code to { at, by, dueDate, overdue } when it is done (or has a due date). */
export function stepsOf(kind, done) {
  return END_STEPS[kind].map((code) => {
    const d = done[code];
    return { code, label: END_STEP_LABELS[code], done: d?.done === true, at: iso(d?.at ?? null), by: d?.by ?? null, dueDate: d?.dueDate ?? null, overdue: d?.overdue === true };
  });
}

/** The ticks of LAMA, referral and absconding records (the death ticks come from its registered view). */
function doneOf(row, { summarySigned, abscond }) {
  const out = {};
  if (row.kind === "LAMA") out.LEFT = { done: row.recordStatus === "ENDED", at: row.endedAt, by: row.recordStatus === "ENDED" ? person(row.endedById, row.endedByName) : null };
  if (row.kind === "REFERRED") {
    out.SUMMARY_SIGNED = { done: summarySigned };
    out.LEFT = { done: row.recordStatus === "ENDED", at: row.endedAt };
  }
  if (row.kind === "ABSCONDED") out.MS_ACKNOWLEDGED = abscond?.acknowledgedAt ? { done: true, at: abscond.acknowledgedAt, by: person(abscond.acknowledgedById, abscond.acknowledgedByName) } : { done: false };
  return out;
}

/**
 * The buttons the caller may use on a record, from the server's own rules (the screens follow them, the services check again).
 * `ctx`: { caller, row, may: { doctor(permission), nurseDeparture, ... } } computed by the caller of endRecordView with one set of SQL checks.
 */
export async function youCanOf(db, row, caller, { kindView = null, detail = null } = {}) {
  const inWard = row.status === "IN_WARD";
  const live = row.recordStatus === "RECORDED";
  const userId = caller.userId;
  const base = { admissionId: row.id, userId };
  const doctorFor = (code) => inWard && live && holds(caller, code) && userId ? repo.doctorMay(db, { ...base, permission: code }) : false;
  const withdraw = row.kind === "LAMA" ? await doctorFor(END.LAMA) : row.kind === "REFERRED" ? await doctorFor(END.REFERRAL) : false;
  const patientLeft = mayRecordDeparture(row.kind, row.recordStatus) && inWard && holds(caller, DISCHARGE.DEPARTURE) && userId ? await repo.departureMay(db, base) : false;
  const acknowledge = row.kind === "ABSCONDED" && row.recordStatus === "ENDED" && !detail?.acknowledgedAt && holds(caller, END.ACKNOWLEDGE) && userId ? await repo.wideMay(db, { userId, permission: END.ACKNOWLEDGE }) : false;
  const readable = holds(caller, END.READ) || holds(caller, DISCHARGE.READ);
  const flags = {
    withdraw: withdraw && isWithdrawable(row.kind, row.recordStatus),
    patientLeft,
    acknowledge,
    signCertificate: false,
    amendCertificate: false,
    recordRelativesInformed: false,
    recordBodyLeft: false,
    recordBodyHandover: false,
    recordRegistrarReport: false,
    proposeVoid: false,
    printLamaForm: row.kind === "LAMA" && row.recordStatus !== "WITHDRAWN" && (holds(caller, END.LAMA) || holds(caller, END.READ)),
    printReferralLetter: row.kind === "REFERRED" && row.recordStatus !== "WITHDRAWN" && (holds(caller, END.REFERRAL) || holds(caller, END.READ)),
    printCertificate: false,
    printDeathSummary: false,
  };
  void readable;
  if (kindView?.youCan) Object.assign(flags, await kindView.youCan(db, row, caller, detail));
  return flags;
}

/**
 * The EndRecordView of a joined row (stay-end.repo endRow / liveEndRow, the admission visible to the caller). `today` is the hospital date, `now` the server clock.
 */
export async function endRecordView(db, row, { caller, today, now }) {
  const lama = row.kind === "LAMA" ? await repo.lamaOf(db, row.endRecordId) : null;
  const referral = row.kind === "REFERRED" ? await repo.referralOf(db, row.endRecordId) : null;
  const abscond = row.kind === "ABSCONDED" ? await repo.abscondOf(db, row.endRecordId) : null;
  const summarySigned = row.kind === "REFERRED" || row.kind === "DEATH" ? await repo.latestSummarySigned(db, row.id) : false;
  const kindView = kindViews.get(row.kind) ?? null;
  const deathPart = kindView ? await kindView.detail(db, row, { today, now, summarySigned }) : null;
  const done = { ...doneOf(row, { summarySigned, abscond }), ...(kindView ? await kindView.done(db, row, deathPart, { today, now, summarySigned }) : {}) };
  const steps = stepsOf(row.kind, done);
  const doneMap = Object.fromEntries(steps.map((s) => [s.code, s.done]));
  const detailForFlags = abscond ?? deathPart;
  const youCan = await youCanOf(db, row, caller, { kindView, detail: detailForFlags });
  const reviewId = await reviewIdOfSource(db, { endRecordId: row.endRecordId });
  return {
    id: row.endRecordId,
    version: row.recordVersion,
    admissionId: row.id,
    ipNo: row.admissionNo,
    kind: row.kind,
    status: row.recordStatus,
    patient: patientOf(row, today),
    department: { id: row.departmentId, name: row.departmentName },
    ward: row.bedUnitId ? { id: row.bedUnitId, name: row.bedUnitName } : null,
    bed: row.bedId ? { id: row.bedId, code: row.bedCode } : null,
    recordedBy: person(row.recordedById, row.recordedByName),
    recordedAt: iso(row.recordedAt),
    eventAt: iso(row.eventAt),
    endedAt: iso(row.endedAt),
    dues: { status: row.duesStatus, balancePaise: signedPaise(row.balancePaise) },
    withdrawal: row.withdrawnAt ? { at: iso(row.withdrawnAt), by: person(row.withdrawnById, row.withdrawnByName), reason: row.withdrawReason } : null,
    voided: row.voidedAt ? { at: iso(row.voidedAt), by: person(row.voidedById, row.voidedByName), reason: row.voidReason, approvalRequestId: row.voidApprovalRequestId } : null,
    lama: lama ? lamaView(lama) : null,
    referral: referral ? referralView(referral, summarySigned) : null,
    abscond: abscond ? abscondView(abscond) : null,
    death: deathPart,
    steps,
    openSteps: openSteps(row.kind, row.recordStatus, doneMap),
    reviewId,
    youCan,
  };
}

