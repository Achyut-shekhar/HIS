// A submitted handover's notes, read-only (slice 21, Inpatient care 6): per patient the SBAR text, the facts frozen at
// hand-over (early-warning score, missed doses, diet, whether the patient had left the unit) and the addenda, with Add
// addendum when the caller may. Used by the ward's Handover page, the chart's Handover tab and the Handovers page.
import { useState } from "react";
import { Badge, Button, Card, Group, Stack, Text, Textarea } from "@mantine/core";
import { ADDENDUM_MAX, SBAR_FIELDS, SBAR_LABELS } from "@his/shared/contracts/handover-diet";
import { handoverAddendumRequest } from "@his/shared/contracts/handover-diet";
import { formatUhid } from "@his/shared/uhid";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { SEX_SHORT } from "../words.js";
import { useAddHandoverAddendum } from "./handover.queries.js";
import { handoverRefusalText } from "./handover-words.js";

export const patientLine = (p) => [p.ageText, SEX_SHORT[p.sex]].filter(Boolean).join(" · ");

/** The facts frozen at hand-over. */
export function Facts({ facts }) {
  if (!facts) return null;
  return (
    <Group gap="xs" aria-label="Facts at hand-over">
      {facts.ewsScore !== null && facts.ewsScore !== undefined ? (
        <>
          <Text size="xs">Score {facts.ewsScore}</Text>
          <BandBadge band={facts.ewsBand} />
        </>
      ) : (
        <Text size="xs" c="dimmed">
          No score
        </Text>
      )}
      {facts.missedDoses !== null && facts.missedDoses !== undefined && <Text size="xs">Missed doses: {facts.missedDoses}</Text>}
      {facts.dietSummary && <Text size="xs">Diet: {facts.dietSummary}</Text>}
      {facts.inWardAtSubmit === false && (
        <Badge color="gray" variant="light" size="sm" tt="none">
          Left the unit before hand-over
        </Badge>
      )}
    </Group>
  );
}

function AddendumDialog({ note, onClose }) {
  const add = useAddHandoverAddendum(note.id);
  const attempt = useAttemptKey();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState(null);
  function save() {
    add.reset();
    const parsed = handoverAddendumRequest.safeParse({ text });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Write the addendum");
      return;
    }
    setProblem(null);
    add.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onClose();
        },
      },
    );
  }
  return (
    <ConfirmDialog
      opened
      title={`Add addendum for ${note.patient.fullName}`}
      confirmLabel="Save addendum"
      pending={add.isPending}
      error={add.isError ? handoverRefusalText(add.error) : null}
      onConfirm={save}
      onCancel={() => {
        if (!add.isPending) onClose();
      }}
    >
      <Stack gap="xs">
        <Text size="sm">An addendum is added under the note. The note itself is never changed.</Text>
        <Textarea label="Addendum" value={text} onChange={(e) => setText(e.currentTarget.value)} maxLength={ADDENDUM_MAX} autosize minRows={3} error={problem} data-autofocus />
      </Stack>
    </ConfirmDialog>
  );
}

/** One patient's submitted note. canAddendum: the caller may add one (and the window is open). */
export function NoteCard({ note, canAddendum = false }) {
  const [adding, setAdding] = useState(false);
  return (
    <Card withBorder aria-label={`Handover note of ${note.patient.fullName}`}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start">
          <div>
            <Group gap="xs">
              {note.bed && (
                <Badge variant="light" color="gray" tt="none">
                  Bed {note.bed.code}
                </Badge>
              )}
              <Text fw={600}>{note.patient.fullName}</Text>
            </Group>
            <Text size="xs" c="dimmed">
              {patientLine(note.patient)} · {formatUhid(note.patient.uhid)}
            </Text>
          </div>
          {canAddendum && (
            <Button size="xs" variant="default" onClick={() => setAdding(true)} aria-label={`Add addendum for ${note.patient.fullName}`}>
              Add addendum
            </Button>
          )}
        </Group>
        <Facts facts={note.facts} />
        {SBAR_FIELDS.filter((f) => note[f]).map((f) => (
          <div key={f}>
            <Text size="xs" fw={600} c="dimmed">
              {SBAR_LABELS[f]}
            </Text>
            <Text size="sm">{note[f]}</Text>
          </div>
        ))}
        <Text size="xs" c="dimmed">
          Written by {note.writtenBy.fullName}, {formatInstant(note.writtenAt)}
        </Text>
        {note.addenda?.length > 0 && (
          <Stack gap={4} aria-label="Addenda">
            {note.addenda.map((a) => (
              <Text key={a.id} size="sm">
                <Text span fw={600}>
                  Addendum:
                </Text>{" "}
                {a.text}{" "}
                <Text span size="xs" c="dimmed">
                  ({a.writtenBy.fullName}, {formatInstant(a.writtenAt)})
                </Text>
              </Text>
            ))}
          </Stack>
        )}
      </Stack>
      {adding && <AddendumDialog note={note} onClose={() => setAdding(false)} />}
    </Card>
  );
}
