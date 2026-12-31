// Red-flag rules (/mis/rules): one row for each red flag with its level, threshold, owner, on or off, version and date. mis.redflag.read reads; mis.redflag.manage
// (the server's youCan.manage) changes: Change opens a form and each save is a new dated version with a reason (the old ones stay, and old digests keep the version
// they fired under). History lists every version. A change asks for a recent re-login. A threshold is a whole number inside the range the signal allows.
import { useMemo, useState } from "react";
import { Alert, Badge, Button, Group, Modal, NativeSelect, NumberInput, SegmentedControl, Select, Stack, Switch, Table, Text, Textarea, Title } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import {
  OWNER_KIND_LABELS,
  SEVERITIES,
  SEVERITY_LABELS,
  THRESHOLD_UNIT_LABELS,
  newVersionRequestFor,
  sameRule,
  thresholdText,
} from "@his/shared/contracts/mis";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { useAttemptKey } from "../inpatient/attempt.js";
import { useChangeRule, useOwnerOptions, useRules } from "./mis.queries.js";
import { QueryState, SeverityBadge, dayOfInstant, ownerText } from "./parts.jsx";
import { misRefusalText } from "./words.js";

function ChangeDialog({ row, onClose }) {
  const change = useChangeRule();
  const attempt = useAttemptKey();
  const cur = row.current;
  const options = useOwnerOptions();
  const roles = useMemo(() => (options.data?.roles ?? []).map((x) => ({ value: x.code, label: x.name })), [options.data]);
  const people = useMemo(() => (options.data?.staff ?? []).map((x) => ({ value: x.id, label: `${x.name} (${x.staffNumber}), ${x.designation}` })), [options.data]);
  const [threshold, setThreshold] = useState(cur.threshold);
  const [severity, setSeverity] = useState(cur.severity);
  const [kind, setKind] = useState(cur.owner.kind);
  const [roleCode, setRoleCode] = useState(cur.owner.kind === "ROLE" ? cur.owner.roleCode : "");
  const [staffId, setStaffId] = useState(cur.owner.kind === "STAFF" ? cur.owner.staffId : "");
  const [enabled, setEnabled] = useState(cur.enabled);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const unit = THRESHOLD_UNIT_LABELS[row.thresholdUnit];
  const touch = () => {
    setError(null);
    change.reset();
  };
  function submit() {
    if (change.isPending) return;
    const owner = kind === "ROLE" ? { kind: "ROLE", roleCode } : { kind: "STAFF", staffId };
    const parsed = newVersionRequestFor(row.code).safeParse({
      basedOnVersion: cur.version,
      threshold: typeof threshold === "number" ? threshold : Number.NaN,
      severity,
      owner,
      enabled,
      reason: reason.trim(),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setError(issue.path[0] === "threshold" ? `Choose a number from ${row.min} to ${row.max} ${unit}.` : issue.message);
    }
    const { basedOnVersion: _b, reason: _r, ...rule } = parsed.data;
    if (sameRule({ ...rule, owner }, { threshold: cur.threshold, severity: cur.severity, enabled: cur.enabled, owner: cur.owner })) {
      return setError(misRefusalText({ code: PROBLEM.REDFLAG_RULE_UNCHANGED }));
    }
    setError(null);
    change.mutate({ code: row.code, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: onClose });
  }
  return (
    <Modal
      opened
      centered
      size="lg"
      onClose={() => !change.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Change red flag
        </Title>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">
            {row.label} (now version {cur.version})
          </Text>
          <NumberInput
            label={`Threshold (${unit})`}
            name="threshold"
            description={`${row.min} to ${row.max} ${unit}`}
            min={row.min}
            max={row.max}
            clampBehavior="none"
            allowDecimal={false}
            data-autofocus
            value={threshold}
            disabled={change.isPending}
            onChange={(v) => {
              setThreshold(v);
              touch();
            }}
          />
          <NativeSelect
            label="Level"
            name="severity"
            data={SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABELS[s] }))}
            value={severity}
            disabled={change.isPending}
            onChange={(e) => {
              setSeverity(e.currentTarget.value);
              touch();
            }}
          />
          <SegmentedControl
            aria-label="Owner is"
            data={Object.entries(OWNER_KIND_LABELS).map(([value, label]) => ({ value, label }))}
            value={kind}
            disabled={change.isPending}
            onChange={(v) => {
              setKind(v);
              touch();
            }}
          />
          {options.isError && (
            <Alert color="red" role="alert">
              {misRefusalText(options.error)}
            </Alert>
          )}
          {kind === "ROLE" ? (
            <Select label="Owner role" name="ownerRole" placeholder={options.isPending ? "Loading roles" : "Choose a role"} data={roles} value={roleCode || null} searchable disabled={change.isPending || options.isPending} onChange={(v) => { setRoleCode(v ?? ""); touch(); }} />
          ) : (
            <Select label="Owner person" name="ownerPerson" placeholder={options.isPending ? "Loading staff" : "Search by name or staff number"} data={people} value={staffId || null} searchable disabled={change.isPending || options.isPending} onChange={(v) => { setStaffId(v ?? ""); touch(); }} />
          )}
          <Switch
            label="Red flag is on"
            checked={enabled}
            disabled={change.isPending}
            onChange={(e) => {
              setEnabled(e.currentTarget.checked);
              touch();
            }}
          />
          <Textarea
            label="Reason"
            name="reason"
            withAsterisk
            autosize
            minRows={2}
            description="At least 5 characters. It is kept with the new version."
            value={reason}
            disabled={change.isPending}
            error={error}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              touch();
            }}
          />
          {change.error && (
            <Alert color="red" role="alert">
              {misRefusalText(change.error)}
            </Alert>
          )}
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={change.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={change.isPending}>
              Save change
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function History({ row }) {
  return (
    <Stack gap={2} mt="xs" aria-label={`History of ${row.label}`}>
      {row.history.map((h) => (
        <Text size="xs" key={h.id}>
          Version {h.version} from {dayOfInstant(h.validFrom)}: {thresholdText(row.code, h.threshold)}, {SEVERITY_LABELS[h.severity]}, owner {ownerText(h.owner)},{" "}
          {h.enabled ? "on" : "off"}.{" "}
          {h.reason === null ? "Starting version." : `${h.reason}${h.createdBy ? ` (by ${h.createdBy.fullName})` : ""}`}
        </Text>
      ))}
    </Stack>
  );
}

export function RulesPage() {
  const query = useRules();
  const [changing, setChanging] = useState(null);
  const [showing, setShowing] = useState(null);
  const data = query.data;
  return (
    <Stack maw={1200}>
      <PageHeader title="Red-flag rules">
        <Text size="sm" c="dimmed">
          What counts as a red flag, how serious it is and who owns it. A change is a new dated version with a reason; the older versions stay, and each digest keeps the version its red flags fired under.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the red-flag rules" />
      {data && (
        <Table withTableBorder aria-label="Red-flag rules">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Red flag</Table.Th>
              <Table.Th>Level</Table.Th>
              <Table.Th>Threshold</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>On or off</Table.Th>
              <Table.Th>Version</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.rules.map((r) => (
              <Table.Tr key={r.code}>
                <Table.Td>{r.label}</Table.Td>
                <Table.Td>
                  <SeverityBadge severity={r.current.severity} />
                </Table.Td>
                <Table.Td>{thresholdText(r.code, r.current.threshold)}</Table.Td>
                <Table.Td>{ownerText(r.current.owner)}</Table.Td>
                <Table.Td>
                  <Badge color={r.current.enabled ? "green" : "gray"} variant="light">
                    {r.current.enabled ? "On" : "Off"}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {r.current.version} since {dayOfInstant(r.current.validFrom)}
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {data.youCan.manage && (
                      <Button size="xs" onClick={() => setChanging(r)} aria-label={`Change ${r.label}`}>
                        Change
                      </Button>
                    )}
                    <Button size="xs" variant="default" onClick={() => setShowing(showing === r.code ? null : r.code)} aria-label={`History of ${r.label}`}>
                      History
                    </Button>
                  </Group>
                  {showing === r.code && <History row={r} />}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {changing && data && <ChangeDialog key={changing.code} row={changing} onClose={() => setChanging(null)} />}
    </Stack>
  );
}
