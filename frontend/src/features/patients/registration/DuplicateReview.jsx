// The duplicate review: a modal after a 409 from POST /patients. The clerk
// decides, card by card, whether a likely match is the same person. The state
// is review-state.js (a pure reducer); this lays it out and maps keys.
//
// Keys on a focused card: Enter opens the patient (same person: the default),
// N marks a different person and 1-5 then choose the reason, Esc goes back.
import { useEffect, useRef } from "react";
import { Alert, Badge, Button, Group, Modal, Paper, Radio, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { formatAgeSex, relationLine } from "../format.js";
import {
  askPrompt,
  BAND,
  canRegister,
  candidatesIn,
  cardKeyAction,
  comparisonRows,
  DIFFERENT_REASONS,
  focusTarget,
  isDecided,
  noteError,
  reasonWords,
} from "./review-state.js";

const STATE_LOOK = Object.freeze({
  match: { color: "green", word: "Same" },
  differ: { color: "orange", word: "Differs" },
  unknown: { color: "gray", word: "Not recorded" },
});

function Comparison({ rows }) {
  return (
    <Table withRowBorders={false} verticalSpacing={2} fz="sm">
      <Table.Thead>
        <Table.Tr>
          <Table.Th />
          <Table.Th>Typed now</Table.Th>
          <Table.Th>Registered</Table.Th>
          <Table.Th />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.label}>
            <Table.Td c="dimmed">{r.label}</Table.Td>
            <Table.Td>{r.typed || "-"}</Table.Td>
            <Table.Td>{r.stored || "-"}</Table.Td>
            <Table.Td>
              <Badge size="sm" variant="light" color={STATE_LOOK[r.state].color}>
                {STATE_LOOK[r.state].word}
              </Badge>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function CardHeader({ candidate, today }) {
  const p = candidate.patient;
  return (
    <Group justify="space-between" align="flex-start">
      <div>
        <Text fw={700}>{p.fullName}</Text>
        <Text size="sm">
          <Text span ff="monospace">
            {formatUhid(p.uhid)}
          </Text>
          {"  "}
          {formatAgeSex(p, today)}
          {p.relative ? `  ${relationLine(p.sex, p.relative)}` : ""}
        </Text>
      </div>
      <Badge color={candidate.band === BAND.LIKELY ? "orange" : candidate.band === BAND.SAME_IDENTIFIER ? "red" : "gray"}>
        {candidate.band === BAND.SAME_IDENTIFIER ? "Same old number" : candidate.band === BAND.LIKELY ? "Likely the same" : "Possible"}
      </Badge>
    </Group>
  );
}

function Reasons({ reasons }) {
  return (
    <Text size="xs" c="dimmed">
      Why it is listed: {reasons.map(reasonWords).join(", ")}
    </Text>
  );
}

/**
 * Props: opened, review (state), dispatch, typed (the patient that was sent),
 * today, code (the 409's problem code), pending, onOpen(id),
 * onRemoveOldNumber(), onRegister(), onClose().
 */
export function DuplicateReview({ opened, review, dispatch, typed, today, code, pending, onOpen, onRemoveOldNumber, onRegister, onClose }) {
  const cards = useRef(new Map());
  const registerButton = useRef(null);
  const focusRequested = useRef(false);

  // Focus moves only on explicit steps (opening, a new list of candidates, a
  // decision, Enter in a note), never while the clerk is typing a note. The
  // modal stays open while "Register as new patient" resends, so a second 409
  // does not change `opened`: its list (a new array from initReview, which
  // only "init" makes) is what asks for focus then, so focus goes to the first
  // undecided LIKELY card of the new list.
  useEffect(() => {
    if (opened) focusRequested.current = true;
  }, [opened, review.candidates]);
  useEffect(() => {
    if (!opened || !focusRequested.current) return;
    focusRequested.current = false;
    const target = focusTarget(review);
    const el = target === "register" ? registerButton.current : cards.current.get(target);
    el?.focus();
  });

  function act(action) {
    if (!action) return;
    if (action.type === "open") return onOpen(action.id);
    if (action.type === "close") return onClose();
    dispatch(action);
    if (action.type === "reason" && action.reason !== "OTHER") focusRequested.current = true;
  }

  function onCardKey(event, id) {
    if (event.target !== event.currentTarget) return; // keys typed in the note, or on a button, are theirs
    const action = cardKeyAction(review, id, event.key);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    act(action);
  }

  function onModalKey(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (review.choosing !== null) dispatch({ type: "cancel" });
    else onClose();
  }

  const sameIdentifier = candidatesIn(review, BAND.SAME_IDENTIFIER);
  const likely = candidatesIn(review, BAND.LIKELY);
  const possible = candidatesIn(review, BAND.POSSIBLE);
  const allowed = canRegister(review);
  const cardRef = (id) => (el) => {
    if (el) cards.current.set(id, el);
    else cards.current.delete(id);
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnEscape={false}
      withCloseButton={false}
      size="xl"
      title={<Title order={4}>{code === "identifier_in_use" ? "This old hospital number is already registered" : "This patient may already be registered"}</Title>}
    >
      <Stack onKeyDown={onModalKey}>
        <Text size="sm">
          Pick an existing record only when two facts agree: the name and the age or date of birth, or the father&apos;s or husband&apos;s name, or the
          card. If you are still unsure, register as new and tell the supervisor.
        </Text>

        {sameIdentifier.map((c) => (
          <Paper key={c.patient.id} withBorder p="sm" tabIndex={0} ref={cardRef(c.patient.id)} onKeyDown={(e) => onCardKey(e, c.patient.id)} aria-label={`Match: ${c.patient.fullName}`}>
            <Stack gap="xs">
              <CardHeader candidate={c} today={today} />
              <Alert color="red" variant="light">
                The old hospital number belongs to this patient. It can never be registered again: open this record, or remove the number from the form and
                tell the supervisor.
              </Alert>
              <Comparison rows={comparisonRows(typed, c, today)} />
              <Group>
                <Button onClick={() => onOpen(c.patient.id)}>Open this patient (Enter)</Button>
                <Button variant="default" onClick={onRemoveOldNumber}>
                  Remove the old number from the form
                </Button>
              </Group>
            </Stack>
          </Paper>
        ))}

        {likely.map((c) => {
          const id = c.patient.id;
          const rows = comparisonRows(typed, c, today);
          const decision = review.decisions[id];
          const choosing = review.choosing === id;
          return (
            <Paper
              key={id}
              withBorder
              p="sm"
              tabIndex={0}
              ref={cardRef(id)}
              onKeyDown={(e) => onCardKey(e, id)}
              aria-label={`Likely match: ${c.patient.fullName}`}
              style={{ borderColor: isDecided(review, id) ? undefined : "var(--mantine-color-orange-5)" }}
            >
              <Stack gap="xs">
                <CardHeader candidate={c} today={today} />
                <Comparison rows={rows} />
                <Reasons reasons={c.reasons} />
                <Text size="sm" fw={600}>
                  {askPrompt(rows)}
                </Text>
                {(choosing || decision) && (
                  <Radio.Group
                    label="Different person, because (press 1-5)"
                    value={decision?.reason ?? null}
                    onChange={(reason) => act({ type: "reason", id, reason })}
                  >
                    <Stack gap={4} mt={4}>
                      {DIFFERENT_REASONS.map((r) => (
                        <Radio key={r.reason} value={r.reason} label={`${r.key}. ${r.label}`} />
                      ))}
                    </Stack>
                  </Radio.Group>
                )}
                {decision?.reason === "OTHER" && (
                  <TextInput
                    label="Note"
                    autoFocus
                    autoComplete="off"
                    value={decision.note}
                    error={noteError(review, id)}
                    onChange={(e) => {
                      const { value } = e.currentTarget;
                      dispatch({ type: "note", id, note: value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      focusRequested.current = true;
                      dispatch({ type: "cancel" });
                    }}
                  />
                )}
                <Group>
                  <Button onClick={() => onOpen(id)}>Open this patient: same person (Enter)</Button>
                  {decision ? (
                    <Button variant="subtle" color="gray" onClick={() => act({ type: "undo", id })}>
                      Undo the decision
                    </Button>
                  ) : (
                    <Button variant="default" onClick={() => act({ type: "different", id })}>
                      Different person (N)
                    </Button>
                  )}
                </Group>
              </Stack>
            </Paper>
          );
        })}

        {possible.length > 0 && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              Also similar (no decision needed)
            </Text>
            {possible.map((c) => (
              <Paper key={c.patient.id} withBorder p="xs" tabIndex={0} ref={cardRef(c.patient.id)} onKeyDown={(e) => onCardKey(e, c.patient.id)} aria-label={`Possible match: ${c.patient.fullName}`}>
                <Group justify="space-between">
                  <CardHeader candidate={c} today={today} />
                  <Button size="xs" variant="default" onClick={() => onOpen(c.patient.id)}>
                    Open
                  </Button>
                </Group>
                <Reasons reasons={c.reasons} />
              </Paper>
            ))}
          </Stack>
        )}

        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onClose}>
            Back to the form (Esc)
          </Button>
          <Button ref={registerButton} disabled={!allowed} loading={pending} onClick={onRegister}>
            Register as new patient
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
