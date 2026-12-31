// One licence (/facilities/licences/:licenceId): details, periods of validity (terms), renewals and alerts. The buttons follow the server's youCan flags: Edit,
// Start renewal, Record renewed, Abandon renewal, Change owner and Surrender. Opens for facilities.licence.read, or for the owner with facilities.compliance.work.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { alertWords, licenceKindWords } from "../words.js";
import { AbandonRenewalDialog, ChangeOwnerDialog, EditLicenceDialog, RecordTermDialog, StartRenewalDialog, SurrenderDialog } from "./dialogs.jsx";
import { useLicence } from "./compliance.queries.js";
import { FlagBadges, QueryState, daysLeftText, personText } from "./parts.jsx";

const RENEWAL_STATUS = { OPEN: "Open", RENEWED: "Renewed", ABANDONED: "Abandoned" };

export function LicencePage() {
  const { licenceId } = useParams();
  const query = useLicence(licenceId);
  const [dialog, setDialog] = useState(null);
  const licence = query.data?.licence;
  if (!licence) return <QueryState query={query} what="the licence" />;
  const open = licence.renewals.find((r) => r.status === "OPEN") ?? null;
  const can = licence.youCan;
  const close = () => setDialog(null);
  return (
    <Stack maw={1000}>
      <Anchor component={Link} to="/facilities/licences" size="sm">
        Back to licences
      </Anchor>
      <PageHeader title={licence.name}>
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {licenceKindWords(licence.kind)}, issued by {licence.authority}
          </Text>
          <FlagBadges flags={licence.flags} />
        </Group>
      </PageHeader>
      {licence.state === "SURRENDERED" && (
        <Alert color="gray" role="status">
          Surrendered{licence.surrenderedAt ? ` on ${formatInstant(licence.surrenderedAt)}` : ""}
          {licence.surrenderedBy ? ` by ${licence.surrenderedBy.fullName}` : ""}. Reason: {licence.surrenderReason}
        </Alert>
      )}
      <Table withTableBorder aria-label="Licence details">
        <Table.Tbody>
          <Table.Tr>
            <Table.Th w={240}>Owner</Table.Th>
            <Table.Td>{personText(licence.owner)}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Unit</Table.Th>
            <Table.Td>{licence.unit?.name ?? "Whole hospital"}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Asset</Table.Th>
            <Table.Td>{licence.asset ? `${licence.asset.code} ${licence.asset.name}` : "None"}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Valid until</Table.Th>
            <Table.Td>
              {licence.currentTerm ? (licence.currentTerm.validUntil ? `${formatDay(licence.currentTerm.validUntil)} (${daysLeftText(licence.daysToExpiry)})` : "No expiry") : licence.daysExpired !== null ? `Expired ${licence.daysExpired} ${licence.daysExpired === 1 ? "day" : "days"} ago` : "No period recorded"}
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Th>Start the renewal</Table.Th>
            <Table.Td>{licence.leadDays} days before it expires</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      <Group>
        {can.edit && <Button variant="default" onClick={() => setDialog("edit")}>Edit</Button>}
        {can.startRenewal && <Button variant="default" onClick={() => setDialog("start")}>Start renewal</Button>}
        {can.recordTerm && <Button onClick={() => setDialog("term")}>Record renewed</Button>}
        {can.abandonRenewal && open && <Button variant="default" onClick={() => setDialog("abandon")}>Abandon renewal</Button>}
        {can.changeOwner && <Button variant="default" onClick={() => setDialog("owner")}>Change owner</Button>}
        {can.surrender && <Button color="red" variant="light" onClick={() => setDialog("surrender")}>Surrender</Button>}
      </Group>

      <Title order={4}>Periods of validity</Title>
      {licence.terms.length === 0 ? (
        <Text size="sm" c="dimmed">No period of validity is recorded yet.</Text>
      ) : (
        <Table withTableBorder aria-label="Periods of validity">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Licence number</Table.Th>
              <Table.Th>Valid from</Table.Th>
              <Table.Th>Valid until</Table.Th>
              <Table.Th>Original filed at</Table.Th>
              <Table.Th>Recorded</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {licence.terms.map((t) => (
              <Table.Tr key={t.id}>
                <Table.Td>
                  {t.licenceNumber}
                  {t.current && <Text size="xs" c="dimmed">In force today</Text>}
                </Table.Td>
                <Table.Td>{formatDay(t.validFrom)}</Table.Td>
                <Table.Td>
                  {t.validUntil ? formatDay(t.validUntil) : "No expiry"}
                  {t.noExpiryReason && <Text size="xs" c="dimmed">{t.noExpiryReason}</Text>}
                </Table.Td>
                <Table.Td>{t.filedAt}</Table.Td>
                <Table.Td>
                  {formatInstant(t.recordedAt)}
                  <Text size="xs" c="dimmed">{t.recordedBy.fullName}</Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <Title order={4}>Renewals</Title>
      {licence.renewals.length === 0 ? (
        <Text size="sm" c="dimmed">No renewal was started.</Text>
      ) : (
        <Table withTableBorder aria-label="Renewals">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Status</Table.Th>
              <Table.Th>Applied on</Table.Th>
              <Table.Th>Application reference</Table.Th>
              <Table.Th>Started</Table.Th>
              <Table.Th>Note</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {licence.renewals.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{RENEWAL_STATUS[r.status] ?? "Unknown"}</Table.Td>
                <Table.Td>{formatDay(r.appliedOn)}</Table.Td>
                <Table.Td>{r.applicationRef}</Table.Td>
                <Table.Td>
                  {formatInstant(r.startedAt)}
                  <Text size="xs" c="dimmed">{r.startedBy.fullName}</Text>
                </Table.Td>
                <Table.Td>{r.abandonReason ? `Abandoned: ${r.abandonReason}` : (r.note ?? "")}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <Title order={4}>Alerts</Title>
      {licence.alerts.length === 0 ? (
        <Text size="sm" c="dimmed">No alert was raised.</Text>
      ) : (
        <Table withTableBorder aria-label="Alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Valid until</Table.Th>
              <Table.Th>Raised on</Table.Th>
              <Table.Th>Now</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {licence.alerts.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>{alertWords(a.subjectKind, a.threshold)}</Table.Td>
                <Table.Td>{formatDay(a.dueOn)}</Table.Td>
                <Table.Td>{formatDay(a.raisedOn)}</Table.Td>
                <Table.Td>{a.open ? "Open" : "Closed"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      {dialog === "edit" && <EditLicenceDialog opened licence={licence} onClose={close} onDone={close} />}
      {dialog === "start" && <StartRenewalDialog opened licence={licence} onClose={close} onDone={close} />}
      {dialog === "term" && <RecordTermDialog opened licence={licence} onClose={close} onDone={close} />}
      {dialog === "abandon" && open && <AbandonRenewalDialog opened licence={licence} renewal={open} onClose={close} onDone={close} />}
      {dialog === "owner" && <ChangeOwnerDialog opened kind="licence" subject={licence} currentOwnerId={licence.owner?.id} onClose={close} onDone={close} />}
      {dialog === "surrender" && <SurrenderDialog opened licence={licence} onClose={close} onDone={close} />}
    </Stack>
  );
}
