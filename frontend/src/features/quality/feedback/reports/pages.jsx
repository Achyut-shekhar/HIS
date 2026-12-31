// The three report screens (slice 35): Feedback scores (/quality/feedback/scores), Feedback comments (/quality/feedback/comments) and Complaint times
// (/quality/feedback/complaint-times). For quality.feedback.read (every department) and for a head of department (their own department: the server narrows, and a
// department of another is "not found"). Each prints. Filters go in the body of a POST; nothing typed goes in an address. A doctor with fewer than 5 answers
// shows "Fewer than 5 answers" and no score.
import { useState } from "react";
import { Button, Checkbox, Stack, Text } from "@mantine/core";
import { LOW_SCORE_MAX } from "@his/shared/feedback-rules";
import { PageHeader } from "../../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../../shared/print.jsx";
import { Filters, PrintButton, Printout, ReportState, SectionTables, defaultRange, rangeProblem } from "./parts.jsx";
import { commentsSections, complaintTimesSections, rangeText, scoresSections } from "./reports-model.js";
import { useComments, useComplaintTimes, useFeedbackLookups, useScores } from "./reports.queries.js";

const PARENT = [];

function useFilters() {
  const [range, setRange] = useState(defaultRange);
  const [departmentId, setDepartmentId] = useState("");
  const lookups = useFeedbackLookups();
  const valid = rangeProblem(range) === null;
  return { range, setRange, departmentId, setDepartmentId, lookups, valid, departments: lookups.data?.departments ?? [] };
}

export function ScoresPage() {
  const f = useFilters();
  const { printing, print } = usePrint();
  const query = useScores(f.valid ? { ...f.range, ...(f.departmentId && { departmentId: f.departmentId }) } : null);
  const data = f.valid ? query.data : undefined;
  const sections = data ? scoresSections(data) : [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Feedback scores" parents={PARENT} action={<PrintButton onClick={() => print("report")} disabled={!data} />}>
        <Text size="sm" c="dimmed">
          How patients scored each department and doctor, from the feedback forms received. A doctor's score is shown from 5 answers.
        </Text>
      </PageHeader>
      <Filters range={f.range} onRange={f.setRange} departments={f.departments} departmentId={f.departmentId} onDepartment={f.setDepartmentId} />
      <ReportState query={query} what="the scores" />
      {data && <SectionTables sections={sections} empty="No answers in this range." />}
      {data && data.totals.count === 0 && (
        <Text c="dimmed" role="status">
          No feedback form was answered in this range.
        </Text>
      )}
      {printing === "report" && data && (
        <PrintRoot>
          <Printout title="feedback scores" subtitle={`${rangeText(data)}.`} sections={sections} />
        </PrintRoot>
      )}
    </Stack>
  );
}

export function CommentsPage() {
  const f = useFilters();
  const [lowOnly, setLowOnly] = useState(false);
  const { printing, print } = usePrint();
  const query = useComments(f.valid ? { ...f.range, ...(f.departmentId && { departmentId: f.departmentId }), ...(lowOnly && { maxOverall: LOW_SCORE_MAX }) } : null);
  const rows = f.valid ? (query.data?.pages ?? []).flatMap((p) => p.rows) : [];
  const sections = commentsSections(rows, f.range.from, f.range.to);
  const ready = f.valid && Boolean(query.data);
  return (
    <Stack maw={1200}>
      <PageHeader title="Feedback comments" parents={PARENT} action={<PrintButton onClick={() => print("report")} disabled={!ready || rows.length === 0} />}>
        <Text size="sm" c="dimmed">
          What patients wrote on their feedback forms. A comment carries no patient name.
        </Text>
      </PageHeader>
      <Filters range={f.range} onRange={f.setRange} departments={f.departments} departmentId={f.departmentId} onDepartment={f.setDepartmentId}>
        <Checkbox label="Low scores only" name="lowOnly" checked={lowOnly} onChange={(e) => setLowOnly(e.currentTarget.checked)} />
      </Filters>
      <ReportState query={query} what="the comments" />
      {ready && <SectionTables sections={sections} empty="No comments in this range." />}
      {ready && query.hasNextPage && (
        <div>
          <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
      {printing === "report" && ready && (
        <PrintRoot>
          <Printout title="feedback comments" subtitle={`${rangeText({ from: f.range.from, to: f.range.to })}${lowOnly ? ", low scores only" : ""}${query.hasNextPage ? ", the comments shown on screen" : ""}.`} sections={sections} />
        </PrintRoot>
      )}
    </Stack>
  );
}

export function ComplaintTimesPage() {
  const f = useFilters();
  const { printing, print } = usePrint();
  const query = useComplaintTimes(f.valid ? f.range : null);
  const data = f.valid ? query.data : undefined;
  const sections = data ? complaintTimesSections(data) : [];
  return (
    <Stack maw={1200}>
      <PageHeader title="Complaint times" parents={PARENT} action={<PrintButton onClick={() => print("report")} disabled={!data} />}>
        <Text size="sm" c="dimmed">
          How many complaints each department received, how many are still open or overdue, how many were answered in time, and how many days a reply took.
        </Text>
      </PageHeader>
      <Filters range={f.range} onRange={f.setRange} />
      <ReportState query={query} what="the complaint times" />
      {data && <SectionTables sections={sections} empty="No complaints were received in this range." />}
      {printing === "report" && data && (
        <PrintRoot>
          <Printout title="complaint times" subtitle={`${rangeText(data)}.`} sections={sections} />
        </PrintRoot>
      )}
    </Stack>
  );
}
