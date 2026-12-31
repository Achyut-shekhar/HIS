// Report an incident (/quality/incidents/report): every login linked to a staff record (the reporter is the signed-in person, never a field). When it happened
// (hospital time), where, the kind of incident, what happened, what was done at once, the harm as the reporter sees it, and an optional UHID (the answer never
// says whether it was found). The form says the name is kept confidential and that an incident is not a complaint about a colleague's conduct (QG16).
// One Idempotency-Key per attempt; the page then opens the incident, which shows the reporter their own report.
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { useNavigate } from "react-router";
import { INCIDENT_LIMITS, reportIncidentRequest } from "@his/shared/contracts/incidents";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAuth } from "../../platform/auth/index.js";
import { INCIDENT_PATHS } from "./incident-paths.js";
import { useLookups, useReportIncident } from "./incidents.queries.js";
import { QueryState } from "./parts.jsx";
import { hospitalTimeText, instantFromText } from "./times.js";
import { REPORT_FORM_NOTICE, incidentRefusalText } from "./words.js";

export function ReportIncidentPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const lookups = useLookups();
  const report = useReportIncident();
  const attempt = useAttemptKey();
  const [occurredAt, setOccurredAt] = useState(() => hospitalTimeText());
  const [unitId, setUnitId] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [immediateAction, setImmediateAction] = useState("");
  const [reporterHarm, setReporterHarm] = useState("");
  const [uhid, setUhid] = useState("");
  const [problem, setProblem] = useState(null);
  const data = lookups.data;

  function submit(e) {
    e.preventDefault();
    if (report.isPending) return;
    report.reset();
    const instant = instantFromText(occurredAt);
    const parsed = reportIncidentRequest.safeParse({
      occurredAt: instant ?? occurredAt,
      unitId,
      category,
      description: description.trim(),
      immediateAction: immediateAction.trim(),
      reporterHarm,
      uhid: uhid.trim(),
    });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the form");
    setProblem(null);
    report.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: ({ incident }) => {
          attempt.renew();
          navigate(INCIDENT_PATHS.one(incident.id));
        },
      },
    );
  }

  return (
    <Stack maw={720}>
      <PageHeader title="Report an incident" parents={[{ label: "My incidents", to: INCIDENT_PATHS.mine }]}>
        <Text size="sm" c="dimmed">
          Tell the quality team what happened so it can be looked into and learned from.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you cannot report an incident here. Ask HR.
        </Alert>
      ) : (
        <Card withBorder component="form" onSubmit={submit} noValidate>
          <Stack gap="sm">
            <Alert color="blue" role="note">
              {REPORT_FORM_NOTICE}
            </Alert>
            <QueryState query={lookups} what="the lists" />
            <TextInput
              type="datetime-local"
              label="When it happened"
              description="Hospital time. Up to 90 days ago, not in the future."
              name="occurredAt"
              withAsterisk
              max={hospitalTimeText()}
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <NativeSelect
              label="Where it happened"
              name="unitId"
              withAsterisk
              data={[{ value: "", label: "Choose the unit" }, ...(data?.units ?? []).map((u) => ({ value: u.id, label: u.name }))]}
              value={unitId}
              onChange={(e) => setUnitId(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <NativeSelect
              label="Kind of incident"
              name="category"
              withAsterisk
              data={[{ value: "", label: "Choose the kind of incident" }, ...(data?.categories ?? []).map((c) => ({ value: c.value, label: c.label }))]}
              value={category}
              onChange={(e) => setCategory(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <Textarea
              label="What happened"
              description="Describe the event. Write what was seen, not who is to blame."
              name="description"
              withAsterisk
              autosize
              minRows={4}
              maxLength={INCIDENT_LIMITS.descriptionMax}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <Textarea
              label="What was done at once"
              description="Optional."
              name="immediateAction"
              autosize
              minRows={2}
              maxLength={INCIDENT_LIMITS.immediateActionMax}
              value={immediateAction}
              onChange={(e) => setImmediateAction(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <NativeSelect
              label="How much harm was done"
              description="As you see it. The quality team grades it again."
              name="reporterHarm"
              withAsterisk
              data={[{ value: "", label: "Choose the harm" }, ...(data?.harmLevels ?? []).map((h) => ({ value: h.value, label: h.label }))]}
              value={reporterHarm}
              onChange={(e) => setReporterHarm(e.currentTarget.value)}
              disabled={report.isPending}
            />
            <TextInput
              label="Patient UHID"
              description="Optional. Only if a patient was involved."
              name="uhid"
              maxLength={INCIDENT_LIMITS.uhidMax}
              value={uhid}
              onChange={(e) => setUhid(e.currentTarget.value)}
              disabled={report.isPending}
              autoComplete="off"
            />
            {(problem || report.isError) && (
              <Alert color="red" role="alert">
                {problem ?? incidentRefusalText(report.error)}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button type="submit" loading={report.isPending}>
                Report incident
              </Button>
            </Group>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
