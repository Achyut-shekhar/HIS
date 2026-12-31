// What a radiologist reads before deciding an imaging study setup change (GET /approvals/:id, kind
// radiology.study_setup_change): a new setup's fields, or a new version against the version it was written
// from, field by field, with the three template sections shown in full.
import { Text } from "@mantine/core";
import { DiffTable } from "../../../shared/masters/parts.jsx";
import { readDetail } from "../../../shared/masters/detail.js";
import { ReviewFrame } from "../../../shared/masters/ReviewFrame.jsx";
import { YES_NO } from "../../../shared/masters/words.js";
import { modalityWords, slotWords } from "../words.js";
import { TEMPLATE_FIELDS } from "./study-form.js";

const slot = (m) => (typeof m === "number" ? slotWords(m) : "");
const fields = (v) => [
  { label: "Slot length", value: slot(v?.slotMinutes) },
  { label: "Uses contrast", value: v ? YES_NO(v.usesContrast) : "" },
  { label: "Preparation", value: v?.preparation ?? "" },
  ...TEMPLATE_FIELDS.map((t) => ({ label: `Template: ${t.label}`, value: v?.[t.name] ?? "" })),
];

export function StudySetupChangeReview({ request, detail }) {
  const review = readDetail(detail);
  const { change: c, before: b, op } = review;
  if (!c) return null;
  const after = fields(c);
  return (
    <ReviewFrame request={request} review={review}>
      {op === "DEFINITION_CREATE" && (
        <DiffTable showBefore={false} afterHeader="Proposed" rows={[{ label: "Modality", after: modalityWords(c.modality) }, ...after.map((a) => ({ label: a.label, after: a.value }))]} />
      )}
      {op === "VERSION" && (
        <>
          <Text size="xs" c="dimmed">
            Written from version {c.baseVersion}. The modality never changes.
          </Text>
          <DiffTable rows={fields(b).map((x, i) => ({ label: x.label, before: x.value, after: after[i].value }))} />
        </>
      )}
    </ReviewFrame>
  );
}
