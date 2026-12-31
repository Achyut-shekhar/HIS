// The catalogue (GET /billing/services) and the price lists
// (GET /billing/price-lists): what the hospital charges for, and to whom.
//
// - Search by code or name as you type (after a short pause, from 2
//   characters), and filter by category. Each service shows its cash price
//   today and links to its page (prices in every list, and their history).
// - Proposers see the ways in: "Propose price changes" (billing.tariff.propose),
//   "New service", "New panel" and a panel's "Deactivate"
//   (billing.catalogue.propose). Nothing changes until a second person approves.
// (The CSV downloads come with the CSV import in slice 2b.)
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Loader, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { Link } from "react-router";
import { SERVICE_CATEGORIES, serviceListQuery } from "@his/shared/contracts/billing";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { Money } from "../../../shared/Money.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { usePriceLists, useServices } from "../billing.queries.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { CATEGORY_LABEL, categoryLabel, payerLabel } from "../words.js";

const SEARCH_PAUSE_MS = 250;
const CATEGORY_OPTIONS = [{ value: "", label: "All categories" }, ...SERVICE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))];

/** The search to send: { q, category, refused } (q null lists every service; refused when the text cannot be searched). */
function searchOf(text, category) {
  const trimmed = text.trim();
  if (trimmed === "") return { q: null, category: category || null, refused: null };
  const parsed = serviceListQuery.safeParse({ q: trimmed });
  if (!parsed.success) return { q: null, category: category || null, refused: parsed.error.issues[0]?.message ?? "This cannot be searched" };
  return { q: parsed.data.q ?? null, category: category || null, refused: null };
}

function ErrorAlert({ error, onRetry }) {
  const { message, reference } = describeError(error);
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs">
        <Text size="sm">{message}</Text>
        {reference && <Text size="xs">Reference for IT: {reference}</Text>}
        <Group>
          <Button size="xs" onClick={onRetry}>
            Try again
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

function ActiveBadge({ active }) {
  return active ? null : (
    <Badge color="gray" variant="light" size="sm">
      Deactivated
    </Badge>
  );
}

function PriceListsCard({ mayDeactivate }) {
  const lists = usePriceLists();
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Title order={3}>Price lists</Title>
        {lists.error && <ErrorAlert error={lists.error} onRetry={() => lists.refetch()} />}
        {lists.isPending && !lists.error && <Loader size="sm" />}
        {lists.data && (
          <Table striped aria-label="Price lists">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Code</Table.Th>
                <Table.Th>Name</Table.Th>
                <Table.Th>Payer</Table.Th>
                <Table.Th>Without a panel price</Table.Th>
                <Table.Th>Status</Table.Th>
                {mayDeactivate && <Table.Th aria-label="Actions" />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {lists.data.map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td ff="monospace">{p.code}</Table.Td>
                  <Table.Td>{p.name}</Table.Td>
                  <Table.Td>{payerLabel(p.payerType)}</Table.Td>
                  <Table.Td>{p.payerType === "CASH" ? "-" : p.fallbackToCash ? "Cash price" : "Not priced"}</Table.Td>
                  <Table.Td>{p.active ? "Active" : <ActiveBadge active={false} />}</Table.Td>
                  {mayDeactivate && (
                    <Table.Td>
                      {p.active && p.payerType !== "CASH" && (
                        <Anchor component={Link} size="sm" to={`/billing/catalogue/changes/new?priceListId=${p.id}&op=PRICE_LIST_DEACTIVATE`} aria-label={`Deactivate ${p.code}`}>
                          Deactivate
                        </Anchor>
                      )}
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

export function CataloguePage() {
  const { can } = useAuth();
  const mayProposePrices = can(BILLING_PERMISSIONS.tariffPropose, { hospitalWide: true });
  const mayProposeCatalogue = can(BILLING_PERMISSIONS.cataloguePropose, { hospitalWide: true });
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [debounced] = useDebouncedValue(text, SEARCH_PAUSE_MS);
  const search = searchOf(debounced, category);
  const services = useServices({ q: search.q, category: search.category }, { enabled: search.refused === null });
  const rows = services.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Stack maw={1200}>
      <PageHeader
        title="Catalogue and prices"
        action={
          (mayProposePrices || mayProposeCatalogue) && (
            <>
              {mayProposePrices && (
                <Button component={Link} to="/billing/changes/new">
                  Propose price changes
                </Button>
              )}
              {mayProposeCatalogue && (
                <>
                  <Button component={Link} to="/billing/catalogue/changes/new?op=SERVICE_CREATE" variant="default">
                    New service
                  </Button>
                  <Button component={Link} to="/billing/catalogue/changes/new?op=PRICE_LIST_CREATE" variant="default">
                    New panel
                  </Button>
                </>
              )}
            </>
          )
        }
      >
        <Text size="sm" c="dimmed">
          Every service the hospital charges for, and its price on each price list.
        </Text>
      </PageHeader>

      <Group align="flex-start">
        <TextInput
          label="Search services"
          description="A code, or part of a name"
          name="q"
          autoComplete="off"
          spellCheck={false}
          value={text}
          error={search.refused}
          rightSection={services.isFetching ? <Loader size="xs" /> : null}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setText(value);
          }}
          style={{ flex: "1 1 320px" }}
        />
        <NativeSelect
          label="Category"
          description="Show one category"
          name="category"
          data={CATEGORY_OPTIONS}
          value={category}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setCategory(value);
          }}
          w={220}
        />
      </Group>

      {services.error && <ErrorAlert error={services.error} onRetry={() => services.refetch()} />}
      {services.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No service matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Services">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Code</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Category</Table.Th>
              <Table.Th>Cash price today</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/billing/services/${s.id}`} ff="monospace">
                    {s.code}
                  </Anchor>
                </Table.Td>
                <Table.Td>{s.name}</Table.Td>
                <Table.Td>{categoryLabel(s.category)}</Table.Td>
                <Table.Td>
                  <Money paise={s.cashTodayPaise} empty="No cash price" />
                </Table.Td>
                <Table.Td>{s.active ? "Active" : <ActiveBadge active={false} />}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {services.hasNextPage && (
        <Group>
          <Button variant="default" loading={services.isFetchingNextPage} onClick={() => services.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}

      <PriceListsCard mayDeactivate={mayProposeCatalogue} />
    </Stack>
  );
}
