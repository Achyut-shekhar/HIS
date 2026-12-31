// Security (/account/security), from the user menu, for every login: whether
// two-step login is on, how many recovery codes are left, and "New recovery
// codes" (the old ones stop working; it needs the password confirmed, D6).
// A login without two-step login can set it up from here.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, Modal, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useMfaStatus, useNewRecoveryCodes } from "./mfa.queries.js";
import { notConfirmed } from "./reauth.js";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog.jsx";

export function SecurityPage() {
  const status = useMfaStatus();
  const regenerate = useNewRecoveryCodes();
  const [asking, setAsking] = useState(false);
  const mfa = status.data;
  const codes = regenerate.data?.recoveryCodes ?? null;

  function makeNew() {
    setAsking(false);
    regenerate.mutate();
  }

  const error = regenerate.error;
  const errorText = error ? (notConfirmed(error) ? "No new codes were made: your password was not confirmed." : describeError(error).message) : null;

  return (
    <Stack maw={720}>
      <PageHeader title="Security">
        <Text c="dimmed" size="sm">
          How you prove it is you when you log in.
        </Text>
      </PageHeader>
      <Card withBorder>
        <Stack gap="sm">
          <Group gap="sm">
            <Title order={3} size="h4">
              Two-step login
            </Title>
            {mfa && (
              <Badge color={mfa.enrolled ? "green" : "gray"} variant="light">
                {mfa.enrolled ? "On" : "Off"}
              </Badge>
            )}
          </Group>
          {status.isPending && <Loader size="sm" />}
          {status.error && (
            <Alert color="red" role="alert">
              <Stack gap="xs">
                <Text size="sm">{describeError(status.error).message}</Text>
                <Group>
                  <Button size="xs" onClick={() => status.refetch()}>
                    Try again
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {mfa?.enrolled && (
            <>
              <Text size="sm">After your password, you enter the 6-digit code from the authenticator app on your phone.</Text>
              <Text size="sm">
                Recovery codes left: <strong>{mfa.recoveryCodesLeft ?? "unknown"}</strong>. Each one lets you log in once without your phone.
              </Text>
              {errorText && (
                <Alert color="red" role="alert">
                  {errorText}
                </Alert>
              )}
              <Group>
                <Button variant="default" onClick={() => setAsking(true)} loading={regenerate.isPending}>
                  New recovery codes
                </Button>
              </Group>
            </>
          )}
          {mfa && !mfa.enrolled && (
            <>
              <Text size="sm">
                {mfa.required
                  ? "Your work needs two-step login. Set it up now."
                  : "Two-step login is not needed for your work, but it makes your login much harder to misuse."}
              </Text>
              <Group>
                <Button component={Link} to="/account/two-step">
                  Set up two-step login
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Card>

      <Modal
        opened={asking}
        onClose={() => setAsking(false)}
        title={
          <Title order={4} component="span">
            Make new recovery codes?
          </Title>
        }
      >
        <Stack>
          <Text size="sm">Your old recovery codes stop working at once. You will see the new ones once, to print or copy.</Text>
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button onClick={makeNew}>Make new codes</Button>
          </Group>
        </Stack>
      </Modal>
      <RecoveryCodesDialog opened={Boolean(codes)} codes={codes} onDone={() => regenerate.reset()} />
    </Stack>
  );
}
