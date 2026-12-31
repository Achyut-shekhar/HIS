// The upkeep cards of the asset page: preventive maintenance and calibration (due dates, history, Record PM, Record calibration) and breakdowns (Log breakdown,
// Expected back, Back in service, history). The assets builder places <AssetUpkeepCards asset={asset} /> on the asset page; asset is a validated assetDetail
// from @his/shared/contracts/facilities. Buttons read asset.youCan and the breakdown's own youCan: nothing is guessed from permissions. Plain text only.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { breakdownStatusWords, calibrationResultWords, pmResultWords } from "../words.js";
import { BackInServiceDialog, ExpectedBackDialog, LogBreakdownDialog, RecordCalibrationDialog, RecordPmDialog } from "../upkeep/dialogs.jsx";
import { FlagBadges, minutesText } from "../upkeep/parts.jsx";

const dueText = (everyMonths, dueOn) => (everyMonths ? (dueOn ? `Due ${formatDay(dueOn)}` : "Due date not known") : "Not scheduled");

function PmCard({ asset, onRecord }) {
  return (
    <Card withBorder aria-label="Preventive maintenance">
      <Stack gap="xs">
        <Group justify="space-between">
          <Title order={3} size="h5">
            Preventive maintenance
          </Title>
          {asset.youCan.recordPm && <Button size="xs" onClick={onRecord}>Record PM</Button>}
        </Group>
        <Text size="sm">
          Every {asset.pmEveryMonths ? `${asset.pmEveryMonths} ${asset.pmEveryMonths === 1 ? "month" : "months"}` : "-"}. Last done: {asset.lastPmOn ? formatDay(asset.lastPmOn) : "never"}. {dueText(asset.pmEveryMonths, asset.pmDueOn)}.
        </Text>
        <FlagBadges flags={asset.flags.filter((f) => f.startsWith("PM_"))} />
        {asset.pmHistory.length === 0 ? (
          <Text size="sm" c="dimmed">
            No preventive maintenance recorded yet.
          </Text>
        ) : (
          <Table withTableBorder aria-label="PM history">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Done on</Table.Th>
                <Table.Th>Done by</Table.Th>
                <Table.Th>Result</Table.Th>
                <Table.Th>Notes</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {asset.pmHistory.map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td>{formatDay(p.doneOn)}</Table.Td>
                  <Table.Td>{p.doneBy}</Table.Td>
                  <Table.Td>{pmResultWords(p.result)}</Table.Td>
                  <Table.Td>{p.notes}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

function CalibrationCard({ asset, onRecord }) {
  const scheduled = Boolean(asset.calibrationEveryMonths) || asset.calibrations.length > 0;
  if (!scheduled && !asset.youCan.recordCalibration) return null;
  return (
    <Card withBorder aria-label="Calibration">
      <Stack gap="xs">
        <Group justify="space-between">
          <Title order={3} size="h5">
            Calibration
          </Title>
          {asset.youCan.recordCalibration && <Button size="xs" onClick={onRecord}>Record calibration</Button>}
        </Group>
        <Text size="sm">
          Every {asset.calibrationEveryMonths ? `${asset.calibrationEveryMonths} ${asset.calibrationEveryMonths === 1 ? "month" : "months"}` : "-"}. Valid until: {asset.calibrationValidUntil ? formatDay(asset.calibrationValidUntil) : "-"}. {dueText(asset.calibrationEveryMonths, asset.calibrationDueOn)}.
        </Text>
        <FlagBadges flags={asset.flags.filter((f) => f.startsWith("CALIBRATION_"))} />
        {asset.calibrations.length === 0 ? (
          <Text size="sm" c="dimmed">
            No calibration recorded yet.
          </Text>
        ) : (
          <Table withTableBorder aria-label="Calibration history">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Done on</Table.Th>
                <Table.Th>Agency</Table.Th>
                <Table.Th>Certificate</Table.Th>
                <Table.Th>Result</Table.Th>
                <Table.Th>Valid until</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {asset.calibrations.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td>{formatDay(c.doneOn)}</Table.Td>
                  <Table.Td>{c.agency}</Table.Td>
                  <Table.Td>{c.certificateNo}</Table.Td>
                  <Table.Td>{calibrationResultWords(c.result)}</Table.Td>
                  <Table.Td>{c.validUntil ? formatDay(c.validUntil) : "-"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

function BreakdownsCard({ asset, onLog, onBack, onExpected }) {
  const open = asset.openBreakdown;
  return (
    <Card withBorder aria-label="Breakdowns">
      <Stack gap="xs">
        <Group justify="space-between">
          <Title order={3} size="h5">
            Breakdowns
          </Title>
          {asset.youCan.logBreakdown && !open && (
            <Button size="xs" color="red" variant="light" onClick={onLog}>
              Log breakdown
            </Button>
          )}
        </Group>
        {open && (
          <Alert color="red" role="status" aria-label="Open breakdown" title="Out of service">
            <Stack gap={6}>
              <Text size="sm">
                Since {formatInstant(open.startedAt)}: {open.description}
              </Text>
              <Text size="sm">Expected back: {open.expectedBackAt ? formatInstant(open.expectedBackAt) : "not known"}. Down so far: {minutesText(open.downtimeMinutes)}.</Text>
              <Group gap="xs">
                {open.youCan.backInService && (
                  <Button size="xs" onClick={onBack}>
                    Back in service
                  </Button>
                )}
                {open.youCan.edit && (
                  <Button size="xs" variant="default" onClick={onExpected}>
                    Expected back
                  </Button>
                )}
                <Anchor component={Link} to={`/facilities/breakdowns/${open.id}`} size="sm">
                  Open the breakdown
                </Anchor>
              </Group>
            </Stack>
          </Alert>
        )}
        {asset.breakdowns.length === 0 ? (
          <Text size="sm" c="dimmed">
            No breakdown recorded.
          </Text>
        ) : (
          <Table withTableBorder aria-label="Breakdown history">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Started</Table.Th>
                <Table.Th>Repaired</Table.Th>
                <Table.Th>Down</Table.Th>
                <Table.Th>What was wrong</Table.Th>
                <Table.Th>State</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {asset.breakdowns.map((b) => (
                <Table.Tr key={b.id}>
                  <Table.Td>
                    <Anchor component={Link} to={`/facilities/breakdowns/${b.id}`} size="sm">
                      {formatInstant(b.startedAt)}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{b.repairedAt ? formatInstant(b.repairedAt) : "-"}</Table.Td>
                  <Table.Td>{minutesText(b.downtimeMinutes)}</Table.Td>
                  <Table.Td>{b.description}</Table.Td>
                  <Table.Td>
                    <Badge color={b.status === "OPEN" ? "red" : "green"} variant="light">
                      {breakdownStatusWords(b.status)}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

export function AssetUpkeepCards({ asset }) {
  const [dialog, setDialog] = useState(null); // "pm" | "calibration" | "log" | "back" | "expected"
  const [notice, setNotice] = useState(null); // what the last record needs next
  if (!asset) return null;
  const close = () => setDialog(null);
  const open = asset.openBreakdown;
  return (
    <Stack gap="md" aria-label="Upkeep">
      {notice === "NEEDS_REPAIR" && !open && (
        <Alert color="orange" role="status">
          The maintenance found the asset needs repair.{" "}
          {asset.youCan.logBreakdown && (
            <Button size="xs" color="red" variant="light" ml="xs" onClick={() => setDialog("log")}>
              Log breakdown
            </Button>
          )}
        </Alert>
      )}
      {notice === "FAIL" && (
        <Alert color="red" role="status">
          The calibration failed. The asset is out of service and a breakdown is open.
        </Alert>
      )}
      <PmCard asset={asset} onRecord={() => setDialog("pm")} />
      <CalibrationCard asset={asset} onRecord={() => setDialog("calibration")} />
      <BreakdownsCard asset={asset} onLog={() => setDialog("log")} onBack={() => setDialog("back")} onExpected={() => setDialog("expected")} />
      {dialog === "pm" && (
        <RecordPmDialog
          opened
          asset={asset}
          onClose={close}
          onDone={(answer) => {
            setNotice(answer.pm.result === "NEEDS_REPAIR" ? "NEEDS_REPAIR" : null);
            close();
          }}
        />
      )}
      {dialog === "calibration" && (
        <RecordCalibrationDialog
          opened
          asset={asset}
          onClose={close}
          onDone={(answer) => {
            setNotice(answer.calibration.result === "FAIL" ? "FAIL" : null);
            close();
          }}
        />
      )}
      {dialog === "log" && (
        <LogBreakdownDialog
          opened
          asset={asset}
          onClose={close}
          onDone={() => {
            setNotice(null);
            close();
          }}
        />
      )}
      {dialog === "back" && open && <BackInServiceDialog opened breakdown={open} onClose={close} onDone={close} />}
      {dialog === "expected" && open && <ExpectedBackDialog opened breakdown={open} onClose={close} onDone={close} />}
    </Stack>
  );
}
