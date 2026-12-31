// One KPI (/mis/kpis/:code): its status, what the code counts, its target range, every signed version (newest first) and, for the quality team, Propose a
// definition. A proposal goes to the medical superintendent to sign; until then the signed version (if any) stays in force and the KPI shows "Waiting for signature".
import { useState } from "react";
import { Alert, Button, Card, Group, Modal, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { useParams } from "react-router";
import { proposeKpiRequestFor } from "@his/shared/contracts/mis";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { PendingBadge, rangeText } from "./KpiDictionaryPage.jsx";
import { StatusBadge, signedText, targetText } from "./kpi-parts.jsx";
import { MIS_PATHS } from "./mis-paths.js";
import { useKpiVersions, useKpis, useProposeKpi } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";
import { UNIT_HINTS, misRefusalText } from "./words.js";

const blank = (t) => {
  const v = t.trim();
  return v === "" ? null : v;
};

function ProposeForm({ kpi, onClose, onDone }) {
  const propose = useProposeKpi();
  const attempt = useAttemptKey();
  const cur = kpi.current;
  const [f, setF] = useState({
    meaning: cur?.meaning ?? "",
    numerator: cur?.numerator ?? "",
    denominator: cur?.denominator ?? "",
    exclusions: cur?.exclusions ?? "",
    target: cur?.target === null || cur?.target === undefined ? "" : String(cur.target),
    reason: "",
  });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => {
    setF({ ...f, [k]: e.currentTarget.value });
    setErrors({});
    propose.reset();
  };
  function submit() {
    if (propose.isPending) return;
    const targetText = f.target.trim();
    if (kpi.targetRange && targetText !== "" && !/^\d+$/.test(targetText)) return setErrors({ target: "Enter a whole number" });
    const body = {
      meaning: f.meaning.trim(),
      numerator: blank(f.numerator),
      denominator: blank(f.denominator),
      exclusions: blank(f.exclusions),
      target: kpi.targetRange && targetText !== "" ? Number(targetText) : null,
      reason: f.reason.trim(),
    };
    const parsed = proposeKpiRequestFor(kpi.code).safeParse(body);
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
    setErrors({});
    propose.mutate({ code: kpi.code, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onDone(); } });
  }
  return (
    <Modal opened centered size="lg" onClose={() => !propose.isPending && onClose()} title={<Title order={4} component="span">Propose a definition</Title>}>
      <form
        noValidate
        aria-label="Propose a definition"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm" c="dimmed">
            The medical superintendent signs it. Until then the signed version stays in force. Write what the KPI means, not how the computer counts it: the code's own counting is shown on this page.
          </Text>
          <Textarea label="Meaning" name="meaning" withAsterisk autosize minRows={3} description="What the KPI measures, at least 20 characters" data-autofocus value={f.meaning} error={errors.meaning} disabled={propose.isPending} onChange={set("meaning")} />
          <TextInput label="Numerator" name="numerator" description="What is counted on top (optional)" value={f.numerator} error={errors.numerator} disabled={propose.isPending} onChange={set("numerator")} />
          <TextInput label="Denominator" name="denominator" description="What it is divided by (optional)" value={f.denominator} error={errors.denominator} disabled={propose.isPending} onChange={set("denominator")} />
          <Textarea label="Exclusions" name="exclusions" autosize minRows={2} description="What is left out (optional)" value={f.exclusions} error={errors.exclusions} disabled={propose.isPending} onChange={set("exclusions")} />
          {kpi.targetRange && (
            <TextInput
              label="Target"
              name="target"
              description={`Optional, from ${rangeText(kpi)} (${UNIT_HINTS[kpi.unit] ?? kpi.unit})`}
              value={f.target}
              error={errors.target}
              disabled={propose.isPending}
              onChange={set("target")}
            />
          )}
          <Textarea label="Reason" name="reason" withAsterisk autosize minRows={2} description="At least 5 characters" value={f.reason} error={errors.reason} disabled={propose.isPending} onChange={set("reason")} />
          {propose.error && (
            <Alert color="red" role="alert">
              {misRefusalText(propose.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={propose.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={propose.isPending}>
              Send for signature
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

const Line = ({ label, children }) =>
  children ? (
    <Text size="sm">
      <Text span fw={600}>
        {label}:
      </Text>{" "}
      {children}
    </Text>
  ) : null;

export function KpiPage() {
  const { code } = useParams();
  const versions = useKpiVersions(code ?? null);
  const list = useKpis();
  const [proposing, setProposing] = useState(false);
  const [sent, setSent] = useState(false);
  const kpi = versions.data?.kpi;
  const youCanPropose = list.data?.youCan.propose === true;
  return (
    <Stack maw={900}>
      <PageHeader title={kpi?.label ?? "KPI"} parents={[{ label: "KPI dictionary", to: MIS_PATHS.kpis }]} current={kpi?.label ?? "KPI"} />
      <QueryState query={versions} what="the KPI" />
      {kpi && (
        <>
          <Group gap="xs">
            <StatusBadge status={kpi.status} />
            {kpi.current && <Text size="sm">{signedText(kpi.current.version)}</Text>}
            {kpi.pending && <PendingBadge />}
          </Group>
          <Stack gap={4}>
            <Line label="What the code counts">{kpi.source}</Line>
            <Line label="Formula version">{String(kpi.formulaVersion)}</Line>
            <Line label="Target range">{rangeText(kpi)}</Line>
          </Stack>
          {sent && (
            <Alert color="green" role="status">
              Sent. The definition waits for the medical superintendent's signature.
            </Alert>
          )}
          {kpi.pending && (
            <Alert color="blue" role="status" title="Waiting for signature">
              A proposal made {formatInstant(kpi.pending.proposedAt)}
              {kpi.pending.proposedBy ? ` by ${kpi.pending.proposedBy.fullName}` : ""} waits for the medical superintendent. Only one proposal can wait at a time.
            </Alert>
          )}
          {youCanPropose && !kpi.pending && (
            <Group>
              <Button onClick={() => { setSent(false); setProposing(true); }}>Propose a definition</Button>
            </Group>
          )}
          <Title order={3}>History</Title>
          {versions.data.versions.length === 0 && <Text>No definition has been signed yet. The KPI shows no number in any pack until one is.</Text>}
          {versions.data.versions.map((v) => (
            <Card key={v.id} withBorder padding="sm" role="group" aria-label={`Version ${v.version}`}>
              <Stack gap={4}>
                <Text fw={600}>
                  Version {v.version}, signed {formatInstant(v.signedAt)}
                  {v.signedBy ? ` by ${v.signedBy.fullName}` : ""}
                </Text>
                <Line label="Meaning">{v.meaning}</Line>
                <Line label="Numerator">{v.numerator}</Line>
                <Line label="Denominator">{v.denominator}</Line>
                <Line label="Exclusions">{v.exclusions}</Line>
                <Line label="Target">{targetText(kpi.unit, v.target)}</Line>
                <Line label="Formula version">{String(v.formulaVersion)}</Line>
                <Line label="Proposed by">{v.proposedBy?.fullName}</Line>
                <Line label="Reason">{v.reason}</Line>
              </Stack>
            </Card>
          ))}
          {proposing && <ProposeForm kpi={{ ...kpi, targetRange: kpi.targetRange }} onClose={() => setProposing(false)} onDone={() => { setProposing(false); setSent(true); }} />}
        </>
      )}
    </Stack>
  );
}
