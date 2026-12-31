// One medico-legal record (/ed/mlc/:mlcId): every version, latest first, and the case's state. Opening it is logged by
// the server (who, which record, when); a user outside the scope gets "not found". The case's current doctor may add a
// version while the case is open.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useMlc } from "../emergency.queries.js";
import { MlcRecord } from "../case/MlcCard.jsx";
import { caseStateWords } from "../words.js";

const REGISTER = Object.freeze({ label: "MLC register", to: "/ed/mlc" });

export function MlcPage() {
  const { mlcId } = useParams();
  const valid = isUuid(mlcId);
  // MlcRecord reads the same query; reading it here too shares the one logged read (one cache entry).
  const query = useMlc(mlcId, { enabled: valid });
  const mlc = query.data?.mlc;
  if (!valid) {
    return (
      <Stack>
        <PageHeader title="Medico-legal record" parents={[REGISTER]} />
        <Alert color="gray" role="status">
          There is no record at this address. Open one from the MLC register.
        </Alert>
      </Stack>
    );
  }
  if (query.isLoading) {
    return (
      <Stack>
        <PageHeader title="Medico-legal record" parents={[REGISTER]} />
        <Center mt="xl">
          <Loader />
        </Center>
      </Stack>
    );
  }
  if (query.isError || !mlc) {
    const notFound = query.error?.status === 404;
    return (
      <Stack>
        <PageHeader title="Medico-legal record" parents={[REGISTER]} />
        <Alert color={notFound ? "gray" : "red"} role={notFound ? "status" : "alert"}>
          {notFound ? "Record not found. It may not be yours to open." : (describeError(query.error)?.message ?? "Could not load this record.")}
        </Alert>
        {!notFound && (
          <Group>
            <Button variant="light" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        )}
      </Stack>
    );
  }
  return (
    <Stack maw={1000}>
      <PageHeader title={mlc.mlcNo} parents={[REGISTER]} current={mlc.mlcNo}>
        <Text size="sm" c="dimmed">
          Registered {formatInstant(mlc.registeredAt)} · {mlc.unitName}
        </Text>
      </PageHeader>
      <Card withBorder aria-label="Patient and case">
        <Group justify="space-between" wrap="wrap">
          <div>
            <Text fw={700}>{mlc.patient.fullName}</Text>
            <Text size="sm" c="dimmed" ff="monospace">
              {formatUhid(mlc.patient.uhid)}
            </Text>
          </div>
          <Group gap="xs">
            <Badge color={mlc.caseOpen ? "blue" : "green"} variant="light">
              {mlc.caseOpen ? "Case open" : "Case closed"}: {caseStateWords(mlc.caseState)}
            </Badge>
            <Anchor component={Link} to={`/ed/cases/${mlc.encounterId}`} size="sm">
              Open the case
            </Anchor>
          </Group>
        </Group>
      </Card>
      <MlcRecord mlcId={mlcId} canWriteHere />
    </Stack>
  );
}
