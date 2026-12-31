// The dietician's Diet orders (Inpatient care 7; GET /inpatient/diet-orders): every inpatient in a bed across wards with the
// diet in words and the flags No diet order, Diet to confirm and Changed today; a ward filter and a flag filter; Open a
// patient's diet page. It reads again every 60 seconds. This screen never shows money.
import { useMemo, useState } from "react";
import { Alert, Anchor, Badge, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { DIET_FLAGS } from "@his/shared/contracts/handover-diet";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { SEX_SHORT } from "../words.js";
import { dietFlagWords, dietRefusalText, orderedByWords } from "./diet-words.js";
import { useDietList } from "./diet.queries.js";

const FLAG_COLOR = Object.freeze({ NO_DIET_ORDER: "red", DIET_TO_CONFIRM: "orange", CHANGED_TODAY: "blue" });

export function DietOrdersPage() {
  const query = useDietList();
  const [unitId, setUnitId] = useState("");
  const [flag, setFlag] = useState("");
  const rows = query.data?.rows ?? [];
  const units = useMemo(() => {
    const seen = new Map();
    for (const r of rows) seen.set(r.unitId, r.unitName);
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [rows]);
  const shown = rows.filter((r) => (!unitId || r.unitId === unitId) && (!flag || r.flags.includes(flag)));
  return (
    <Stack maw={1200}>
      <PageHeader title="Diet orders" />
      <Group align="flex-end">
        <NativeSelect label="Ward" data={[{ value: "", label: "All wards" }, ...units]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
        <NativeSelect label="Flag" data={[{ value: "", label: "All patients" }, ...DIET_FLAGS.map((f) => ({ value: f, label: dietFlagWords(f) }))]} value={flag} onChange={(e) => setFlag(e.currentTarget.value)} />
      </Group>
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          {dietRefusalText(query.error)}
        </Alert>
      )}
      {query.data && (
        <Card withBorder>
          {shown.length === 0 ? (
            <Text size="sm" c="dimmed" role="status">
              {rows.length === 0 ? "No patient is in a bed." : "No patient matches."}
            </Text>
          ) : (
            <Table striped aria-label="Diet orders">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Ward</Table.Th>
                  <Table.Th>Bed</Table.Th>
                  <Table.Th>Patient</Table.Th>
                  <Table.Th>Diet</Table.Th>
                  <Table.Th>Flags</Table.Th>
                  <Table.Th>Ordered</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((r) => (
                  <Table.Tr key={r.admissionId}>
                    <Table.Td>{r.unitName}</Table.Td>
                    <Table.Td>{r.bed?.code ?? ""}</Table.Td>
                    <Table.Td>
                      <Text size="sm">{r.patient.fullName}</Text>
                      <Text size="xs" c="dimmed">
                        {[r.patient.ageText, SEX_SHORT[r.patient.sex]].filter(Boolean).join(" · ")} · UHID {formatUhid(r.patient.uhid)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.diet.nilByMouth && (
                        <Badge color="red" variant="filled" size="sm" mr={4}>
                          Nil by mouth
                        </Badge>
                      )}
                      {r.diet.words}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        {r.flags.map((f) => (
                          <Badge key={f} color={FLAG_COLOR[f] ?? "gray"} variant="light" size="sm" tt="none">
                            {dietFlagWords(f)}
                          </Badge>
                        ))}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      {r.orderedAt ? (
                        <Text size="xs">
                          {formatInstant(r.orderedAt)}, {orderedByWords(r.orderedByRole)}
                        </Text>
                      ) : (
                        ""
                      )}
                    </Table.Td>
                    <Table.Td ta="right">
                      <Anchor component={Link} to={`/inpatient/diet/${r.admissionId}`} size="sm" aria-label={`Open the diet of ${r.patient.fullName}`}>
                        Open
                      </Anchor>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <Text size="xs" c="dimmed" mt="sm">
            Read {formatInstant(query.data.asOf)}. It updates every 60 seconds.
          </Text>
        </Card>
      )}
    </Stack>
  );
}
