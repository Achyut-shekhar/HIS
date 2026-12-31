// Small pieces the stock screens share: the load error with Try again, Load more for a paged list, the people and status badges, the highlight badge
// of an indent line, and a store picker built from the store directory.
import { Alert, Badge, Button, Center, Group, Loader, NativeSelect, Text } from "@mantine/core";
import { HIGHLIGHT_REASONS } from "@his/shared/stores-rules";
import { describeError } from "../../../shared/errors.js";
import { storeKindWords } from "../words.js";

/** The loading spinner, or the error with Try again, for a query; null when there is data. */
export function QueryState({ query, what = "This" }) {
  if (query.isLoading) {
    return (
      <Center mt="xl">
        <Loader aria-label={`Loading ${what.toLowerCase()}`} />
      </Center>
    );
  }
  if (query.isError && !query.data) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{describeError(query.error).message}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  return null;
}

/** Load more under a paged list: only while the server has another page. */
export function LoadMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Button variant="default" w="fit-content" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
      Load more
    </Button>
  );
}

export const personName = (person) => person?.fullName ?? "";

/** The highlight of an indent line: no use in 90 days, or above 1.5 times the usual use. Nothing when it is not highlighted. */
export function HighlightBadge({ highlight }) {
  const text = highlight ? HIGHLIGHT_REASONS[highlight] : null;
  if (!text) return null;
  return (
    <Badge color="orange" variant="light" tt="none">
      {text}
    </Badge>
  );
}

/** "usual use 12.5 a month" in words, for a line with its usualMonthlyUse. */
export const usualUseText = (monthly) => `Usual use ${monthly} a month`;

/** A store picker (a native select) over the stores the directory lists; `kinds` limits it. onChange gets the store code. */
export function StoreSelect({ stores, value, onChange, label = "Store", kinds = null, withAll = false, disabled = false }) {
  const shown = (stores ?? []).filter((s) => s.active && (kinds === null || kinds.includes(s.kind)));
  const data = [...(withAll ? [{ value: "", label: "All stores" }] : [{ value: "", label: "Choose the store" }]), ...shown.map((s) => ({ value: s.code, label: `${s.name} (${storeKindWords(s.kind)})` }))];
  return <NativeSelect label={label} disabled={disabled} data={data} value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
}

/** The first problem message of a list of { field, message } or a plain message, as one line for an alert. */
export const firstIssue = (error) => error?.issues?.[0]?.message ?? "Check what you typed";
