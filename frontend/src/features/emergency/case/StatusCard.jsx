// The top of the case: the state, how and when the patient arrived, who brought them, the chief complaint, the times so
// far (arrival, triage, first seen by a doctor, disposition, departure) and, for a patient identified as someone who
// already has a UHID, the UHID noted for the merge.
import { Badge, Card, Group, SimpleGrid, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { formatUhid } from "@his/shared/uhid";
import { CategoryBadge, StateBadge } from "../parts.jsx";
import { arrivalModeWords, minutesWords } from "../words.js";
import { ProposeMergeCard } from "./ProposeMergeCard.jsx";
import { DoctorWait } from "../board/BoardPage.jsx";

function Field({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </div>
  );
}

export function StatusCard({ kase: c }) {
  const lastTriage = c.triage[c.triage.length - 1] ?? null;
  const by = c.broughtBy;
  const broughtBy = by ? [by.name, by.relation, by.phone].filter(Boolean).join(", ") : "";
  return (
    <Card withBorder aria-label="Case">
      <Stack gap="sm">
        <Group gap="xs">
          <CategoryBadge category={c.category} name={c.categoryName} />
          <StateBadge row={c} />
          {c.overdue && (
            <Badge color="red" variant="filled">
              Overdue
            </Badge>
          )}
        </Group>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Field label="Visit number">
            <Text span ff="monospace">
              {c.visitNo}
            </Text>
          </Field>
          <Field label="Arrived">
            {formatInstant(c.arrivedAt)} ({arrivalModeWords(c.arrivalMode)})
          </Field>
          <Field label="Brought by">{broughtBy || "Not recorded"}</Field>
          <Field label="Chief complaint">{lastTriage?.chiefComplaint ?? c.chiefComplaint ?? "Not recorded"}</Field>
          <Field label="Triaged">{c.firstTriagedAt ? `${formatInstant(c.firstTriagedAt)} (${minutesWords(c.arrivalToTriageMinutes)} after arrival)` : "Not yet"}</Field>
          <Field label="Doctor">{c.doctorFirstSeenAt ? `${formatInstant(c.doctorFirstSeenAt)} (${minutesWords(c.arrivalToDoctorMinutes)} after arrival)` : <DoctorWait row={c} />}</Field>
        </SimpleGrid>
        {c.notedUhid && (
          <Text size="sm" role="status">
            This patient already has the UHID <Text span ff="monospace" fw={700}>{formatUhid(c.notedUhid)}</Text>, noted for the merge of the two records.
          </Text>
        )}
        {c.notedUhid && <ProposeMergeCard kase={c} />}
      </Stack>
    </Card>
  );
}
