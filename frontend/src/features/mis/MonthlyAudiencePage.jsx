// Monthly audience (/mis/monthly-audience): the first month whose pack is built live (doctors see their scorecard first, then the readers). Until then every pack
// is built in shadow: only the medical superintendent sees it, so it can be checked beside the manual MIS. Set the month (this month or later, with a reason, after a
// recent re-login). A pack keeps the audience it was built with, and every setting is kept.
import { useState } from "react";
import { Alert, Button, Group, Stack, Table, Text, TextInput, Textarea, Title } from "@mantine/core";
import { monthlySettingRequest } from "@his/shared/contracts/mis";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useMonthlySetting, useSetMonthlyAudience } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";
import { misRefusalText } from "./words.js";

const AUDIENCE_TEXT = { SHADOW: "shadow: only you see it", LIVE: "live: each doctor sees their scorecard first, then the readers" };

function SetMonthForm() {
  const set = useSetMonthlyAudience();
  const attempt = useAttemptKey();
  const [month, setMonth] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    if (set.isPending) return;
    const parsed = monthlySettingRequest.safeParse({ liveFromMonth: month.trim(), reason: reason.trim() });
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
    setErrors({});
    set.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); setMonth(""); setReason(""); } });
  }
  const touch = () => {
    set.reset();
    setErrors({});
  };
  return (
    <form
      noValidate
      aria-label="Set the first live month"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack maw={520}>
        <Title order={4}>Set the first live month</Title>
        <TextInput
          label="First live month"
          name="liveFromMonth"
          description="This month or a later one, as YYYY-MM"
          placeholder="2027-01"
          value={month}
          disabled={set.isPending}
          error={errors.liveFromMonth}
          onChange={(e) => {
            setMonth(e.currentTarget.value);
            touch();
          }}
        />
        <Textarea
          label="Reason"
          name="reason"
          withAsterisk
          autosize
          minRows={2}
          description="At least 5 characters"
          value={reason}
          disabled={set.isPending}
          error={errors.reason}
          onChange={(e) => {
            setReason(e.currentTarget.value);
            touch();
          }}
        />
        {set.error && (
          <Alert color="red" role="alert">
            {misRefusalText(set.error)}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={set.isPending}>
            Set the first live month
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function MonthlyAudiencePage() {
  const query = useMonthlySetting();
  const data = query.data;
  return (
    <Stack maw={900}>
      <PageHeader title="Monthly audience">
        <Text size="sm" c="dimmed">
          The monthly pack starts in shadow: only you see it, so you can check it beside the manual MIS. Then set the first month that is built live.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the monthly audience" />
      {data && (
        <>
          <Alert color={data.nextPackAudience === "LIVE" ? "green" : "gray"} role="status" title="Now">
            {data.current === null ? "No live month is set: every pack is built in shadow. " : `Live from ${monthLabel(data.current.liveFromMonth)}. `}
            The pack for {monthLabel(data.nextPackMonth)} will be built for {AUDIENCE_TEXT[data.nextPackAudience]}.
          </Alert>
          <SetMonthForm />
          {data.history.length > 0 && (
            <Stack gap="xs">
              <Title order={4}>Settings</Title>
              <Table withTableBorder aria-label="Settings">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>First live month</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th>Set</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.history.map((h) => (
                    <Table.Tr key={h.id}>
                      <Table.Td>{monthLabel(h.liveFromMonth)}</Table.Td>
                      <Table.Td>{h.reason}</Table.Td>
                      <Table.Td>
                        {formatInstant(h.setAt)}
                        {h.setBy ? `, ${h.setBy.fullName}` : ""}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
