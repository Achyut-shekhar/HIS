// The Triage card (emergency nurse): the category (Red, Yellow or Green, with the scale's name and its target
// minutes to a doctor), the chief complaint and the vitals (the same fields as Record vitals, each shown against the
// range in force as it is typed). Re-triage adds a new entry: the latest is the current category, and every earlier
// one stays listed. Everyone who may see the case sees the triage history.
// - One Idempotency-Key per attempt: Retry after a lost answer never triages twice.
// - The scale is Provisional until the hospital's clinicians approve it, and the card says so.
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Radio, Stack, Text, Textarea, Title } from "@mantine/core";
import { RETRYABLE, PROBLEM } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { fieldErrors } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { EMPTY_VITALS, ProvisionalBadge, useVisitVitals, VitalsFields } from "../../opd/index.js";
import { useTriage, useTriageScale } from "../emergency.queries.js";
import { CategoryBadge } from "../parts.jsx";
import { CATEGORY_NAME, edRefusalText, minutesWords } from "../words.js";
import { checkTriage, triageFormFor } from "./triage-form.js";

function History({ triage }) {
  if (triage.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        Not triaged yet.
      </Text>
    );
  }
  return (
    <Stack gap={4} role="list" aria-label="Triage history">
      {[...triage].reverse().map((t, i) => (
        <Group key={`${t.triagedAt}-${i}`} gap="xs" wrap="wrap" role="listitem">
          <CategoryBadge category={t.category} />
          {i === 0 && (
            <Badge variant="light" color="gray">
              Current
            </Badge>
          )}
          <Text size="sm">
            {t.chiefComplaint} · {formatInstant(t.triagedAt)} · {t.triagedBy?.fullName}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

function TriageForm({ kase: c, canReadVitals, onSaved }) {
  const scale = useTriageScale();
  const vitals = useVisitVitals(c.encounterId, { enabled: canReadVitals });
  const triage = useTriage(c.encounterId);
  const keyRef = useRef(newAttemptKey());
  const [values, setValues] = useState(() => triageFormFor(c));
  const [errors, setErrors] = useState({});
  const retriage = c.triage.length > 0;
  const categories = scale.data?.scale?.categories ?? [];
  const named = (cat) => categories.find((x) => x.category === cat);

  const change = (patch) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors({});
    keyRef.current = newAttemptKey(); // a different form is a different attempt
    triage.reset();
  };

  function send(body) {
    triage.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = newAttemptKey();
          setValues((v) => ({ ...v, vitals: EMPTY_VITALS }));
          onSaved();
        },
      },
    );
  }

  function submit() {
    if (triage.isPending) return;
    const { body, errors: found } = checkTriage(values, { version: c.version });
    setErrors(found ?? {});
    if (body) send(body);
  }

  const err = triage.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const serverErrors = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {};
  const shown = (f) => errors[f] ?? serverErrors[f] ?? serverErrors[`vitals.${f}`];
  const vitalsErrors = Object.fromEntries(Object.keys({ ...errors, ...serverErrors }).filter((k) => !["category", "chiefComplaint", "form", "vitals"].includes(k)).map((k) => [k.replace(/^vitals\./, ""), shown(k)]));

  return (
    <Stack gap="sm">
      <Radio.Group label="Category" name="category" withAsterisk value={values.category} error={shown("category")} onChange={(category) => change({ category })}>
        <Stack gap={6} mt={4}>
          {["RED", "YELLOW", "GREEN"].map((cat) => (
            <Radio
              key={cat}
              value={cat}
              label={`${CATEGORY_NAME[cat]}${named(cat) ? `: ${named(cat).name} (a doctor within ${minutesWords(named(cat).targetMinutes)})` : ""}`}
              disabled={triage.isPending}
            />
          ))}
        </Stack>
      </Radio.Group>
      {scale.data?.scale?.status === "PROVISIONAL" && (
        <Text size="xs" c="dimmed">
          Provisional: the hospital&apos;s clinicians have not approved the triage scale yet.
        </Text>
      )}
      <Textarea label="Chief complaint" name="chiefComplaint" withAsterisk minRows={2} autosize maxLength={500} value={values.chiefComplaint} error={shown("chiefComplaint")} disabled={triage.isPending} onChange={(e) => change({ chiefComplaint: e.currentTarget.value })} />
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          Vitals (optional)
        </Text>
        <ProvisionalBadge rangeSet={vitals.data?.rangeSet} />
      </Group>
      <VitalsFields
        values={values.vitals}
        errors={vitalsErrors}
        onSet={(field, value) => change({ vitals: { ...values.vitals, [field]: value } })}
        ranges={vitals.data?.ranges ?? {}}
        known={Boolean(vitals.data)}
        disabled={triage.isPending}
      />
      {(errors.vitals || errors.form) && (
        <Alert color="red" role="alert">
          {errors.vitals ?? errors.form}
        </Alert>
      )}
      {err && uncertain && (
        <Alert color="orange" title="Not sure this was saved" role="alert">
          <Group>
            <Text size="sm">The answer did not arrive. Retry will not triage twice.</Text>
            <Button size="xs" onClick={() => triage.variables && send(triage.variables.body)}>
              Retry
            </Button>
          </Group>
        </Alert>
      )}
      {err && !uncertain && !(err.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverErrors).length > 0) && (
        <Alert color="red" role="alert">
          {edRefusalText(err)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button loading={triage.isPending} onClick={submit}>
          {retriage ? "Save re-triage" : "Save triage"}
        </Button>
      </Group>
    </Stack>
  );
}

/** canRecord: the user may triage (ed.triage.record) and the case is open. canReadVitals: they may read the vitals ranges. */
export function TriageCard({ kase: c, canRecord, canReadVitals }) {
  const [reopened, setReopened] = useState(false);
  const open = c.triage.length === 0 || reopened;
  return (
    <Card withBorder aria-label="Triage">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Title order={4} component="h3">
            Triage
          </Title>
          {canRecord && c.triage.length > 0 && (
            <Button size="xs" variant="light" onClick={() => setReopened((o) => !o)}>
              {open ? "Close the form" : "Re-triage"}
            </Button>
          )}
        </Group>
        <History triage={c.triage} />
        {canRecord && open && <TriageForm key={c.triage.length} kase={c} canReadVitals={canReadVitals} onSaved={() => setReopened(false)} />}
      </Stack>
    </Card>
  );
}
