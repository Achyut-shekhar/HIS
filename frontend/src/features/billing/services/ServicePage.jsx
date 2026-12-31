// One service (GET /billing/services/:id) and its prices in every price list
// (GET /billing/services/:id/tariffs): what is charged today, what is
// scheduled, the history (ended and cancelled prices), and the changes still
// waiting for approval, each linked to its request.
//
// A price applies from its first day up to, not including, its end date; the
// screen shows the last day it applies. Proposers see "Propose a change"
// (billing.tariff.propose), and "Edit service" and "Deactivate"
// (billing.catalogue.propose) while the service is active.
//
// - Each list says what happens when it has no price today (a panel falls
//   back to cash, or billing records a missing price), and its header says
//   whether it falls back. History shows whether or not a price is current.
// - The Doctor column shows only for a service with doctor-specific prices
//   allowed, or where some row names a doctor; a row without one is the
//   standard price for any doctor.
// - A waiting change whose date has passed stays listed, marked as the inbox
//   marks it: it can only be rejected or withdrawn.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/billing";
import { addDays } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { formatDay } from "../../../shared/when.js";
import { BlockedBadge } from "../../platform/approvals/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { useService, useServiceTariffs } from "../billing.queries.js";
import { CATALOGUE_AND_PRICES } from "../crumbs.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { actionLabel, categoryLabel, payerLabel, TARIFF_STATE_LABEL } from "../words.js";

const doctorText = (doctor) => (doctor ? `${doctor.fullName} (${doctor.employeeNo})` : "Standard (any doctor)");

/** Whether the Doctor column shows: the service allows doctor prices, or some row or waiting line names a doctor. */
function showsDoctor({ service, lists, pending }) {
  const rows = lists.flatMap((g) => [...g.current, ...g.future, ...g.past]);
  return service.doctorPricing === true || rows.some((r) => r.doctor) || pending.some((p) => p.doctor);
}

/** What happens on a list with no price today. */
function noPriceToday(priceList) {
  if (priceList.payerType === "CASH") return "No cash price today.";
  return priceList.fallbackToCash
    ? "No price today: patients on this panel pay the cash price."
    : "No price today: this panel does not fall back to cash, so billing will record a missing price.";
}

/** The last day a row applies (the day before its end date), in words. */
function lastDay(row) {
  if (row.validTo === null) return "No end date";
  if (row.validTo === row.validFrom) return "Cancelled before it started";
  return formatDay(addDays(row.validTo, -1));
}

/** A link to an approval request; `name` (aria-label) says which row it belongs to, as every row's text is the same. */
function RequestLink({ id, name, children }) {
  return id ? (
    <Anchor component={Link} to={`/approvals/${id}`} size="sm" aria-label={name}>
      {children}
    </Anchor>
  ) : (
    "-"
  );
}

function RowsTable({ rows, label, listCode, withDoctor, withState = false }) {
  if (rows.length === 0) return null;
  return (
    <Table aria-label={label} withTableBorder={false}>
      <Table.Thead>
        <Table.Tr>
          {withDoctor && <Table.Th>Doctor</Table.Th>}
          <Table.Th>Price</Table.Th>
          <Table.Th>From</Table.Th>
          <Table.Th>Last day</Table.Th>
          {withState && <Table.Th>State</Table.Th>}
          <Table.Th>Approved in</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((r) => (
          <Table.Tr key={r.id}>
            {withDoctor && <Table.Td>{doctorText(r.doctor)}</Table.Td>}
            <Table.Td>
              <Money paise={r.amountPaise} />
            </Table.Td>
            <Table.Td>{formatDay(r.validFrom)}</Table.Td>
            <Table.Td>{lastDay(r)}</Table.Td>
            {withState && <Table.Td>{TARIFF_STATE_LABEL[r.state] ?? r.state}</Table.Td>}
            <Table.Td>
              <RequestLink
                id={r.approvalRequestId}
                name={`View approval: ${listCode} ${formatRupees(r.amountPaise)} from ${formatDay(r.validFrom)}${r.doctor ? `, ${doctorText(r.doctor)}` : ""}`}
              >
                View approval
              </RequestLink>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** Whether a panel takes the cash price where it has none (CASH itself has no badge). */
function FallbackBadge({ priceList }) {
  if (priceList.payerType === "CASH") return null;
  return priceList.fallbackToCash ? (
    <Badge color="gray" variant="light" size="sm">
      Falls back to cash
    </Badge>
  ) : (
    <Badge color="orange" variant="light" size="sm">
      No cash fallback
    </Badge>
  );
}

function ListCard({ group, serviceId, mayPropose, withDoctor }) {
  const { priceList: p, current, future, past } = group;
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Group justify="space-between">
          <Group gap="xs">
            <Title order={4}>
              <Text span ff="monospace" inherit>
                {p.code}
              </Text>{" "}
              - {p.name}
            </Title>
            <Text size="sm" c="dimmed">
              {payerLabel(p.payerType)}
            </Text>
            <FallbackBadge priceList={p} />
            {!p.active && (
              <Badge color="gray" variant="light" size="sm">
                Deactivated
              </Badge>
            )}
          </Group>
          {mayPropose && p.active && (
            <Anchor component={Link} size="sm" to={`/billing/changes/new?serviceId=${serviceId}&priceListId=${p.id}`} aria-label={`Propose a change on ${p.code}`}>
              Propose a change on this list
            </Anchor>
          )}
        </Group>
        {current.length === 0 && (
          <Text size="sm" c="dimmed">
            {noPriceToday(p)}
          </Text>
        )}
        {current.length > 0 && <Text fw={600} size="sm">Current</Text>}
        <RowsTable rows={current} label={`${p.code}: current`} listCode={p.code} withDoctor={withDoctor} />
        {future.length > 0 && <Text fw={600} size="sm">Scheduled</Text>}
        <RowsTable rows={future} label={`${p.code}: scheduled`} listCode={p.code} withDoctor={withDoctor} />
        {past.length > 0 && <Text fw={600} size="sm">History</Text>}
        <RowsTable rows={past} label={`${p.code}: history`} listCode={p.code} withDoctor={withDoctor} withState />
      </Stack>
    </Card>
  );
}

function PendingCard({ pending, lists, withDoctor }) {
  if (pending.length === 0) return null;
  const listCode = (id) => lists.find((g) => g.priceList.id === id)?.priceList.code ?? "-";
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={4}>Waiting for approval</Title>
        <Table aria-label="Waiting for approval">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Price list</Table.Th>
              {withDoctor && <Table.Th>Doctor</Table.Th>}
              <Table.Th>Change</Table.Th>
              <Table.Th>From</Table.Th>
              <Table.Th>Request</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {pending.map((p) => (
              <Table.Tr key={`${p.approvalRequestId}:${p.line}`}>
                <Table.Td ff="monospace">{listCode(p.priceListId)}</Table.Td>
                {withDoctor && <Table.Td>{doctorText(p.doctor)}</Table.Td>}
                <Table.Td>
                  {actionLabel(p.action)}
                  {p.action === "SET" && (
                    <>
                      {": "}
                      <Money paise={p.amountPaise} />
                    </>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {formatDay(p.effectiveFrom)}
                    <BlockedBadge blockedBy={p.blockedBy} />
                  </Group>
                </Table.Td>
                <Table.Td>
                  <RequestLink
                    id={p.approvalRequestId}
                    name={`Open the request: ${listCode(p.priceListId)} ${actionLabel(p.action)}${p.action === "SET" ? ` ${formatRupees(p.amountPaise)}` : ""} from ${formatDay(p.effectiveFrom)}`}
                  >
                    Open the request
                  </RequestLink>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Card>
  );
}

function Failure({ query }) {
  if (query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Alert color="gray" role="status" maw={520}>
        There is no service at this address.
      </Alert>
    );
  }
  const { message, reference } = describeError(query.error);
  return (
    <Alert color="red" role="alert" maw={520}>
      <Stack gap="xs">
        <Text size="sm">{message}</Text>
        {reference && <Text size="xs">Reference for IT: {reference}</Text>}
        <Group>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

export function ServicePage() {
  const { serviceId: raw } = useParams();
  const valid = serviceIdParams.safeParse({ id: raw ?? "" }).success;
  const id = valid ? raw.toLowerCase() : null;
  const { can } = useAuth();
  const mayProposePrices = can(BILLING_PERMISSIONS.tariffPropose, { hospitalWide: true });
  const mayProposeCatalogue = can(BILLING_PERMISSIONS.cataloguePropose, { hospitalWide: true });
  const service = useService(id, { enabled: valid });
  const tariffs = useServiceTariffs(id, { enabled: valid });

  const headerWithoutService = <PageHeader title="Service" parents={[CATALOGUE_AND_PRICES]} />;
  if (!valid) {
    return (
      <Stack maw={1200}>
        {headerWithoutService}
        <Alert color="gray" role="status" maw={520}>
          There is no service at this address.
        </Alert>
      </Stack>
    );
  }
  if (service.error || !service.data) {
    return (
      <Stack maw={1200}>
        {headerWithoutService}
        {service.error ? (
          <Failure query={service} />
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  const s = service.data;
  const withDoctor = tariffs.data ? showsDoctor(tariffs.data) : false;
  const actions = s.active && (mayProposePrices || mayProposeCatalogue) && (
    <>
      {mayProposePrices && (
        <Button component={Link} to={`/billing/changes/new?serviceId=${s.id}`}>
          Propose a change
        </Button>
      )}
      {mayProposeCatalogue && (
        <>
          <Button component={Link} variant="default" to={`/billing/catalogue/changes/new?serviceId=${s.id}&op=SERVICE_UPDATE`}>
            Edit service
          </Button>
          <Button component={Link} variant="default" color="red" to={`/billing/catalogue/changes/new?serviceId=${s.id}&op=SERVICE_DEACTIVATE`}>
            Deactivate
          </Button>
        </>
      )}
    </>
  );
  return (
    <Stack maw={1200}>
      <PageHeader
        title={
          <>
            <Text span ff="monospace" inherit>
              {s.code}
            </Text>{" "}
            - {s.name}
          </>
        }
        parents={[CATALOGUE_AND_PRICES]}
        current="Service"
        action={actions}
      >
        <Group gap="xs">
          {!s.active && (
            <Badge color="gray" variant="light">
              Deactivated
            </Badge>
          )}
          <Text size="sm" c="dimmed">
            {categoryLabel(s.category)}
            {s.department ? ` - ${s.department.name}` : ""}
            {" - "}
            {s.doctorPricing ? "Doctor-specific prices allowed" : "One price for every doctor"}
          </Text>
        </Group>
      </PageHeader>

      {tariffs.error && <Failure query={tariffs} />}
      {tariffs.isPending && !tariffs.error && (
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {tariffs.data && (
        <>
          <Text size="xs" c="dimmed">
            Prices as of {formatDay(tariffs.data.today)}.
          </Text>
          <PendingCard pending={tariffs.data.pending} lists={tariffs.data.lists} withDoctor={withDoctor} />
          {tariffs.data.lists.map((g) => (
            <ListCard key={g.priceList.id} group={g} serviceId={s.id} mayPropose={mayProposePrices && s.active} withDoctor={withDoctor} />
          ))}
        </>
      )}
    </Stack>
  );
}
