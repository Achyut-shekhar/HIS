// The form of one step of the claim (E4 steps 2 to 6): Pre-authorisation sent, Query received and answered, Approved, Denied, Enhancement sent, Final
// approval sent and received, Claim submitted, Payment received, Deduction, Claim rejected. One field list per kind; the body is checked against
// the shared caseEventRequest before it is sent, and carries the case's `version` and one Idempotency-Key per attempt. Amounts are typed in rupees and read
// into whole paise by the money helpers; times are hospital times. Nothing here is a price: these are amounts the payer stated.
import { useState } from "react";
import { Checkbox, Select, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { caseEventRequest } from "@his/shared/contracts/insurance";
import { DEDUCTION_REASON_LABELS, DEDUCTION_REASONS, DOCUMENT_STEPS, EVENT_KIND_LABELS, HOW_SENT, HOW_SENT_LABELS, PAYER_DOCUMENT_LABELS, SENT_DOCUMENT_KINDS } from "@his/shared/insurance-rules";
import { DOCUMENT_KIND_LABELS } from "@his/shared/records-rules";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { readRupees } from "../cashier/cashier-money.js";
import { Buttons, Outcome, Shell, issuesOf } from "./dialog-parts.jsx";
import { useRecordStep } from "./insurance.queries.js";
import { hospitalDateText, hospitalTimeText, instantFromText } from "./times.js";

const DOC_LABELS = { ...DOCUMENT_KIND_LABELS, ...PAYER_DOCUMENT_LABELS };
const TIME = "time";
const DATE = "date";
const MONEY = "money";
const INT = "int";
const TEXT = "text";
const AREA = "area";
const HOW = "how";
const REASON = "reason";
const DOCS = "docs";

// [name, type, label, { optional, hint }]
const OPT = { optional: true };
const SPECS = {
  PREAUTH_SENT: [
    ["occurredAt", TIME, "Time sent"],
    ["requestedPaise", MONEY, "Requested amount"],
    ["provisionalDiagnosis", TEXT, "Provisional diagnosis"],
    ["diagnosisCode", TEXT, "ICD-10 code (optional)", OPT],
    ["plannedTreatment", AREA, "Planned treatment"],
    ["expectedDays", INT, "Expected days of stay"],
    ["reference", TEXT, "The payer's reference"],
    ["howSent", HOW, "How it was sent"],
    ["documents", DOCS, "Documents sent"],
  ],
  QUERY_RECEIVED: [
    ["occurredAt", TIME, "Time received"],
    ["question", AREA, "The payer's question"],
    ["reference", TEXT, "The payer's reference (optional)", OPT],
  ],
  QUERY_ANSWERED: [
    ["occurredAt", TIME, "Time answered"],
    ["answer", AREA, "The answer"],
    ["howSent", HOW, "How it was sent (optional)", OPT],
    ["documents", DOCS, "Documents sent (optional)"],
  ],
  APPROVED: [
    ["occurredAt", TIME, "Time approved"],
    ["approvedPaise", MONEY, "Approved amount (the new total)"],
    ["reference", TEXT, "The payer's approval reference"],
  ],
  DENIED: [
    ["occurredAt", TIME, "Time denied"],
    ["reason", AREA, "The reason the payer gave"],
    ["reference", TEXT, "The payer's reference (optional)", OPT],
  ],
  ENHANCEMENT_SENT: [
    ["occurredAt", TIME, "Time sent"],
    ["requestedPaise", MONEY, "New requested total"],
    ["reason", AREA, "Why more is needed"],
    ["reference", TEXT, "The payer's reference (optional)", OPT],
    ["howSent", HOW, "How it was sent"],
    ["documents", DOCS, "Documents sent"],
  ],
  FINAL_SENT: [
    ["occurredAt", TIME, "Time sent"],
    ["reference", TEXT, "The payer's reference (optional)", OPT],
    ["howSent", HOW, "How it was sent"],
    ["documents", DOCS, "Documents sent"],
  ],
  FINAL_RECEIVED: [
    ["occurredAt", TIME, "Time received"],
    ["approvedPaise", MONEY, "Final approved amount"],
    ["reference", TEXT, "The payer's final approval reference"],
    ["coPayPaise", MONEY, "Co-pay the payer will not pay (optional)", OPT],
    ["nonPayablePaise", MONEY, "Non-payable items (optional)", OPT],
    ["note", AREA, "Note (optional)", OPT],
  ],
  CLAIM_SUBMITTED: [
    ["occurredAt", TIME, "Time uploaded"],
    ["claimNumber", TEXT, "The payer's claim number"],
    ["howSent", HOW, "How it was sent"],
    ["documents", DOCS, "Documents sent"],
  ],
  PAYMENT_RECEIVED: [
    ["amountPaise", MONEY, "Amount received"],
    ["receivedOn", DATE, "Date received"],
    ["paymentReference", TEXT, "The payer's payment reference (such as the UTR)"],
  ],
  DEDUCTION: [
    ["occurredAt", TIME, "Time recorded"],
    ["amountPaise", MONEY, "Amount deducted"],
    ["reasonCode", REASON, "Reason"],
    ["note", AREA, "Note (needed for Other)", OPT],
  ],
  CLAIM_REJECTED: [
    ["occurredAt", TIME, "Time rejected"],
    ["reason", AREA, "The reason the payer gave"],
    ["reference", TEXT, "The payer's reference (optional)", OPT],
  ],
};

function initial(kind) {
  const v = {};
  for (const [name, type] of SPECS[kind]) v[name] = type === TIME ? hospitalTimeText() : type === DATE ? hospitalDateText() : type === DOCS ? [] : "";
  return v;
}

/** The request body from what was typed, and the messages of what could not be read. Pure. */
export function stepBody(kind, version, v) {
  const body = { kind, version };
  const local = {};
  for (const [name, type, , o] of SPECS[kind]) {
    const raw = v[name];
    if (type === TIME) {
      const at = instantFromText(raw);
      if (at) body[name] = at;
    } else if (type === MONEY) {
      const r = readRupees(raw);
      if (r.ok) body[name] = r.paise;
      else if (r.message) local[name] = r.message;
      else if (o?.optional) continue;
    } else if (type === INT) {
      if (String(raw).trim() !== "") body[name] = Number(raw);
    } else if (type === DOCS) {
      body[name] = raw;
    } else if (type === TEXT || type === AREA || type === HOW || type === REASON || type === DATE) {
      const t = typeof raw === "string" ? raw.trim() : raw;
      if (t === "" && (o?.optional || type === HOW)) {
        if (kind === "QUERY_ANSWERED" && name === "howSent") body[name] = null;
        continue;
      }
      body[name] = t;
    }
  }
  return { body, local };
}

export function StepDialog({ kind, caseView, onClose }) {
  const record = useRecordStep(caseView.id);
  const attempt = useAttemptKey();
  const [v, setV] = useState(() => initial(kind));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const next = e?.currentTarget ? e.currentTarget.value : e;
    setV((s) => ({ ...s, [name]: next }));
  };
  function send(body) {
    record.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: onClose });
  }
  function submit() {
    if (record.isPending) return;
    const { body, local } = stepBody(kind, caseView.version, v);
    const parsed = caseEventRequest.safeParse(body);
    if (!parsed.success || Object.keys(local).length > 0) return setErrors({ ...(parsed.success ? {} : issuesOf(parsed.error)), ...local });
    setErrors({});
    send(parsed.data);
  }
  const hasDocs = DOCUMENT_STEPS.includes(kind);
  return (
    <Shell title={EVENT_KIND_LABELS[kind]} onClose={onClose} pending={record.isPending}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          {SPECS[kind].map(([name, type, label, o], i) => {
            const error = errors[name];
            const common = { label, error, "data-autofocus": i === 0 ? true : undefined };
            if (type === TIME) return <TextInput key={name} type="datetime-local" description="Hospital time, up to 7 days ago, not in the future" value={v[name]} onChange={set(name)} {...common} />;
            if (type === DATE) return <TextInput key={name} type="date" description="Today or up to 7 days ago" value={v[name]} onChange={set(name)} {...common} />;
            if (type === MONEY) return <TextInput key={name} inputMode="decimal" autoComplete="off" placeholder="0.00" leftSection="₹" value={v[name]} onChange={set(name)} {...common} />;
            if (type === INT) return <TextInput key={name} inputMode="numeric" autoComplete="off" value={v[name]} onChange={set(name)} {...common} />;
            if (type === TEXT) return <TextInput key={name} autoComplete="off" value={v[name]} onChange={set(name)} {...common} />;
            if (type === AREA) return <Textarea key={name} autosize minRows={2} value={v[name]} onChange={set(name)} {...common} />;
            if (type === HOW) return <Select key={name} clearable={o?.optional} data={HOW_SENT.map((h) => ({ value: h, label: HOW_SENT_LABELS[h] }))} value={v[name] || null} onChange={(x) => set(name)(x ?? "")} {...common} />;
            if (type === REASON) return <Select key={name} data={DEDUCTION_REASONS.map((r) => ({ value: r, label: DEDUCTION_REASON_LABELS[r] }))} value={v[name] || null} onChange={(x) => set(name)(x ?? "")} {...common} />;
            return (
              <Checkbox.Group key={name} label={label} error={error} value={v[name]} onChange={set(name)}>
                <Stack gap={4} mt={4}>
                  {SENT_DOCUMENT_KINDS.map((d) => (
                    <Checkbox key={d} value={d} label={DOC_LABELS[d]} />
                  ))}
                </Stack>
              </Checkbox.Group>
            );
          })}
          {hasDocs && caseView.medicoLegal && (
            <Text size="xs" c="dimmed">
              This is a medico-legal stay: the newest release approved for the insurer by the medical superintendent that covers these documents is used. If there is none, the step is refused until medical records request one in Releases.
            </Text>
          )}
          {hasDocs && (
            <Text size="xs" c="dimmed">
              Sending documents is also written to medical records as a release of copies to the payer, under the patient's consent recorded at Eligibility.
            </Text>
          )}
          <Outcome mutation={record} onRetry={submit} />
          <Buttons onClose={onClose} pending={record.isPending} label="Record this step" />
        </Stack>
      </form>
    </Shell>
  );
}
