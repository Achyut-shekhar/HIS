// Digest audience (/mis/audience): who receives the digest. Until the medical superintendent sets a date the digest is in shadow: only
// the medical superintendent sees it. Set the date (today or later, with a reason, after a recent re-login) and the president receives the digests from then on.
// A date in the past is refused, and every setting is kept.
import { useState } from "react";
import { Alert, Button, Group, Stack, Table, Text, TextInput, Textarea, Title } from "@mantine/core";
import { digestSettingRequest } from "@his/shared/contracts/mis";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useDigestSetting, useSetAudience } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";
import { misRefusalText } from "./words.js";

function SetDateForm({ onDone }) {
  const set = useSetAudience();
  const attempt = useAttemptKey();
  const [liveFrom, setLiveFrom] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  function submit() {
    if (set.isPending) return;
    const parsed = digestSettingRequest.safeParse({ liveFrom: liveFrom.trim(), reason: reason.trim() });
    if (!parsed.success) {
      return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
    }
    setErrors({});
    set.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); setLiveFrom(""); setReason(""); onDone?.(); } });
  }
  const touch = () => {
    set.reset();
    setErrors({});
  };
  return (
    <form
      noValidate
      aria-label="Set the date"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack maw={520}>
        <Title order={4}>Set the date</Title>
        <TextInput
          label="The president receives the digest from"
          name="liveFrom"
          description="Today or a later date, as YYYY-MM-DD"
          placeholder="2027-01-02"
          value={liveFrom}
          disabled={set.isPending}
          error={errors.liveFrom}
          onChange={(e) => {
            setLiveFrom(e.currentTarget.value);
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
            Save the date
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function AudiencePage() {
  const query = useDigestSetting();
  const data = query.data;
  return (
    <Stack maw={900}>
      <PageHeader title="Digest audience">
        <Text size="sm" c="dimmed">
          The digest starts in shadow: only you see it, so you can check it for a while. Then set the date the president starts receiving it.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the digest audience" />
      {data && (
        <>
          <Alert color={data.audienceToday === "LIVE" ? "green" : "gray"} role="status" title="Now">
            {data.current === null
              ? "Shadow: only you see the digest."
              : data.audienceToday === "LIVE"
                ? `The president receives the digest from ${formatDay(data.current.liveFrom)}.`
                : `Shadow: only you see the digest. The president receives it from ${formatDay(data.current.liveFrom)}.`}
          </Alert>
          <SetDateForm />
          {data.history.length > 0 && (
            <Stack gap="xs">
              <Title order={4}>Settings</Title>
              <Table withTableBorder aria-label="Settings">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>From</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th>Set</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.history.map((h) => (
                    <Table.Tr key={h.id}>
                      <Table.Td>{formatDay(h.liveFrom)}</Table.Td>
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
