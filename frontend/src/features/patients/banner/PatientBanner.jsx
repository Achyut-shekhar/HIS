// The patient banner: who this is, on every screen about one patient. Other
// modules show it through features/patients/index.js.
//
// `patient` is a PatientDetail, or the short patient a visit carries
// ({ id, uhid, fullName, sex, ageText }): with ageText the age is shown as
// the API wrote it.
//
// Allergies show only to users who may read them (patients.allergy.read,
// hospital-wide: doctors and OPD nurses). For everyone else the banner says
// nothing about allergies and asks the server nothing. For those who may:
// the list with each severity (severe first), "No known allergies", or
// "Allergies not recorded"; never "none" by default, and a failed read says
// so. With `visitId`, the read also carries that visit's allergy review, so
// the consultation's Allergies panel shares this one read.
//
// A deceased patient (slice 25, patient.deceased = { at, date, source }) carries a dark "Deceased <date>" badge; the server refuses new work for them.
// An unknown emergency patient (slice 14, patient.isUnknown) carries an "Unknown patient" badge. The emergency case page
// passes its own badges (the medico-legal one) as children: the banner itself shows nothing about MLC.
import { Alert, Anchor, Badge, Button, CopyButton, Group, Paper, Text } from "@mantine/core";
import { Link } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { useAuth } from "../../platform/auth/index.js";
import { activeAllergies, allergyLabel, allergySummary, SUMMARY_WORDS } from "../allergies/allergy-words.js";
import { usePatientAllergies } from "../allergies/allergies.queries.js";
import { formatAgeSex, formatDate, relationLine, SEX_SHORT } from "../format.js";
import { PATIENT_PERMISSIONS } from "../permissions.js";

/** A severe allergy is filled red; any other is light red. */
const ALLERGY_LOOK = Object.freeze({ SEVERE: { color: "red", variant: "filled" }, OTHER: { color: "red", variant: "light" } });

function Allergies({ patientId, visitId }) {
  const query = usePatientAllergies(patientId, { visitId });
  if (query.isPending) {
    return (
      <Text size="sm" c="dimmed">
        Allergies: reading…
      </Text>
    );
  }
  if (query.error) {
    return (
      <Group gap={4} wrap="nowrap">
        <Badge color="red" variant="light">
          Allergies could not be read
        </Badge>
        <Button size="compact-xs" variant="subtle" onClick={() => query.refetch()}>
          Try again
        </Button>
      </Group>
    );
  }
  const summary = allergySummary(query.data);
  if (summary !== "HAS_ALLERGIES") {
    return summary === "NONE_KNOWN" ? (
      <Badge color="gray" variant="light">
        {SUMMARY_WORDS.NONE_KNOWN}
      </Badge>
    ) : (
      <Badge color="yellow" variant="light">
        {SUMMARY_WORDS.UNKNOWN}
      </Badge>
    );
  }
  return (
    <Group gap={4} wrap="wrap" aria-label="Allergies">
      <Text size="sm" fw={700}>
        Allergies:
      </Text>
      {activeAllergies(query.data).map((a) => {
        const look = a.severity === "SEVERE" ? ALLERGY_LOOK.SEVERE : ALLERGY_LOOK.OTHER;
        return (
          <Badge key={a.id} color={look.color} variant={look.variant} tt="none">
            {allergyLabel(a)}
          </Badge>
        );
      })}
    </Group>
  );
}

function ageSex(patient, today) {
  if (typeof patient.ageText === "string" && patient.ageText) return [patient.ageText, SEX_SHORT[patient.sex]].filter(Boolean).join(" · ");
  return formatAgeSex(patient, today);
}

export function PatientBanner({ patient, today = hospitalDate(), visitId = null, children = null }) {
  const { can } = useAuth();
  const mayReadAllergies = can(PATIENT_PERMISSIONS.allergyRead, { hospitalWide: true });
  const relation = relationLine(patient.sex, patient.relative);
  return (
    <Paper withBorder p="sm" shadow="xs" style={{ position: "sticky", top: "var(--app-shell-header-offset, 0px)", zIndex: 5 }} aria-label="Patient">
      {patient.status === "MERGED" && patient.mergedInto && (
        <Alert color="red" variant="filled" mb="xs" role="alert">
          This record was merged into UHID{" "}
          <Anchor component={Link} to={`/patients/${patient.mergedInto.id}`} c="white" fw={700} ff="monospace" underline="always">
            {formatUhid(patient.mergedInto.uhid)}
          </Anchor>
          {patient.mergedInto.mergedAt ? ` on ${formatDate(hospitalDate(new Date(patient.mergedInto.mergedAt)))}` : ""}. It takes no new work: open the surviving record.
        </Alert>
      )}
      {patient.mergePending === true && (
        <Alert color="blue" mb="xs" role="status">
          A merge is waiting for approval.
        </Alert>
      )}
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Group gap="md" wrap="wrap">
          <Text fw={700} size="lg">
            {patient.fullName}
          </Text>
          <Group gap={4} wrap="nowrap">
            <Text ff="monospace" size="lg">
              {formatUhid(patient.uhid)}
            </Text>
            <CopyButton value={patient.uhid}>
              {({ copied, copy }) => (
                <Button size="compact-xs" variant="subtle" onClick={copy} aria-label="Copy the UHID">
                  {copied ? "Copied" : "Copy"}
                </Button>
              )}
            </CopyButton>
          </Group>
          <Text>{ageSex(patient, today)}</Text>
          {relation && <Text c="dimmed">{relation}</Text>}
        </Group>
        <Group gap="xs">
          {mayReadAllergies && <Allergies patientId={patient.id} visitId={visitId} />}
          {patient.deceased && (
            <Badge color="dark" variant="filled">
              Deceased {formatDate(patient.deceased.date)}
            </Badge>
          )}
          {patient.isUnknown === true && (
            <Badge color="orange" variant="light">
              Unknown patient
            </Badge>
          )}
          {children}
        </Group>
      </Group>
    </Paper>
  );
}
