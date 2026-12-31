// Small pieces of the cleaning screens: the state badges of a round, the weekday words of a slot and the shared error hook of the dialogs. Plain text only.
import { Alert, Badge, Button, Center, Group, Loader } from "@mantine/core";
import { weekdaysOfMask } from "@his/shared/facilities-compliance-rules";
import { facilitiesRefusalText, roundStateWords, weekdayWords } from "../words.js";

export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {facilitiesRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

const STATE_COLOR = { DUE: "blue", DONE: "green", PASSED: "green", FAILED: "red", MISSED: "red", CANCELLED: "gray" };

/** The state of a round, and a red Late badge beside Due when the server says it is late (computed on read). */
export function RoundStateBadges({ round }) {
  return (
    <Group gap={4}>
      <Badge color={STATE_COLOR[round.state] ?? "gray"} variant="light">
        {roundStateWords(round.state)}
      </Badge>
      {round.state === "DUE" && round.late && (
        <Badge color="red" variant="filled">
          Late
        </Badge>
      )}
      {round.state === "DONE" && round.late && (
        <Badge color="orange" variant="light">
          Done late
        </Badge>
      )}
    </Group>
  );
}

/** "Every day", or "Mon, Tue, Fri" for a weekday mask. */
export function weekdaysText(mask) {
  const days = weekdaysOfMask(mask);
  if (days.length === 7) return "Every day";
  return days.map((i) => weekdayWords(i).slice(0, 3)).join(", ");
}

/** "Unit, Area" for an area reference. */
export const areaText = (area) => `${area.unit.name}, ${area.name}`;
