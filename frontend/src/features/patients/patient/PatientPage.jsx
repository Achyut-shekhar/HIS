// One patient's page (GET /patients/:id, logged as an access by the server).
// Just after registering, the UHID is shown large to read back to the patient.
// E (outside a text field), or the header's Correct details, opens Edit for
// users who may correct details. Other modules' sections (sections.jsx: OPD's
// New OPD visit and Visits) show for the users who may see them: their
// actions beside Correct details (for an active record only), their cards
// under the details.
import { Suspense } from "react";
import { Alert, Button, Card, Loader, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { useHotkeys } from "@mantine/hooks";
import { IconPencil } from "@tabler/icons-react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { patientIdParams } from "@his/shared/contracts/patients";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { PatientBanner } from "../banner/PatientBanner.jsx";
import { MergedRecordsCard } from "../merge/MergedRecordsCard.jsx";
import { MergeRecordsCard } from "../merge/MergeRecordsCard.jsx";
import { PATIENT_PERMISSIONS } from "../permissions.js";
import { FIND_A_PATIENT } from "../crumbs.js";
import { formatDate, formatMobile, SEPARATOR } from "../format.js";
import { usePatient } from "../patients.queries.js";
import { usePatientSections } from "../sections.jsx";
import { PatientLoadState } from "./PatientLoadState.jsx";

export { PatientLoadState };

const IDENTIFIER_LABEL = Object.freeze({ LEGACY_MRN: "Old hospital number" });

function Details({ patient }) {
  const address = [patient.addressLine, patient.cityOrVillage, patient.pinCode].filter(Boolean).join(", ");
  const registeredOn = formatDate(hospitalDate(new Date(patient.registeredAt)));
  return (
    <Card withBorder>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <div>
          <Text size="xs" c="dimmed">
            Mobile
          </Text>
          <Text>{patient.mobile ? formatMobile(patient.mobile) : "No mobile"}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Relative's phone
          </Text>
          <Text>{patient.relativePhone ? formatMobile(patient.relativePhone) : "Not recorded"}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Email
          </Text>
          <Text>{patient.email || "Not recorded"}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Address
          </Text>
          <Text>{address || "Not recorded"}</Text>
        </div>
        {patient.identifiers.map((idf) => (
          <div key={idf.id}>
            <Text size="xs" c="dimmed">
              {IDENTIFIER_LABEL[idf.kind] ?? idf.kind}
            </Text>
            <Text ff="monospace">{idf.value}</Text>
          </div>
        ))}
      </SimpleGrid>
      <Text size="sm" c="dimmed" mt="sm">
        Registered on {registeredOn} by {patient.registeredBy?.displayName ?? "an unknown user"}
      </Text>
    </Card>
  );
}

export function PatientPage() {
  const { patientId } = useParams();
  const valid = patientIdParams.safeParse({ id: patientId }).success;
  const query = usePatient(patientId, { enabled: valid });
  const location = useLocation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canEdit = can("patients.patient.update", { hospitalWide: true });
  const patient = query.data;
  const sections = usePatientSections(can);
  const active = patient?.status === "ACTIVE";
  const editable = canEdit && active;
  const mayMerge = active && can(PATIENT_PERMISSIONS.mergePropose, { hospitalWide: true });
  const actions = active ? sections.filter((s) => s.Action) : [];
  useHotkeys([["e", () => editable && navigate(`/patients/${patientId}/edit`)]]);

  const header = (
    <PageHeader
      title="Patient record"
      parents={[FIND_A_PATIENT]}
      action={
        (editable || actions.length > 0) && (
          <>
            {actions.map(({ id, Action }) => (
              <Suspense key={id} fallback={null}>
                <Action patient={patient} />
              </Suspense>
            ))}
            {editable && (
              <Button component={Link} to={`/patients/${patient.id}/edit`} variant="default" leftSection={<IconPencil size={16} aria-hidden="true" />}>
                Correct details (E)
              </Button>
            )}
          </>
        )
      }
    />
  );
  if (!valid || !patient) {
    return (
      <Stack maw={900}>
        {header}
        <PatientLoadState query={query} valid={valid} />
      </Stack>
    );
  }
  const justRegistered = location.state?.justRegistered === true;
  return (
    <Stack maw={900}>
      {header}
      <PatientBanner patient={patient} />
      {justRegistered && (
        <Alert color="green" title="Registered" role="status">
          <Text size="xl" fw={700} ff="monospace" fz={32}>
            {formatUhid(patient.uhid)}
          </Text>
          <Text>Read the UHID back to the patient.</Text>
          <Text size="sm" c="dimmed">
            {["Alt+N: next registration", "Alt+S: search"].join(SEPARATOR)}
          </Text>
        </Alert>
      )}
      <Title order={3} size="h4">
        Registration details
      </Title>
      <Details patient={patient} />
      <MergedRecordsCard patient={patient} />
      {sections
        .filter((s) => s.Card)
        .map(({ id, Card: SectionCard }) => (
          <Suspense key={id} fallback={<Loader size="sm" />}>
            <SectionCard patient={patient} />
          </Suspense>
        ))}
      {mayMerge && <MergeRecordsCard patient={patient} />}
    </Stack>
  );
}
