// One monthly pack (/mis/monthly/:id): Activity, Finance and Quality indicators, each KPI with its value, last month's value, target and signed version, or a
// badge saying why there is no number. Release now (medical superintendent, an unreleased live pack, after a recent re-login) and Print.
import { useState } from "react";
import { Alert, Badge, Button, Group, Modal, Stack, Text, Textarea, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { useParams } from "react-router";
import { releaseRequest } from "@his/shared/contracts/mis";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { SLIP_ORG, PrintRoot, usePrint } from "../../shared/print.jsx";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { AudienceBadge } from "./DigestView.jsx";
import { ValuesTable } from "./kpi-parts.jsx";
import { MIS_PATHS } from "./mis-paths.js";
import { usePack, useReleasePack } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";
import { misRefusalText } from "./words.js";

const SECTIONS = [
  ["ACTIVITY", "Activity"],
  ["FINANCE", "Finance"],
  ["QUALITY", "Quality indicators"],
];

export const countLine = (summary) => `${summary.noNumberCount} of ${summary.kpiCount} KPIs have no number`;

export function releaseLine(pack) {
  if (pack.release) return `Released on ${formatInstant(pack.release.releasedAt)}${pack.release.early ? " (released early)" : ""}`;
  if (pack.audience === "SHADOW") return "Shadow pack: only the medical superintendent sees it. It is never released.";
  return `Shared with heads of department and the president on ${formatInstant(pack.releaseAt)}`;
}

function ReleaseForm({ pack, onClose }) {
  const release = useReleasePack();
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (release.isPending) return;
    const parsed = releaseRequest.safeParse({ reason: reason.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    release.mutate({ id: pack.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  return (
    <Modal opened centered onClose={() => !release.isPending && onClose()} title={<Title order={4} component="span">Release now</Title>}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            The pack for {monthLabel(pack.month)} is shared with the heads of department and the president at once, without waiting for {formatInstant(pack.releaseAt)}. Doctors can no
            longer raise queries on their scorecards.
          </Text>
          <Textarea
            label="Reason"
            name="reason"
            withAsterisk
            autosize
            minRows={2}
            description="At least 5 characters"
            data-autofocus
            value={reason}
            disabled={release.isPending}
            error={error}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              setError(null);
              release.reset();
            }}
          />
          {release.error && (
            <Alert color="red" role="alert">
              {misRefusalText(release.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={release.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={release.isPending}>
              Release the pack
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function PackSlip({ pack, printedAt }) {
  return (
    <article className="his-slip his-mis" aria-label="Monthly MIS printout">
      <h1>
        {SLIP_ORG} monthly MIS, {monthLabel(pack.month)}
      </h1>
      <p>
        Built {formatInstant(pack.builtAt)}. {countLine(pack.summary)}. Printed {formatInstant(printedAt)}.
      </p>
      {SECTIONS.map(([category, title]) => (
        <section key={category}>
          <h2>{title}</h2>
          <ValuesTable rows={pack.values.filter((v) => v.category === category)} label={`${title} (print)`} last />
        </section>
      ))}
    </article>
  );
}

export function PackPage() {
  const { id } = useParams();
  const query = usePack(id ?? null);
  const pack = query.data;
  const [releasing, setReleasing] = useState(false);
  const { printing, print } = usePrint();
  return (
    <Stack maw={1100}>
      <PageHeader title={pack ? `Monthly MIS: ${monthLabel(pack.month)}` : "Monthly MIS"} parents={[{ label: "Monthly MIS", to: MIS_PATHS.monthly }]} current={pack ? monthLabel(pack.month) : "Pack"} />
      <QueryState query={query} what="the monthly pack" />
      {pack && (
        <>
          <Group gap="xs" justify="space-between" wrap="wrap">
            <Group gap="xs">
              <AudienceBadge audience={pack.audience} />
              {pack.late && (
                <Badge color="orange" variant="filled">
                  Built late
                </Badge>
              )}
              <Text size="sm" c="dimmed">
                Built {formatInstant(pack.builtAt)}
              </Text>
            </Group>
            <Group gap="xs">
              {pack.youCan.release && <Button onClick={() => setReleasing(true)}>Release now</Button>}
              <Button variant="default" leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={() => print("pack")}>
                Print
              </Button>
            </Group>
          </Group>
          <Alert color={pack.summary.noNumberCount > 0 ? "yellow" : "gray"} role="status">
            {countLine(pack.summary)}
          </Alert>
          <Text size="sm">{releaseLine(pack)}</Text>
          {SECTIONS.map(([category, title]) => {
            const rows = pack.values.filter((v) => v.category === category);
            return rows.length === 0 ? null : (
              <Stack key={category} gap="xs" component="section" aria-label={title}>
                <Title order={3}>{title}</Title>
                <ValuesTable rows={rows} label={title} last />
              </Stack>
            );
          })}
          {releasing && <ReleaseForm pack={pack} onClose={() => setReleasing(false)} />}
          {printing === "pack" && (
            <PrintRoot>
              <PackSlip pack={pack} printedAt={new Date().toISOString()} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}
