// Propose new ranges (slice 13): the current version's ranges and limits in an editable table. The request
// carries the whole new set and the version it was written from; if another version is approved first the
// request is refused at approval and proposed again. Sent unchanged (with a note) it approves the current
// provisional ranges as they are. The parameters never change here.
import { useMemo, useState } from "react";
import { Alert, Group, Stack, Text, Title } from "@mantine/core";
import { useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/masters";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { StatusBadge } from "../../../shared/masters/parts.jsx";
import { TEST_SETUP } from "../crumbs.js";
import { RangeSetEditor } from "./RangeSetEditor.jsx";
import { useCheckLabSetup, useProposeLabSetup, useTestSetup } from "./masters.queries.js";
import { rangeRows, rangeSet, ruleRows } from "./setup-form.js";

export function RangesPage() {
  const { serviceId } = useParams();
  const valid = serviceIdParams.safeParse({ serviceId }).success;
  const query = useTestSetup(valid ? serviceId : null);
  const test = query.data?.test;
  const definition = query.data?.definition;
  return (
    <Stack maw={1100}>
      <PageHeader title={test ? `New ranges: ${test.name}` : "Propose new ranges"} parents={[TEST_SETUP, ...(test ? [{ label: test.name, to: `/lab/test-setup/${test.serviceId}` }] : [])]} current="New ranges" />
      {query.isLoading && <Text size="sm">Reading...</Text>}
      {query.isError && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {query.data && !definition && <Alert color="orange">This test has no setup yet: set it up first.</Alert>}
      {definition && <Form definition={definition} />}
    </Stack>
  );
}

function Form({ definition }) {
  const set = definition.currentSet;
  const [ranges, setRanges] = useState(() => rangeRows(set.ranges));
  const [rules, setRules] = useState(() => ruleRows(set.rules));
  const [errors, setErrors] = useState({});
  const check = useCheckLabSetup();
  const propose = useProposeLabSetup();
  const change = useMemo(() => rangeSet(definition, set.version, { ranges, rules }), [definition, set.version, ranges, rules]);
  return (
    <Stack gap="md">
      <Group gap="xs">
        <Title order={4}>From version {set.version}</Title>
        <StatusBadge status={set.status} />
      </Group>
      <Text size="sm">
        Change what you need, then send. {set.status === "PROVISIONAL" && "To approve the provisional ranges as they are, change nothing and say so in the note."}
      </Text>
      <RangeSetEditor parameters={definition.parameters} ranges={ranges} rules={rules} onRanges={setRanges} onRules={setRules} errors={errors} />
      <ProposePanel
        change={change}
        check={check}
        propose={propose}
        defaultNote={set.status === "PROVISIONAL" ? "Approve as they are" : ""}
        submitLabel="Send ranges for approval"
        onFieldErrors={setErrors}
      />
    </Stack>
  );
}
