// Scorecard queries (/mis/scorecard-queries): the questions doctors raised on their scorecards, Open and Answered. The medical superintendent answers each query once;
// the answer is kept with the query, and never changes a number.
import { useState } from "react";
import { Alert, Anchor, Button, Group, Modal, Stack, Tabs, Text, Textarea, Title } from "@mantine/core";
import { Link } from "react-router";
import { answerQueryRequest } from "@his/shared/contracts/mis";
import { QUERY_TEXT_MAX, QUERY_TEXT_MIN, monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { useAttemptKey } from "../inpatient/attempt.js";
import { MIS_PATHS } from "./mis-paths.js";
import { useAnswerQuery, useScorecardQueries } from "./mis.queries.js";
import { QueryState, ShowMore } from "./parts.jsx";
import { QueryCard } from "./ScorecardView.jsx";
import { misRefusalText } from "./words.js";

function AnswerForm({ q, onClose }) {
  const answer = useAnswerQuery();
  const attempt = useAttemptKey();
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (answer.isPending) return;
    const parsed = answerQueryRequest.safeParse({ text: text.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    answer.mutate({ id: q.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  return (
    <Modal opened centered onClose={() => !answer.isPending && onClose()} title={<Title order={4} component="span">Answer the query</Title>}>
      <form
        noValidate
        aria-label="Answer the query"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            {q.text}
          </Text>
          <Textarea
            label="Your answer"
            name="text"
            withAsterisk
            autosize
            minRows={3}
            description={`${QUERY_TEXT_MIN} to ${QUERY_TEXT_MAX} characters. An answer is kept and cannot be changed. It does not change any number. Do not write patient names or numbers.`}
            data-autofocus
            value={text}
            disabled={answer.isPending}
            error={error}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setError(null);
              answer.reset();
            }}
          />
          {answer.error && (
            <Alert color="red" role="alert">
              {misRefusalText(answer.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={answer.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={answer.isPending}>
              Send the answer
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function QueryList({ state }) {
  const query = useScorecardQueries(state);
  const rows = query.data?.pages.flatMap((p) => p.queries) ?? [];
  const [answering, setAnswering] = useState(null);
  return (
    <Stack gap="sm">
      <QueryState query={query} what="the queries" />
      {query.data && rows.length === 0 && <Text>{state === "OPEN" ? "No query is waiting for an answer." : "No query has been answered yet."}</Text>}
      {rows.map((q) => (
        <Stack key={q.id} gap={4}>
          <Group gap="xs">
            <Text fw={600}>
              {q.doctor.fullName}, {monthLabel(q.month)}
            </Text>
            <Anchor component={Link} to={MIS_PATHS.scorecardOne(q.scorecardId)} size="sm">
              Open the scorecard
            </Anchor>
          </Group>
          <QueryCard q={q} />
          {!q.answer && (
            <Group>
              <Button variant="light" onClick={() => setAnswering(q)} aria-label={`Answer the query of ${q.doctor.fullName}`}>
                Answer
              </Button>
            </Group>
          )}
        </Stack>
      ))}
      <ShowMore query={query} />
      {answering && <AnswerForm q={answering} onClose={() => setAnswering(null)} />}
    </Stack>
  );
}

export function QueriesPage() {
  const [tab, setTab] = useState("OPEN");
  return (
    <Stack maw={900}>
      <PageHeader title="Scorecard queries">
        <Text size="sm" c="dimmed">
          What doctors asked about their scorecard before it was shared. Answer each once. Releasing the pack does not wait for open queries.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(v) => v && setTab(v)} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="OPEN">Open</Tabs.Tab>
          <Tabs.Tab value="ANSWERED">Answered</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="OPEN">
          <QueryList state="OPEN" />
        </Tabs.Panel>
        <Tabs.Panel value="ANSWERED">
          <QueryList state="ANSWERED" />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
