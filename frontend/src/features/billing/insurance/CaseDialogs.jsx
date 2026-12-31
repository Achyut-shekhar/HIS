// The other dialogs of the claim: Eligibility (E4 step 1, saved again on every correction), Close claim (directly only when nothing is outstanding and nothing was
// deducted, otherwise Propose closing for approval) and Payer will pay from the case (the amount is the server's: the payer's part, which must equal the
// amount still due). Every creating write carries one Idempotency-Key per attempt. No policy number or ID is ever put in an address.
import { useState } from "react";
import { Alert, Checkbox, NativeSelect, SimpleGrid, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { closeClaimRequest, eligibilityRequest, payerCreditFromCaseRequest } from "@his/shared/contracts/insurance";
import { BED_CLASSES, BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { CLOSE_REASON_MIN, ID_PROOF_TYPES, POLICY_EXPIRED_WARNING, POLICY_RELATIONSHIPS, POLICY_RELATIONSHIP_LABELS } from "@his/shared/insurance-rules";
import { ID_PROOF_TYPE_LABELS } from "@his/shared/stay-end-rules";
import { Money } from "../../../shared/Money.jsx";
import { hospitalDateOf } from "./times.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { readRupees } from "../cashier/cashier-money.js";
import { formatPaisePlain } from "@his/shared/money";
import { Buttons, Outcome, Shell, issuesOf } from "./dialog-parts.jsx";
import { useCloseClaim, useProposePayerCredit, useSaveEligibility } from "./insurance.queries.js";

const paiseText = (p) => (p === null || p === undefined ? "" : formatPaisePlain(p));

/** Eligibility: `view.eligibility` (or null) fills the boxes; the payer is the admission's own (it cannot be changed here). */
export function EligibilityDialog({ caseView, onClose }) {
  const save = useSaveEligibility(caseView.id);
  const e = caseView.eligibility;
  const [v, setV] = useState({
    policyNumber: e?.policyNumber ?? "",
    memberName: e?.memberName ?? "",
    relationship: e?.relationship ?? "SELF",
    policyValidUntil: e?.policyValidUntil ?? "",
    policyWarningAcknowledged: e?.policyWarningAcknowledged ?? false,
    idType: e?.idProof.type ?? ID_PROOF_TYPES[0],
    last4: e?.idProof.last4 ?? "",
    sumInsured: paiseText(e?.sumInsuredPaise),
    coPay: e?.coPayPercent === null || e?.coPayPercent === undefined ? "" : String(e.coPayPercent),
    bedClass: e?.eligibleBedClass ?? "",
    roomRent: paiseText(e?.eligibleRoomRentPaise),
    consentSignedOn: e?.consentSignedOn ?? "",
  });
  const [errors, setErrors] = useState({});
  const set = (name) => (ev) => {
    const { type, checked, value } = ev.currentTarget;
    const next = type === "checkbox" ? checked : value;
    setV((s) => ({ ...s, [name]: next }));
  };
  const admittedOn = hospitalDateOf(caseView.admission.admittedAt);
  const expired = v.policyValidUntil !== "" && v.policyValidUntil < admittedOn;
  function submit() {
    if (save.isPending) return;
    const local = {};
    const money = (name, typed, label) => {
      if (typed.trim() === "") return null;
      const r = readRupees(typed);
      if (r.ok) return r.paise;
      local[name] = r.message ?? `Enter ${label} in rupees`;
      return null;
    };
    const body = {
      version: caseView.version,
      payerId: caseView.payer.id,
      policyNumber: v.policyNumber.trim(),
      memberName: v.memberName.trim(),
      relationship: v.relationship,
      policyValidUntil: v.policyValidUntil,
      policyWarningAcknowledged: v.policyWarningAcknowledged,
      idProof: { type: v.idType, last4: v.last4.trim() },
      sumInsuredPaise: money("sumInsuredPaise", v.sumInsured, "the sum insured"),
      coPayPercent: v.coPay.trim() === "" ? null : Number(v.coPay),
      eligibleBedClass: v.bedClass === "" ? null : v.bedClass,
      eligibleRoomRentPaise: money("eligibleRoomRentPaise", v.roomRent, "the room rent"),
      consentSignedOn: v.consentSignedOn === "" ? null : v.consentSignedOn,
    };
    const parsed = eligibilityRequest.safeParse(body);
    const found = { ...(parsed.success ? {} : issuesOf(parsed.error)), ...local };
    if (parsed.error?.issues.some((i) => i.path[0] === "idProof")) found.last4 = parsed.error.issues.find((i) => i.path[0] === "idProof").message;
    if (expired && !v.policyWarningAcknowledged) found.policyWarningAcknowledged = POLICY_EXPIRED_WARNING;
    if (Object.keys(found).length > 0) return setErrors(found);
    setErrors({});
    save.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <Shell title="Eligibility" onClose={onClose} pending={save.isPending} size="lg">
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">Payer: {caseView.payer.name}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label="Policy or card number" autoComplete="off" spellCheck={false} value={v.policyNumber} onChange={set("policyNumber")} error={errors.policyNumber} data-autofocus />
            <TextInput label="Member's name" autoComplete="off" value={v.memberName} onChange={set("memberName")} error={errors.memberName} />
            <NativeSelect label="Relationship to the policy holder" value={v.relationship} onChange={set("relationship")} data={POLICY_RELATIONSHIPS.map((r) => ({ value: r, label: POLICY_RELATIONSHIP_LABELS[r] }))} error={errors.relationship} />
            <TextInput type="date" label="Policy valid until" value={v.policyValidUntil} onChange={set("policyValidUntil")} error={errors.policyValidUntil} />
            <NativeSelect label="ID proof" value={v.idType} onChange={set("idType")} data={ID_PROOF_TYPES.map((t) => ({ value: t, label: ID_PROOF_TYPE_LABELS[t] ?? t }))} error={errors.idProof} />
            <TextInput label="Last 4 characters of the ID" description="Only the last 4 are kept" autoComplete="off" maxLength={4} value={v.last4} onChange={set("last4")} error={errors.last4} />
            <TextInput label="Sum insured (optional)" inputMode="decimal" leftSection="₹" value={v.sumInsured} onChange={set("sumInsured")} error={errors.sumInsuredPaise} />
            <TextInput label="Co-pay per cent (optional)" inputMode="numeric" value={v.coPay} onChange={set("coPay")} error={errors.coPayPercent} />
            <NativeSelect label="Eligible bed class (optional)" value={v.bedClass} onChange={set("bedClass")} data={[{ value: "", label: "Not stated" }, ...BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] }))]} error={errors.eligibleBedClass} />
            <TextInput label="or room rent per day (optional)" inputMode="decimal" leftSection="₹" value={v.roomRent} onChange={set("roomRent")} error={errors.eligibleRoomRentPaise} />
          </SimpleGrid>
          <TextInput type="date" label="Patient's consent to share records with the payer, signed on" value={v.consentSignedOn} onChange={set("consentSignedOn")} error={errors.consentSignedOn} />
          {expired && <Checkbox label={POLICY_EXPIRED_WARNING} checked={v.policyWarningAcknowledged} onChange={set("policyWarningAcknowledged")} error={errors.policyWarningAcknowledged} />}
          <Outcome mutation={save} onRetry={submit} />
          <Buttons onClose={onClose} pending={save.isPending} label="Save eligibility" />
        </Stack>
      </form>
    </Shell>
  );
}

/**
 * Whether Close claim is direct (E7): only when the payments equal the payer's credit, with no deduction and no write-off. Any deduction or any amount
 * outstanding goes through approval (Propose closing).
 */
export const closesDirectly = (amounts) => amounts.outstandingPaise === 0 && !(amounts.deductionsPaise > 0) && !(amounts.writtenOffPaise > 0);

/**
 * Close claim (direct) or Propose closing (billing head decides within the limit for write-offs and deductions, the medical superintendent above it). A
 * proposal writes off exactly the outstanding amount (0 when the payer deducted what is left); the reason is at least CLOSE_REASON_MIN characters. `onDone(what, result)` gets
 * "CLOSED" or "PROPOSED".
 */
export function CloseDialog({ caseView, onClose, onDone }) {
  const close = useCloseClaim(caseView.id);
  const attempt = useAttemptKey();
  const { outstandingPaise: outstanding, deductionsPaise: deductions } = caseView.amounts;
  const direct = closesDirectly(caseView.amounts);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    if (close.isPending) return;
    const body = { version: caseView.version, writeOff: direct ? null : { amountPaise: outstanding, reason: reason.trim() } };
    // A write-off of 0 (the payer deducted what was left) is a proposal too; the shared schema asks for 1 or more, so only the reason is checked then.
    const parsed = outstanding === 0 && !direct ? (reason.trim().length >= CLOSE_REASON_MIN ? { success: true, data: body } : { success: false, error: { issues: [{ message: `Write why, in at least ${CLOSE_REASON_MIN} characters` }] } }) : closeClaimRequest.safeParse(body);
    if (!parsed.success) return setErrors({ reason: parsed.error.issues[0].message });
    setErrors({});
    close.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (data) => { onDone(direct ? "CLOSED" : "PROPOSED", data); onClose(); } });
  }
  return (
    <Shell title={direct ? "Close claim" : "Propose closing"} onClose={onClose} pending={close.isPending}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          submit();
        }}
      >
        <Stack>
          {direct ? (
            <Text size="sm">The payments equal what the payer was to pay, with nothing deducted or written off. Close this claim?</Text>
          ) : (
            <>
              <Text size="sm">
                {deductions > 0 && (
                  <>
                    The payer deducted <Money paise={deductions} fw={700} />. Each deduction is listed to the approver with its reason.{" "}
                  </>
                )}
                {outstanding > 0 ? (
                  <>
                    <Money paise={outstanding} fw={700} /> is still outstanding and would be written off.
                  </>
                ) : (
                  <>Nothing more is outstanding.</>
                )}{" "}
                A claim with a deduction or an amount outstanding is closed only with approval: the billing head decides within the limit for write-offs and deductions, the medical superintendent above it.
              </Text>
              <Textarea label="Why the claim is closed this way" description={`At least ${CLOSE_REASON_MIN} characters`} autosize minRows={2} value={reason} onChange={(ev) => setReason(ev.currentTarget.value)} error={errors.reason} data-autofocus />
            </>
          )}
          <Outcome mutation={close} onRetry={submit} />
          <Buttons onClose={onClose} pending={close.isPending} label={direct ? "Close claim" : "Propose closing"} />
        </Stack>
      </form>
    </Shell>
  );
}

/** Payer will pay, proposed from the case. The amount is the server's; a refusal says the part to collect first. */
export function PayerCreditDialog({ caseId, finalBillId, payerPartPaise, duePaise, onClose, onDone }) {
  const propose = useProposePayerCredit(caseId);
  const attempt = useAttemptKey();
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    if (propose.isPending) return;
    const parsed = payerCreditFromCaseRequest.safeParse({ finalBillId, note: note.trim() === "" ? null : note.trim() });
    if (!parsed.success) return setErrors(issuesOf(parsed.error));
    setErrors({});
    propose.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { onDone?.(); onClose(); } });
  }
  return (
    <Shell title="Propose Payer will pay" onClose={onClose} pending={propose.isPending}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            The payer's part is <Money paise={payerPartPaise} fw={700} /> and the amount still due is <Money paise={duePaise} fw={700} />. The credit is for that amount, with the payer's final approval reference. The billing head approves it.
          </Text>
          {payerPartPaise !== duePaise && (
            <Alert color="orange" role="status">
              These are not equal yet. Collect the patient's part as a settlement first.
            </Alert>
          )}
          <Textarea label="Note (optional)" autosize minRows={2} value={note} onChange={(ev) => setNote(ev.currentTarget.value)} error={errors.note} maxLength={300} />
          <Outcome mutation={propose} onRetry={submit} />
          <Buttons onClose={onClose} pending={propose.isPending} label="Propose Payer will pay" />
        </Stack>
      </form>
    </Shell>
  );
}
