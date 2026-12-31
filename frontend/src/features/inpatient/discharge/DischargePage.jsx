// The Discharge page for a reader without the chart (slice 24's F6; slice 25): the pharmacist holds the discharge read and the pharmacy clearance
// but no chart permission. It shows who the patient is, where, the clearances (Record pharmacy clearance and Undo as the server's `youCan` flags allow)
// and the readiness of the final bill and the gate pass. It shows no summary text and no chart, and no money. The address carries only the admission's id.
import { Alert, Button, Card, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { FeedbackActions } from "../../quality/index.js";
import { ClearancesPanel } from "./ClearancesPanel.jsx";
import { ReadinessPanel } from "./ReadinessPanel.jsx";
import { useDischarge } from "./discharge.queries.js";
import { dischargeRefusalText } from "./words.js";

const PARENTS = [{ label: "Discharges", to: "/inpatient/discharges" }];

export function DischargePage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const query = useDischarge(admissionId, { enabled: valid });
  const d = query.data;
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="Discharge" parents={PARENTS} />
        <Alert color="gray" role="status" maw={520}>
          There is no discharge page at this address, or the patient is not one you may see. Open it from the Discharges board.
        </Alert>
      </Stack>
    );
  }
  if (!d) {
    return (
      <Stack maw={900}>
        <PageHeader title="Discharge" parents={PARENTS} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{dischargeRefusalText(query.error)}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  return (
    <Stack maw={900}>
      <PageHeader title="Discharge" parents={PARENTS} />
      <Card withBorder aria-label="Patient">
        <Stack gap={2}>
          <Text fw={700}>{d.patient.fullName}</Text>
          <Text size="sm" c="dimmed" ff="monospace">
            {formatUhid(d.patient.uhid)}, {d.ipNo}
          </Text>
          <Text size="sm">
            {d.ward?.name ?? "-"}
            {d.bed ? `, ${d.bed.code}` : ""}. {d.department.name}, consultant {d.consultant.fullName}.
          </Text>
        </Stack>
      </Card>
      {d.status !== "IN_WARD" && (
        <Alert color="gray" role="status">
          The stay has ended, so nothing here changes.
        </Alert>
      )}
      <ClearancesPanel discharge={d} />
      <ReadinessPanel discharge={d} />
      {d.status === "ENDED" && <FeedbackActions source={{ kind: "DISCHARGE", admissionId }} />}
    </Stack>
  );
}
