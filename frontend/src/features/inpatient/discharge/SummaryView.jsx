// A discharge summary's sections, read only (a signed version, an older version, or the server-filled parts of a draft). `sections` is the
// Summary of shared/src/contracts/discharge.js. The server's header, OT cases, results and allergies are shown as they were filled.
import { Stack, Table, Text, Title } from "@mantine/core";
import { CONDITION_LABELS } from "@his/shared/contracts/discharge";
import { formatUhid } from "@his/shared/uhid";
import { formatDay, formatInstant } from "../../../shared/when.js";

const Block = ({ title, children }) => (
  <Stack gap={2}>
    <Title order={5} component="h4">
      {title}
    </Title>
    {children}
  </Stack>
);
const Lines = ({ items }) => (items.length ? items.map((t, i) => <Text key={`${i}-${t}`} size="sm">{t}</Text>) : <Text size="sm" c="dimmed">None</Text>);
const orDash = (v) => (v ? v : "-");

export function SummaryView({ sections: s, label = "Discharge summary" }) {
  const h = s.header;
  return (
    <Stack gap="sm" aria-label={label}>
      <Block title="Patient and stay">
        <Text size="sm">
          {h.patient.fullName}, UHID {formatUhid(h.patient.uhid)}, {h.patient.ageText}, {h.patient.sex}
        </Text>
        <Text size="sm">
          IP number {h.ipNo}; admitted {formatInstant(h.admittedAt)}; {h.department.name}; consultant {h.consultant.fullName}
          {h.ward ? `; ${h.ward.name}` : ""}
          {h.bed ? `, bed ${h.bed.code}` : ""}
        </Text>
        <Text size="sm">Discharge date {formatDay(h.dischargeDate)}</Text>
      </Block>
      <Block title="Diagnoses">
        <Text size="sm">Provisional: {orDash(s.diagnoses.provisional)}</Text>
        <Text size="sm">Final:</Text>
        <Lines items={s.diagnoses.finalDiagnoses} />
      </Block>
      <Block title="Procedures">
        {s.procedures.otCases.map((c) => (
          <Text key={c.caseId} size="sm">
            {c.procedure}, {formatDay(c.date)}, {c.surgeon.fullName}
          </Text>
        ))}
        <Lines items={s.procedures.bedside} />
      </Block>
      <Block title="Key results">
        {s.keyResults.included.length === 0 ? (
          <Text size="sm" c="dimmed">None included</Text>
        ) : (
          s.keyResults.included.map((r) => (
            <Text key={`${r.kind}-${r.reportId}`} size="sm">
              {r.test}, {formatDay(r.date)}
              {r.flags.length ? ` (${r.flags.join(", ")})` : ""}
            </Text>
          ))
        )}
      </Block>
      <Block title="Course in hospital">
        <Text size="sm">{orDash(s.course)}</Text>
      </Block>
      <Block title="Condition at discharge">
        <Text size="sm">
          {s.condition ? CONDITION_LABELS[s.condition] : "-"}
          {s.conditionText ? `: ${s.conditionText}` : ""}
        </Text>
      </Block>
      <Block title="Medicines on discharge">
        {s.medicines.length === 0 ? (
          <Text size="sm" c="dimmed">None</Text>
        ) : (
          <Table withTableBorder aria-label="Medicines on discharge">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Medicine</Table.Th>
                <Table.Th>Dose</Table.Th>
                <Table.Th>Route</Table.Th>
                <Table.Th>How often</Table.Th>
                <Table.Th>Days</Table.Th>
                <Table.Th>Instructions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {s.medicines.map((m, i) => (
                <Table.Tr key={`${i}-${m.medicine}`}>
                  <Table.Td>{m.medicine}</Table.Td>
                  <Table.Td>{m.dose}</Table.Td>
                  <Table.Td>{m.route}</Table.Td>
                  <Table.Td>{m.frequency}</Table.Td>
                  <Table.Td>{m.durationDays ?? "-"}</Table.Td>
                  <Table.Td>{orDash(m.instructions)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <Text size="xs" c="dimmed">This is advice printed on the summary, not a prescription.</Text>
      </Block>
      <Block title="Allergies">
        <Text size="sm">
          {!s.allergies.reviewed
            ? "Allergies not reviewed"
            : s.allergies.noKnownAllergies
              ? "No known allergies"
              : s.allergies.items.map((a) => `${a.substance}${a.reaction ? `: ${a.reaction}` : ""}`).join("; ") || "None recorded"}
        </Text>
      </Block>
      <Block title="Follow-up">
        <Text size="sm">
          {s.followUp.date ? formatDay(s.followUp.date) : "No date"}
          {s.followUp.department ? `, ${s.followUp.department.name}` : ""}
          {s.followUp.doctor ? `, ${s.followUp.doctor.fullName}` : ""}
        </Text>
        {s.followUp.instructions && <Text size="sm">{s.followUp.instructions}</Text>}
      </Block>
      <Block title="Advice">
        <Text size="sm">Diet: {orDash(s.advice.diet)}</Text>
        <Text size="sm">Activity: {orDash(s.advice.activity)}</Text>
        <Text size="sm">Warning signs to return for: {orDash(s.advice.warningSigns)}</Text>
      </Block>
    </Stack>
  );
}
