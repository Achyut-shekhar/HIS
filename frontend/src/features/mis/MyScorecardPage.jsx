// My scorecard (/mis/my-scorecard): the doctor's own monthly scorecards, newest first, from the day the pack is built. The doctor sees it before anyone else, may
// raise a query while it is not yet shared, and sees the answer here. Nobody else's numbers are shown.
import { useState } from "react";
import { NativeSelect, Stack, Text } from "@mantine/core";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { useMyScorecards, useScorecard } from "./mis.queries.js";
import { QueryState, ShowMore } from "./parts.jsx";
import { ScorecardView } from "./ScorecardView.jsx";

export function MyScorecardPage() {
  const list = useMyScorecards();
  const rows = list.data?.pages.flatMap((p) => p.scorecards) ?? [];
  const [chosen, setChosen] = useState(null);
  const id = chosen ?? rows[0]?.id ?? null;
  const one = useScorecard(id);
  return (
    <Stack maw={1000}>
      <PageHeader title="My scorecard">
        <Text size="sm" c="dimmed">
          Your numbers for each month, from the day they are built. You see them before the head of your department and the president do. If a number looks wrong, raise a query before it is shared.
        </Text>
      </PageHeader>
      <QueryState query={list} what="your scorecards" />
      {list.data && rows.length === 0 && (
        <Text>You have no scorecard yet. One is built on the 1st for a month in which you saw outpatients, were consultant of an admission or stay, or operated.</Text>
      )}
      {rows.length > 1 && (
        <NativeSelect label="Month" name="month" value={id ?? ""} data={rows.map((r) => ({ value: r.id, label: monthLabel(r.month) }))} onChange={(e) => setChosen(e.currentTarget.value)} maw={260} />
      )}
      <ShowMore query={list} />
      {id && <QueryState query={one} what="your scorecard" />}
      {one.data && <ScorecardView scorecard={one.data} mine />}
    </Stack>
  );
}
