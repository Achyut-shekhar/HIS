// The imaging study form (slice 13), for two screens:
// - Set up (/radiology/study-setup/:serviceId/set-up): an active Radiology service with no setup. Choose the
//   modality (it never changes afterwards), the slot length, contrast, preparation and the report template.
// - Propose a new version (/radiology/study-setup/:serviceId/version): the same fields filled in from the
//   current version, with the modality shown and fixed. Sent unchanged (with a note) it approves a
//   provisional version as it is.
// A radiologist approves. Bookings keep the version they were made with.
import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { Link, useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/masters";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { StatusBadge } from "../../../shared/masters/parts.jsx";
import { STUDY_SETUP } from "../crumbs.js";
import { modalityWords } from "../words.js";
import { useCheckStudySetup, useProposeStudySetup, useStudySetup } from "./masters.queries.js";
import { formFrom, MODALITY_OPTIONS, studyCreate, studyVersion, TEMPLATE_FIELDS } from "./study-form.js";

export function StudyFormPage({ mode }) {
  const { serviceId } = useParams();
  const valid = serviceIdParams.safeParse({ serviceId }).success;
  const query = useStudySetup(valid ? serviceId : null);
  const study = query.data?.study;
  const definition = query.data?.definition ?? null;
  const creating = mode === "create";
  const title = creating ? "Set up" : "New version";
  const blocked = query.data && (creating ? definition || (study && study.state !== "NOT_SET_UP") : !definition);
  return (
    <Stack maw={900}>
      <PageHeader
        title={study ? `${creating ? "Set up" : "New version of"} ${study.name}` : creating ? "Set up a study" : "Propose a new version"}
        parents={[STUDY_SETUP, ...(study ? [{ label: study.name, to: `/radiology/study-setup/${study.serviceId}` }] : [])]}
        current={title}
      />
      {!valid && <Alert color="red">This is not a study. Go back to Study setup.</Alert>}
      {query.isLoading && <Text size="sm">Reading...</Text>}
      {query.isError && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {blocked && (
        <Alert color="orange" role="alert">
          {creating ? "This study already has a setup, or one waits for approval." : "This study has no setup yet: set it up first."}{" "}
          <Button component={Link} to={`/radiology/study-setup/${serviceId}`} size="xs" variant="light">
            Open it
          </Button>
        </Alert>
      )}
      {study && !blocked && <Form key={definition?.currentVersion?.version ?? 0} serviceId={study.serviceId} definition={definition} creating={creating} />}
    </Stack>
  );
}

export const StudyCreatePage = () => <StudyFormPage mode="create" />;
export const StudyVersionPage = () => <StudyFormPage mode="version" />;

function Form({ serviceId, definition, creating }) {
  const current = definition?.currentVersion ?? null;
  const [f, setF] = useState(() => formFrom(current));
  const [errors, setErrors] = useState({});
  const check = useCheckStudySetup();
  const propose = useProposeStudySetup();
  const change = useMemo(() => (creating ? studyCreate(serviceId, f) : studyVersion(definition, current.version, f)), [creating, serviceId, definition, current, f]);
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((p) => ({ ...p, [name]: value }));
  };
  return (
    <Stack gap="md">
      {!creating && (
        <Text size="sm">
          From version {current.version} <StatusBadge status={current.status} />. Modality: {modalityWords(definition.modality)} (never changes).
          {current.status === "PROVISIONAL" && " To approve this version as it is, change nothing and say so in the note."}
        </Text>
      )}
      {creating && <NativeSelect label="Modality" description="Never changes afterwards" data={MODALITY_OPTIONS} value={f.modality} error={errors.modality} onChange={set("modality")} />}
      <TextInput label="Slot length (minutes)" description="How long the machine is booked for one study" value={f.slotMinutes} error={errors.slotMinutes} inputMode="numeric" w={200} onChange={set("slotMinutes")} />
      <Checkbox
        label="Uses contrast"
        description="The radiographer is stopped at Start without a recent creatinine"
        checked={f.usesContrast}
        error={errors.usesContrast}
        onChange={(e) => {
          const { checked } = e.currentTarget;
          setF((p) => ({ ...p, usesContrast: checked }));
        }}
      />
      <Textarea label="Preparation" description="Optional: printed on the booking slip, for example fasting" value={f.preparation} error={errors.preparation} autosize minRows={2} maxLength={500} onChange={set("preparation")} />
      <Text size="sm" fw={600}>
        Report template
      </Text>
      <Text size="xs" c="dimmed">
        The radiologist sees these sections filled in when a report is opened, and edits them.
      </Text>
      {TEMPLATE_FIELDS.map((t) => (
        <Textarea key={t.name} label={t.label} value={f[t.name]} error={errors[t.name]} autosize minRows={t.rows} maxLength={t.max} onChange={set(t.name)} />
      ))}
      <ProposePanel
        change={change}
        check={check}
        propose={propose}
        defaultNote={!creating && current.status === "PROVISIONAL" ? "Approve as they are" : ""}
        submitLabel={creating ? "Send setup for approval" : "Send version for approval"}
        onFieldErrors={setErrors}
      />
    </Stack>
  );
}
