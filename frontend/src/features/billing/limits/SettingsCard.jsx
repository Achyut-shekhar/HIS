// The billing settings card on Approval limits: how often the system makes an interim bill for a long stay (every N days of the stay, at 06:00; N from 2 to 30,
// default 7). Everyone who reads the page sees it; the billing head changes it (Save; asks for the password again). The number is validated with the shared
// schema; the version makes a stale save a plain "changed on another screen".
import { useState } from "react";
import { Alert, Button, Card, Group, NumberInput, Stack, Text, Title } from "@mantine/core";
import { INTERIM_DAYS_MAX, INTERIM_DAYS_MIN } from "@his/shared/billing-control-rules";
import { updateSettingsRequest } from "@his/shared/contracts/billing-controls";
import { formatInstant } from "../../../shared/when.js";
import { useBillingSettings, useUpdateSettings } from "./limits.queries.js";
import { settingsRefusalText } from "./words.js";

function Editor({ settings, saved, setSaved }) {
  const update = useUpdateSettings();
  const [days, setDays] = useState(settings.interimEveryDays);
  const [problem, setProblem] = useState(null);
  function submit(e) {
    e.preventDefault();
    if (update.isPending) return;
    const parsed = updateSettingsRequest.safeParse({ interimEveryDays: days, version: settings.version });
    if (!parsed.success) return setProblem(parsed.error.issues[0].message);
    setProblem(null);
    setSaved(false);
    update.mutate(parsed.data, { onSuccess: () => setSaved(true) });
  }
  return (
    <form noValidate onSubmit={submit}>
      <Stack gap="xs">
        <Group align="flex-end" gap="xs">
          <NumberInput label="Make an interim bill every (days of the stay)" min={INTERIM_DAYS_MIN} max={INTERIM_DAYS_MAX} allowDecimal={false} clampBehavior="none" w={260} value={days} error={problem} disabled={update.isPending} onChange={(v) => setDays(typeof v === "number" ? v : Number.NaN)} />
          <Button type="submit" loading={update.isPending}>
            Save
          </Button>
        </Group>
        {saved && (
          <Text size="sm" role="status">
            Saved.
          </Text>
        )}
        {update.error && (
          <Alert color="red" role="alert">
            {settingsRefusalText(update.error)}
          </Alert>
        )}
      </Stack>
    </form>
  );
}

export function SettingsCard({ canChange }) {
  // Kept here, not in the Editor: a saved setting changes its version, which remounts the Editor, and "Saved." must outlive that.
  const [saved, setSaved] = useState(false);
  const query = useBillingSettings();
  const settings = query.data?.settings;
  return (
    <Card withBorder aria-label="Billing settings">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Interim bills of long stays
        </Title>
        {!settings && (
          <Text size="sm" c="dimmed">
            {query.error ? "The setting could not be read." : "Reading the setting..."}
          </Text>
        )}
        {settings && (
          <>
            <Text size="sm">
              The system makes an interim bill every {settings.interimEveryDays} days of the stay, at 06:00. Interim bills only show what has been charged so far.
            </Text>
            {settings.changedBy && settings.changedAt && (
              <Text size="xs" c="dimmed">
                Last changed {formatInstant(settings.changedAt)} by {settings.changedBy.fullName}.
              </Text>
            )}
            {canChange && <Editor key={settings.version} settings={settings} saved={saved} setSaved={setSaved} />}
          </>
        )}
      </Stack>
    </Card>
  );
}
