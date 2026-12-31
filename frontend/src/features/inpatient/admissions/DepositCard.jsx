// Deposit status on the admission page (Billing 3): the class minimum, what was deposited and one status, as the
// server read it. The cashier takes the deposit (Billing > Deposits); this card only shows it, and lets the admission
// desk ask the billing head for a waiver when a cash, non-emergency admission is short. Shown only when the server
// sent a deposit (ward screens never get one).
import { useState } from "react";
import { Badge, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { canAskForWaiver } from "@his/shared/contracts/inpatient";
import { Money } from "../../../shared/Money.jsx";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost } from "../inpatient.queries.js";
import { depositWords, admissionRefusalText } from "../words.js";
import { ReasonDialog } from "./ReasonDialog.jsx";

const STATUS_COLOR = Object.freeze({ MET: "green", SHORT: "red", NOT_NEEDED_EMERGENCY: "gray", NOT_NEEDED_PANEL: "gray", WAIVED: "green", WAIVER_PENDING: "orange" });

export function DepositCard({ admission, mayAskWaiver }) {
  const { deposit } = admission;
  const post = useAdmissionPost(admission.id);
  const attempt = useAttemptKey();
  const [asking, setAsking] = useState(false);
  if (!deposit) return null;
  const live = admission.status !== "CANCELLED";
  return (
    <Card withBorder aria-label="Deposit">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Deposit
        </Title>
        <Group gap="md">
          <Badge size="lg" variant="light" color={STATUS_COLOR[deposit.status] ?? "gray"}>
            {depositWords(deposit)}
          </Badge>
        </Group>
        <Group gap="xl">
          <div>
            <Text size="xs" c="dimmed">
              Minimum for this bed class
            </Text>
            <Money paise={deposit.minimumPaise} />
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Deposited
            </Text>
            <Money paise={deposit.depositedPaise} />
          </div>
        </Group>
        {deposit.waiver && (
          <Text size="sm">
            Waiver: {deposit.waiver.status === "PENDING" ? "waiting for the billing head" : deposit.waiver.status === "APPROVED" ? "approved" : "not approved"}. Reason: {deposit.waiver.reason}
          </Text>
        )}
        {live && deposit.status === "SHORT" && <Text size="sm">The cashier takes the deposit at Billing, Deposits.</Text>}
        {mayAskWaiver && live && canAskForWaiver(deposit.status) && (
          <Group>
            <Button size="xs" variant="default" onClick={() => setAsking(true)}>
              Ask for a deposit waiver
            </Button>
          </Group>
        )}
      </Stack>
      <ReasonDialog
        opened={asking}
        title="Ask for a deposit waiver?"
        description="The billing head decides. The waiver covers what is short when it is approved. Allotment waits until then, or until the deposit is paid."
        label="Why should the deposit be waived?"
        confirmLabel="Ask for a waiver"
        pending={post.isPending}
        error={post.isError ? admissionRefusalText(post.error) : null}
        onCancel={() => {
          setAsking(false);
          post.reset();
        }}
        onConfirm={(reason) =>
          post.mutate(
            { path: "deposit-waivers", body: { version: admission.version, reason }, idempotencyKey: attempt.keyFor({ version: admission.version, reason }) },
            {
              onSuccess: () => {
                attempt.renew();
                setAsking(false);
              },
            },
          )
        }
      />
    </Card>
  );
}
