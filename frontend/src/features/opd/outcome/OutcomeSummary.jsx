// A visit's outcome in words (slice 7): the line ("Follow-up on 23 Dec 2026",
// "Referred to Cardiology") and, where the server sent them, the details. The
// server sends front office only the kind, the date, and a referral's
// department and doctor: no reason, diagnosis or note, so none is shown. The
// summary shows exactly what it is given and works nothing out.
import { Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { ADMISSION_STATUS_WORDS, OUTCOME_KINDS, REFERRAL_STATUS_WORDS, diagnosisLine, outcomeLine, urgencyWords, wardTypeWords } from "./outcome-words.js";

export function OutcomeSummary({ outcome }) {
  if (!outcome) {
    return (
      <Text size="sm" c="dimmed">
        No outcome recorded yet.
      </Text>
    );
  }
  const r = outcome.kind === OUTCOME_KINDS.REFERRAL ? outcome.referral : null;
  const a = outcome.kind === OUTCOME_KINDS.ADMISSION ? outcome.admission : null;
  const topNote = outcome.note;
  return (
    <Stack gap={2} aria-label="Outcome">
      <Text fw={600}>{outcomeLine(outcome)}</Text>
      {r?.status && <Text size="sm">Referral: {REFERRAL_STATUS_WORDS[r.status] ?? "Unknown"}</Text>}
      {r?.reason && <Text size="sm">Reason: {r.reason}</Text>}
      {a?.status && <Text size="sm">Admission request: {ADMISSION_STATUS_WORDS[a.status] ?? "Unknown"}</Text>}
      {a && (
        <Text size="sm">
          {[a.wardType && `Ward type: ${wardTypeWords(a.wardType)}`, a.urgency && `Urgency: ${urgencyWords(a.urgency)}`].filter(Boolean).join(" · ")}
        </Text>
      )}
      {a?.diagnosis && <Text size="sm">Provisional diagnosis: {diagnosisLine(a.diagnosis)}</Text>}
      {a?.note && <Text size="sm">Admission note: {a.note}</Text>}
      {topNote && <Text size="sm">Note: {topNote}</Text>}
      {outcome.decidedAt && (
        <Text size="xs" c="dimmed">
          Recorded {formatInstant(outcome.decidedAt)}
          {outcome.decidedBy?.fullName ? ` by ${outcome.decidedBy.fullName}` : ""}
        </Text>
      )}
    </Stack>
  );
}
