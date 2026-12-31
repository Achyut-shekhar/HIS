// The MLC card of the case page. What a user sees depends on who they are:
// - the case's current doctor (ed.mlc.write), while the case is open: Mark as MLC for a case that is not one; for one
//   that is, the current version and Update MLC details (a new version; nothing is overwritten);
// - an MLC reader (ed.mlc.read; the case answers with mlcId): the details, the latest version first. Every open of the
//   record is logged by the server, and the card says so;
// - everyone else: only "This is a medico-legal case", never a detail.
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { useMarkMlc, useMlc, useMlcVersion } from "../emergency.queries.js";
import { MlcVersionView } from "../mlc/MlcVersionView.jsx";
import { MlcFormDialog } from "./MlcForm.jsx";
import { mlcFormFrom } from "./mlc-form.js";

function MarkMlc({ kase: c }) {
  const [open, setOpen] = useState(false);
  const mark = useMarkMlc(c.encounterId);
  const keyRef = useRef(newAttemptKey());
  return (
    <>
      <Group>
        <Button color="grape" variant="light" onClick={() => { mark.reset(); setOpen(true); }}>
          Mark as MLC
        </Button>
        <Text size="sm" c="dimmed">
          A medico-legal case cannot be unmarked.
        </Text>
      </Group>
      {open && (
        <MlcFormDialog
          title="Mark as medico-legal case"
          submitLabel="Mark as MLC"
          note="This case becomes a medico-legal case. The details are seen only by the doctor of the case and the people who read medico-legal records, and every open is logged."
          pending={mark.isPending}
          error={mark.error}
          onClose={() => setOpen(false)}
          onSubmit={(details) => mark.mutate({ body: { details }, idempotencyKey: keyRef.current }, { onSuccess: () => { keyRef.current = newAttemptKey(); setOpen(false); } })}
        />
      )}
    </>
  );
}

/** The record itself, for a reader or the writer; the doctor of an open case may also add a version. */
export function MlcRecord({ mlcId, canWriteHere = false }) {
  const query = useMlc(mlcId);
  const version = useMlcVersion(mlcId);
  const versionKey = useRef(newAttemptKey());
  const [open, setOpen] = useState(false);
  const mlc = query.data?.mlc;
  if (query.isLoading) {
    return (
      <Group gap="sm">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">
          Opening the medico-legal record...
        </Text>
      </Group>
    );
  }
  if (query.isError || !mlc) {
    return (
      <Alert color="red" role="alert">
        <Group justify="space-between">
          <Text size="sm">{describeError(query.error).message}</Text>
          <Button size="xs" onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  }
  const latest = mlc.versions[mlc.versions.length - 1];
  return (
    <Stack gap="sm">
      <Group gap="xs">
        <Badge color="violet" variant="filled" size="lg" tt="none">
          {mlc.mlcNo}
        </Badge>
        <Text size="xs" c="dimmed">
          Opening this record is logged: who, which record, when.
        </Text>
      </Group>
      <MlcVersionView versions={[...mlc.versions].reverse()} />
      {canWriteHere && mlc.canWrite && latest && (
        <Group>
          <Button variant="light" color="grape" onClick={() => { version.reset(); setOpen(true); }}>
            Update MLC details
          </Button>
          <Text size="sm" c="dimmed">
            A new version is added; the earlier versions stay.
          </Text>
        </Group>
      )}
      {open && latest && (
        <MlcFormDialog
          title="Update MLC details"
          submitLabel="Save a new version"
          initial={mlcFormFrom(latest)}
          note={`This becomes version ${latest.versionNo + 1}. Version ${latest.versionNo} stays in the record.`}
          pending={version.isPending}
          error={version.error}
          onClose={() => setOpen(false)}
          onSubmit={(details) => version.mutate({ body: { basedOnVersionNo: mlc.latestVersionNo, details }, idempotencyKey: versionKey.current }, { onSuccess: () => { versionKey.current = newAttemptKey(); setOpen(false); } })}
        />
      )}
    </Stack>
  );
}

/** canWrite: the user holds ed.mlc.write. */
export function MlcCard({ kase: c, canWrite }) {
  const closed = Boolean(c.departedAt);
  const writer = canWrite && c.youAreCurrentDoctor && !closed;
  if (!c.isMlc && !writer) return null;
  return (
    <Card withBorder aria-label="Medico-legal">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Medico-legal case
        </Title>
        {!c.isMlc && <MarkMlc kase={c} />}
        {c.isMlc && c.mlcId && <MlcRecord mlcId={c.mlcId} canWriteHere={writer} />}
        {c.isMlc && !c.mlcId && (
          <Text size="sm" role="status">
            This is a medico-legal case.
          </Text>
        )}
      </Stack>
    </Card>
  );
}
