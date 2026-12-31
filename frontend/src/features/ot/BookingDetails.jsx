// A booking in words: who and where, what, who operates, when and where, the implants needed, its status, and the two ticks
// that confirm it (a valid pre-anaesthetic check that says fit, and the procedure consent). No price is ever shown.
import { Alert, Badge, Card, Group, List, Stack, Text, Title } from "@mantine/core";
import { CONFIRMING_FITNESS } from "@his/shared/contracts/ot";
import { formatInstant, formatTime } from "../../shared/when.js";
import { CONSENT_LANGUAGE_WORDS } from "../inpatient/words.js";
import { STATUS_COLOURS, anaesthesiaWords, asaWords, fitnessWords, sideWords, statusWords } from "./words.js";

export function StatusBadge({ status }) {
  return (
    <Badge color={STATUS_COLOURS[status] ?? "gray"} variant="light" tt="none">
      {statusWords(status)}
    </Badge>
  );
}

function Row({ label, children }) {
  return (
    <Group gap="xs" align="flex-start" wrap="nowrap">
      <Text size="sm" c="dimmed" w={170} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </Group>
  );
}

export function PacSummary({ pac, valid }) {
  if (!pac) return <Text size="sm">No pre-anaesthetic check is recorded.</Text>;
  return (
    <Stack gap={2} aria-label="Latest pre-anaesthetic check">
      <Text size="sm">
        {fitnessWords(pac.fitness)}, {asaWords(pac.asaClass)}
        {pac.emergency ? " (emergency)" : ""}, Mallampati class {pac.mallampati}. Signed by {pac.signedBy.fullName} on {formatInstant(pac.signedAt)}.
        {CONFIRMING_FITNESS.includes(pac.fitness) ? (valid ? " Valid for this operation." : " Too old for this operation date: a new check is needed.") : ""}
      </Text>
      <Text size="sm">History and findings: {pac.history}</Text>
      {pac.investigations && <Text size="sm">Investigations reviewed: {pac.investigations}</Text>}
      {pac.airwayNotes && <Text size="sm">Airway: {pac.airwayNotes}</Text>}
      {pac.conditions && <Text size="sm">Conditions: {pac.conditions}</Text>}
      {pac.fastingAdvice && <Text size="sm">Fasting advice: {pac.fastingAdvice}</Text>}
      <Text size="sm">Planned anaesthesia: {anaesthesiaWords(pac.plannedAnaesthesia)}</Text>
    </Stack>
  );
}

export function ConsentSummary({ consent }) {
  if (!consent) return <Text size="sm">The procedure consent is not recorded.</Text>;
  const who = consent.signer.kind === "PATIENT" ? "the patient" : `${consent.signer.name} (${consent.signer.relationship}, ${consent.signer.phone})`;
  return (
    <Text size="sm" aria-label="Procedure consent recorded">
      Form {consent.formNo}, signed by {who} on {formatInstant(consent.signedAt)}, explained in {CONSENT_LANGUAGE_WORDS[consent.language] ?? consent.language}.{" "}
      {consent.anaesthesiaIncluded ? "It includes anaesthesia." : "It does not include anaesthesia."} Recorded by {consent.recordedBy.fullName}.
    </Text>
  );
}

export function BookingDetails({ booking }) {
  const b = booking;
  const pacTick = Boolean(b.pac) && b.pacValid && CONFIRMING_FITNESS.includes(b.pac.fitness);
  const done = b.status === "CLOSED" || b.status === "CANCELLED" || b.status === "IN_PROGRESS";
  return (
    <Stack gap="md">
      <Card withBorder aria-label="Booking">
        <Stack gap={6}>
          <Group justify="space-between">
            <Title order={3} size="h4">
              {b.procedure.name}
            </Title>
            <StatusBadge status={b.status} />
          </Group>
          <Text size="sm">{b.statusText}</Text>
          <Row label="Patient">
            {b.patient.fullName}, {b.patient.ageText}, UHID {b.patient.uhid}
          </Row>
          <Row label="Admission">
            {b.ipNo}, {b.wardName ?? "no bed"}, {b.departmentName}
          </Row>
          <Row label="Operation">
            {b.procedureText}, side: {sideWords(b.side)}
          </Row>
          <Row label="Surgeon">{b.surgeon.fullName}</Row>
          {b.assistantText && <Row label="Assistant">{b.assistantText}</Row>}
          <Row label="Anaesthetist">{b.anaesthetist ? b.anaesthetist.fullName : "Not chosen yet"}</Row>
          <Row label="Planned anaesthesia">{anaesthesiaWords(b.plannedAnaesthesia)}</Row>
          <Row label="Theatre">{b.theatre.name}</Row>
          <Row label="When">
            {formatInstant(b.startAt)} to {formatTime(b.endAt)} ({b.durationMin} minutes)
          </Row>
          <Row label="Implants needed">
            {b.implantsNeeded.length === 0 ? (
              "None"
            ) : (
              <List size="sm" listStyleType="none" withPadding={false}>
                {b.implantsNeeded.map((i) => (
                  <List.Item key={i.itemId}>
                    {i.itemName} x {i.quantity}
                  </List.Item>
                ))}
              </List>
            )}
          </Row>
          {b.implantsNote && <Row label="Implants note">{b.implantsNote}</Row>}
          {b.notes && <Row label="Notes">{b.notes}</Row>}
          <Row label="Booked by">
            {b.bookedBy.fullName} on {formatInstant(b.bookedAt)}
          </Row>
          {b.status === "CANCELLED" && (
            <Alert color="gray" role="status">
              Cancelled{b.cancelledBy ? ` by ${b.cancelledBy.fullName}` : ""}
              {b.cancelledAt ? ` on ${formatInstant(b.cancelledAt)}` : ""}: {b.cancelReason}
            </Alert>
          )}
        </Stack>
      </Card>
      <Card withBorder aria-label="Confirmation">
        <Stack gap="xs">
          <Title order={3} size="h4">
            Pre-anaesthetic check and consent
          </Title>
          <Group gap="xs" aria-label="Ticks">
            <Badge color={pacTick ? "green" : "gray"} variant="light" tt="none">
              {pacTick ? "Pre-anaesthetic check: fit" : "Pre-anaesthetic check: waiting"}
            </Badge>
            <Badge color={b.consent ? "green" : "gray"} variant="light" tt="none">
              {b.consent ? "Procedure consent: recorded" : "Procedure consent: waiting"}
            </Badge>
          </Group>
          {!done && b.confirmationMissing.length > 0 && (
            <Stack gap={2} aria-label="Waiting for">
              <Text size="sm" fw={500}>
                The booking is confirmed when:
              </Text>
              <List size="sm">
                {b.confirmationMissing.map((m) => (
                  <List.Item key={m.code}>{m.text}</List.Item>
                ))}
              </List>
            </Stack>
          )}
          <PacSummary pac={b.pac} valid={b.pacValid} />
          <ConsentSummary consent={b.consent} />
        </Stack>
      </Card>
    </Stack>
  );
}
