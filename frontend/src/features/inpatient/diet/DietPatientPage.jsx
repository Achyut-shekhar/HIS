// A patient's diet page for the dietician (Inpatient care 7; GET /inpatient/admissions/:id/diet): the banner (who, where,
// allergies), the current order, its history and Change diet. The address carries only the admission's id.
import { Alert, Card, Center, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { SEX_SHORT } from "../words.js";
import { DietPanel } from "./DietPanel.jsx";
import { dietRefusalText } from "./diet-words.js";
import { useDiet } from "./diet.queries.js";

const PARENTS = [{ label: "Diet orders", to: "/inpatient/diet" }];

export function DietPatientPage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const query = useDiet(admissionId, { enabled: valid });
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="Diet" parents={PARENTS} />
        <Alert color="gray" role="status" maw={520}>
          There is no diet page at this address, or the patient is not in a bed. Open it from Diet orders.
        </Alert>
      </Stack>
    );
  }
  const a = query.data?.admission;
  if (!a) {
    return (
      <Stack maw={900}>
        <PageHeader title="Diet" parents={PARENTS} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            {dietRefusalText(query.error)}
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  const items = a.allergies?.items;
  return (
    <Stack maw={900}>
      <PageHeader title={`Diet of ${a.patient.fullName}`} current="Diet" parents={PARENTS} />
      <Card withBorder aria-label="Patient">
        <Stack gap="xs">
          <Title order={2} size="h3">
            {a.patient.fullName}
          </Title>
          <Text size="sm" c="dimmed">
            {[a.patient.ageText, SEX_SHORT[a.patient.sex]].filter(Boolean).join(" · ")} · UHID {formatUhid(a.patient.uhid)} · IP number {a.ipNo}
          </Text>
          <Group gap="xl">
            <div>
              <Text size="xs" c="dimmed">
                Ward and bed
              </Text>
              <Text size="sm">{a.bed ? `${a.unitName}, bed ${a.bed.code}` : a.unitName}</Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Allergies
              </Text>
              <Text size="sm">
                {!a.allergies.reviewed ? "Not reviewed yet" : a.allergies.noKnownAllergies ? "No known allergies" : Array.isArray(items) && items.length > 0 ? items.map((i) => `${i.substance}${i.reaction ? `: ${i.reaction}` : ""}`).join(", ") : "Reviewed"}
              </Text>
            </div>
          </Group>
        </Stack>
      </Card>
      <DietPanel admissionId={admissionId} />
    </Stack>
  );
}
