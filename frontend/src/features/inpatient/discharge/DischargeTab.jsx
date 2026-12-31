// The chart's Discharge tab (slice 24, Discharge 1 to 4): advice, the summary, the nursing and pharmacy clearances, and the readiness of the
// final bill and the gate pass as read-only ticks. What each person may do comes from the answer's `youCan`; the server checks again.
// Opening it is logged by the server as an access. No money and no price is on it: the bill is made on the billing side.
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { useDischarge } from "./discharge.queries.js";
import { AdvicePanel } from "./AdvicePanel.jsx";
import { ClearancesPanel } from "./ClearancesPanel.jsx";
import { ReadinessPanel } from "./ReadinessPanel.jsx";
import { SummaryPanel } from "./SummaryPanel.jsx";
import { StayEndsSection } from "../stay-ends/index.js";
import { dischargeRefusalText } from "./words.js";

export function DischargeTab({ chart }) {
  const query = useDischarge(chart.admissionId);
  const discharge = query.data;
  if (!discharge) {
    return query.error ? (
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
      <Center mt="md">
        <Loader />
      </Center>
    );
  }
  return (
    <Stack gap="md" maw={1000}>
      {discharge.status !== "IN_WARD" && (
        <Alert color="gray" role="status">
          The stay has ended; the steps below can still be recorded. It can still be read and printed.
        </Alert>
      )}
      <AdvicePanel discharge={discharge} />
      <SummaryPanel discharge={discharge} />
      <ClearancesPanel discharge={discharge} />
      <ReadinessPanel discharge={discharge} />
      <StayEndsSection chart={chart} />
    </Stack>
  );
}
