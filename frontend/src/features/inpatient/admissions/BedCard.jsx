// The bed side of an admission: the bed once allotted (and the day of stay), a reservation with Release, Choose a bed
// (opens the bed board for this admission), why allotment is not possible yet, the wristband (Print wristband, and a
// reprint with a reason), Undo allotment (allotted only) and Cancel admission (before the ward received the patient).
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../attempt.js";
import { useAdmissionPost, useReleaseReservation } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { WristbandSlip } from "../print/WristbandSlip.jsx";
import { admissionRefusalText, dayWords, wardTypeWords } from "../words.js";
import { ReasonDialog } from "./ReasonDialog.jsx";

const BLOCKER_WORDS = Object.freeze({
  CONSENT_REQUIRED: "A general consent must be recorded.",
  DEPOSIT_SHORT: "The deposit is short: the cashier takes it, or a waiver is approved.",
});

export function BedCard({ admission, mayManage }) {
  const post = useAdmissionPost(admission.id);
  const release = useReleaseReservation();
  const attempt = useAttemptKey();
  const { printing, print } = usePrint();
  const { can } = useAuth();
  // The ward checks the band, so the ward nurse prints and reprints it too (the server limits her to her own unit).
  const mayPrintBand = mayManage || can(INPATIENT_PERMISSIONS.wardCare);
  const [band, setBand] = useState(null);
  const [dialog, setDialog] = useState(null); // "reprint" | "undo" | "cancel" | null
  const { status, bed, reservation, wristband } = admission;
  const printed = wristband?.printedCount ?? 0;
  const error = post.isError ? admissionRefusalText(post.error) : null;

  function printBand(reason) {
    const body = reason ? { reason } : {};
    post.mutate(
      { path: "wristband-prints", body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          setDialog(null);
          setBand({ band: answer.band, reprint: answer.print?.kind === "REPRINT" });
          print("band");
        },
      },
    );
  }
  function close() {
    setDialog(null);
    post.reset();
  }

  return (
    <Card withBorder aria-label="Bed">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Bed
        </Title>
        {bed ? (
          <Stack gap={2}>
            <Group gap="xs">
              <Text fw={700} size="lg">
                {bed.code}
              </Text>
              <Badge variant="light">{bed.className}</Badge>
              <Text size="sm">{bed.unitName}</Text>
            </Group>
            <Text size="sm">
              In the bed since {formatInstant(bed.stayStartedAt)}. {dayWords(admission.dayOfStay)}.
            </Text>
          </Stack>
        ) : status === "CANCELLED" ? (
          <Text size="sm" c="dimmed">
            No bed: the admission was cancelled.
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            No bed yet. Requested: {wardTypeWords(admission.requestedWardType)}.
          </Text>
        )}
        {reservation && (
          <Group gap="xs">
            <Badge color="blue" variant="light">
              Reserved
            </Badge>
            <Text size="sm">
              {reservation.bed.code}, {reservation.bed.unitName}, until {formatInstant(reservation.expiresAt)}.
            </Text>
            {mayManage && (
              <Button size="compact-xs" variant="default" loading={release.isPending} onClick={() => release.mutate({ reservationId: reservation.id })}>
                Release
              </Button>
            )}
          </Group>
        )}
        {release.isError && (
          <Alert color="red" role="alert">
            {admissionRefusalText(release.error)}
          </Alert>
        )}
        {status === "STARTED" && admission.blockers?.length > 0 && (
          <Stack gap={2} aria-label="Before a bed can be allotted">
            <Text size="sm" fw={600}>
              Before a bed can be allotted:
            </Text>
            {admission.blockers.map((b) => (
              <Text key={b} size="sm" c="orange.9">
                {BLOCKER_WORDS[b] ?? b}
              </Text>
            ))}
          </Stack>
        )}
        {mayManage && status === "STARTED" && (
          <Group>
            <Button component={Link} to={`/inpatient/admissions/${admission.id}/choose-bed`} size="xs">
              Choose a bed
            </Button>
          </Group>
        )}
        {(status === "ALLOTTED" || status === "IN_WARD") && (
          <Group gap="xs" aria-label="Wristband">
            <Text size="sm">
              Wristband: {printed === 0 ? "not printed yet" : `printed ${printed} time${printed === 1 ? "" : "s"}, last ${formatInstant(wristband.lastPrintedAt)}`}.
            </Text>
            {mayPrintBand && (
              <Button size="xs" variant={printed === 0 ? "filled" : "default"} loading={post.isPending && dialog === null} onClick={() => (printed === 0 ? printBand(null) : setDialog("reprint"))}>
                {printed === 0 ? "Print wristband" : "Reprint wristband"}
              </Button>
            )}
          </Group>
        )}
        {error && dialog === null && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {mayManage && (status === "ALLOTTED" || status === "STARTED") && (
          <Group>
            {status === "ALLOTTED" && (
              <Button size="xs" variant="default" onClick={() => setDialog("undo")}>
                Undo allotment
              </Button>
            )}
            <Button size="xs" variant="default" color="red" onClick={() => setDialog("cancel")}>
              Cancel admission
            </Button>
          </Group>
        )}
      </Stack>
      <ReasonDialog
        opened={dialog === "reprint"}
        title="Reprint the wristband?"
        description="A wristband was printed before. A reprint is recorded with its reason."
        label="Why is it printed again?"
        placeholder="For example the band was torn"
        confirmLabel="Reprint"
        pending={post.isPending}
        error={error}
        onCancel={close}
        onConfirm={printBand}
      />
      <ReasonDialog
        opened={dialog === "undo"}
        title="Undo the allotment?"
        description="The bed is freed and the admission goes back to Started."
        label="Why is it undone?"
        placeholder="For example wrong bed"
        confirmLabel="Undo allotment"
        cancelLabel="Keep the bed"
        tone="danger"
        pending={post.isPending}
        error={error}
        onCancel={close}
        onConfirm={(reason) => post.mutate({ path: "allotment/undo", body: { version: admission.version, reason } }, { onSuccess: close })}
      />
      <ReasonDialog
        opened={dialog === "cancel"}
        title="Cancel this admission?"
        description="Any reservation or bed is freed and the request goes back to the waiting list. Deposits stay until the billing desk refunds them."
        label="Why is the admission cancelled?"
        confirmLabel="Cancel admission"
        cancelLabel="Keep the admission"
        tone="danger"
        pending={post.isPending}
        error={error}
        onCancel={close}
        onConfirm={(reason) => post.mutate({ path: "cancel", body: { version: admission.version, reason } }, { onSuccess: close })}
      />
      {printing === "band" && band && (
        <PrintRoot>
          <WristbandSlip band={band.band} reprint={band.reprint} />
        </PrintRoot>
      )}
    </Card>
  );
}
