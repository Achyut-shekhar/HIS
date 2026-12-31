// Consultation screen for a visit's assigned doctor (/opd/visits/:visitId/consultation).
// ConsultationScreen is also the emergency case page's clinical part (slice 14): it is handed the case as a
// visit-shaped object (`visit`), whether the viewer is the case's current doctor (`mine`) and the priority orders
// start with, and with `embedded` leaves out the header and patient banner the case page already shows. An emergency
// case has no token, no call-in and no OPD outcome (its disposition replaces it), so those parts are left out.
// Shows patient banner, latest vitals, persistent allergies + Mark reviewed,
// editable draft sections + ICD-10 diagnosis picker, immutable signed versions,
// amendments with reason, and Finish visit once signed.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Alert, Badge, Button, Card, Divider, Group, Loader, Radio, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { MAX_DIAGNOSES } from "@his/shared/contracts/clinical";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { AllergiesPanel, PatientBanner, usePatientAllergies } from "../../patients/index.js";
import { useFinishVisit, useVisit } from "../opd.queries.js";
import { VitalsSetView } from "../vitals/parts.jsx";
import { useVisitVitals } from "../vitals/vitals.queries.js";
import { CLINICAL_PROBLEM, NOTE_CONFLICT_RELOADED, clinicalRefusalText } from "../words.js";
import { LabResultsCard } from "../../lab/index.js";
import { ImagingCard } from "../../radiology/index.js";
import { OrdersPanel } from "../orders/OrdersPanel.jsx";
import { PrescriptionPanel } from "../prescriptions/PrescriptionPanel.jsx";
import { OutcomePanel } from "../outcome/OutcomePanel.jsx";
import { RECORD_OUTCOME_FIRST } from "../outcome/outcome-words.js";
import { OPD_PERMISSIONS } from "../permissions.js";
import { AllergyReviewRow } from "./AllergyReviewRow.jsx";
import { SignedNote } from "./SignedNote.jsx";
import { useAllergyReview, useAmendNote, useDiagnosisSearch, useSaveDraft, useSignNote, useVisitNote } from "./consultation.queries.js";
import {
  NOTE_LIMITS,
  NOTE_SECTIONS,
  addDiagnosis,
  draftBody,
  editorFrom,
  isDirty,
  makePrincipal,
  noteErrors,
  removeDiagnosis,
  setQualifier,
  signingNeeds,
} from "./note-form.js";

// Only a conflict on Save draft keeps the doctor's typed text; on Sign or Amend the note is read again.
function noteRefusalText(err, { keptText = false } = {}) {
  if (!err) return null;
  if (err.code === PROBLEM.NOTE_NOT_SIGNED) return "Write and sign the consultation note before finishing the visit.";
  if (err.code === CLINICAL_PROBLEM.OUTCOME_REQUIRED) return RECORD_OUTCOME_FIRST;
  if (err.code === PROBLEM.CONFLICT && !keptText) return NOTE_CONFLICT_RELOADED;
  return clinicalRefusalText(err, "note");
}

function DiagnosisPicker({ diagnoses, onAdd, disabled }) {
  const [query, setQuery] = useState("");
  const search = useDiagnosisSearch();
  const [results, setResults] = useState([]);
  const addedCodes = useMemo(() => new Set(diagnoses.map((d) => d.code)), [diagnoses]);
  const full = diagnoses.length >= MAX_DIAGNOSES;

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      search.mutate(trimmed, {
        onSuccess: (codes) => setResults(Array.isArray(codes) ? codes : codes?.codes ?? []),
      });
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <Stack gap="xs">
      <TextInput
        label="Search ICD-10 diagnoses"
        placeholder="Type code or diagnosis (for example J06 or fever)"
        autoComplete="off"
        value={query}
        disabled={disabled || full}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {full && (
        <Text size="xs" c="dimmed">
          Up to {MAX_DIAGNOSES} diagnoses per consultation note. Remove one to add another.
        </Text>
      )}
      {search.isPending && (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="xs" c="dimmed">
            Searching ICD-10 list...
          </Text>
        </Group>
      )}
      {results.length > 0 && !full && (
        <Stack gap={4} role="list" aria-label="ICD-10 search results">
          {results.map((item) => {
            const added = addedCodes.has(item.code);
            return (
              <Group key={item.code} justify="space-between" wrap="nowrap" role="listitem">
                <Text size="sm">
                  <strong>{item.code}</strong> — {item.title}
                </Text>
                <Button
                  size="xs"
                  variant="light"
                  disabled={disabled || added}
                  onClick={() => {
                    onAdd(item);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  {added ? "Added" : "Add"}
                </Button>
              </Group>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}

export function ConsultationPage() {
  const { visitId } = useParams();
  return <ConsultationScreen visitId={visitId} />;
}

/**
 * visit: a visit-shaped object, when the visit is not read from /opd/visits/:id (the emergency case). mine: whether
 * the viewer is the one doctor who writes (default: what the note answer says). onRefresh: read the given visit again.
 * onNoteChanged: called after a note is signed or reopened for amendment (the emergency case reads its noteSigned again).
 */
export function ConsultationScreen({ visitId, visit: given = null, mine: givenMine = null, orderPriority = "ROUTINE", embedded = false, onRefresh = null, onNoteChanged = null }) {
  const validId = isUuid(visitId);
  const { can } = useAuth();
  const canReadVitals = can("opd.vitals.read", { hospitalWide: true }) || can("opd.vitals.record", { hospitalWide: true });
  const canRecordVitals = can("opd.vitals.record", { hospitalWide: true });
  const canReadAllergies = can("patients.allergy.read", { hospitalWide: true });
  const canPlaceOrders = can(OPD_PERMISSIONS.orderPlace);
  const canReadOrders = canPlaceOrders || can(OPD_PERMISSIONS.orderRead, { hospitalWide: true });
  const canWritePrescription = can(OPD_PERMISSIONS.prescriptionWrite);
  const canReadPrescriptions = canWritePrescription || can(OPD_PERMISSIONS.prescriptionRead, { hospitalWide: true });
  const canWriteOutcome = can(OPD_PERMISSIONS.outcomeWrite);
  const canReadOutcome = canWriteOutcome || can(OPD_PERMISSIONS.outcomeRead, { hospitalWide: true });

  const visitQuery = useVisit(visitId, { enabled: validId && !given });
  const visit = given ?? visitQuery.data;
  const noteQuery = useVisitNote(visitId, { enabled: validId && Boolean(visit) });
  const vitalsQuery = useVisitVitals(visitId, { enabled: validId && Boolean(visit) && canReadVitals });
  const allergiesQuery = usePatientAllergies(visit?.patient?.id, { visitId: visit?.id, enabled: Boolean(visit?.patient?.id) && canReadAllergies });

  const saveDraft = useSaveDraft(visitId);
  const signNote = useSignNote(visitId);
  const amendNote = useAmendNote(visitId);
  const finishVisit = useFinishVisit();
  const reviewAllergies = useAllergyReview(visitId, visit?.patient?.id);

  const reviewAttemptRef = useRef(newAttemptKey());
  const syncedVersionRef = useRef(null);
  const keepTypedRef = useRef(false);
  const [values, setValues] = useState(() => editorFrom(null));
  const [showErrors, setShowErrors] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [amendDialogOpen, setAmendDialogOpen] = useState(false);
  const [amendReason, setAmendReason] = useState("");
  const [amendReasonErr, setAmendReasonErr] = useState(null);

  const note = noteQuery.data?.note ?? null;
  const mine = givenMine ?? Boolean(noteQuery.data?.mine);
  const refreshVisit = () => (given ? onRefresh?.() : visitQuery.refetch());
  const noteVersionKey = note ? `${note.version}:${note.status}:${note.currentVersion}` : "none";

  useEffect(() => {
    if (!visit || !noteQuery.isSuccess) return;
    if (syncedVersionRef.current !== noteVersionKey) {
      syncedVersionRef.current = noteVersionKey;
      // After a save conflict the doctor's typed text is kept; only the version moves on.
      if (keepTypedRef.current) return;
      setValues(editorFrom(note));
      setShowErrors(false);
    }
  }, [visit, noteQuery.isSuccess, noteVersionKey, note]);

  useEffect(() => {
    reviewAttemptRef.current = newAttemptKey();
  }, [allergiesQuery.data?.listDigest]);

  if (!validId) {
    return (
      <Stack>
        <PageHeader title="Consultation" parents={[{ label: "My queue", to: "/opd/queue" }]} />
        <Alert color="gray" role="status">
          There is no visit at this address. Open one from your queue.
        </Alert>
      </Stack>
    );
  }

  if (visitQuery.isLoading || (visit && noteQuery.isLoading)) {
    return (
      <Stack>
        {!embedded && <PageHeader title="Consultation" parents={[{ label: "My queue", to: "/opd/queue" }]} />}
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            Opening consultation...
          </Text>
        </Group>
      </Stack>
    );
  }

  if (visitQuery.isError || !visit) {
    const notFound = visitQuery.error?.status === 404;
    return (
      <Stack>
        <PageHeader title="Consultation" parents={[{ label: "My queue", to: "/opd/queue" }]} />
        <Alert color={notFound ? "gray" : "red"} role="alert">
          {notFound ? "Visit not found. It may belong to another department or patient." : describeError(visitQuery.error)?.message ?? "Could not load this visit."}
        </Alert>
        {!notFound && (
          <Group>
            <Button variant="light" onClick={() => visitQuery.refetch()}>
              Try again
            </Button>
          </Group>
        )}
      </Stack>
    );
  }

  const latestActiveVitals = vitalsQuery.data?.sets?.find((s) => s.status === "ACTIVE") ?? null;
  const allergyData = allergiesQuery.data ?? null;
  const currentReview = allergyData?.review ?? null;
  const isReviewedForCurrentList = Boolean(
    allergyData && allergyData.state !== "UNKNOWN" && currentReview && currentReview.listDigest === allergyData.listDigest,
  );

  const isAmendment = Boolean(note && note.currentVersion > 0);
  const canEditStatus = isAmendment ? visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED" : visit.status === "IN_CONSULTATION";
  const isEditableDraft = mine && canEditStatus && (!note || note.status === "DRAFT");
  const dirty = !note?.draft || isDirty(values, note.draft);
  const formErrors = showErrors ? noteErrors(values) : {};
  const readinessReasons = signingNeeds(values, { reviewed: isReviewedForCurrentList });

  function updateSection(key, text) {
    setSavedNotice(false);
    setValues((prev) => ({ ...prev, [key]: text }));
  }

  function handleSaveDraft(onSaved) {
    setShowErrors(true);
    setSavedNotice(false);
    const errs = noteErrors(values);
    if (Object.keys(errs).length > 0) return;
    const body = draftBody(values, note?.version ?? 0);
    saveDraft.mutate(
      { body },
      {
        onSuccess: (answer) => {
          const saved = answer?.note ?? answer;
          keepTypedRef.current = false;
          if (saved) syncedVersionRef.current = `${saved.version}:${saved.status}:${saved.currentVersion}`;
          setSavedNotice(true);
          onSaved?.(saved);
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT) {
            keepTypedRef.current = true;
            noteQuery.refetch();
            refreshVisit();
          }
        },
      },
    );
  }

  function performSign(targetVersion, reason = null) {
    const payload = reason ? { version: targetVersion, amendmentReason: reason } : { version: targetVersion };
    signNote.mutate(payload, {
      onSuccess: () => {
        setAmendDialogOpen(false);
        setAmendReason("");
        setAmendReasonErr(null);
        setSavedNotice(false);
        onNoteChanged?.();
      },
      onError: (err) => {
        if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE) {
          noteQuery.refetch();
          refreshVisit();
        }
      },
    });
  }

  function handleSignClick() {
    setShowErrors(true);
    const errs = noteErrors(values);
    if (Object.keys(errs).length > 0) return;
    if (isAmendment) {
      setAmendReason("");
      setAmendReasonErr(null);
      signNote.reset();
      setAmendDialogOpen(true);
      return;
    }
    if (!note || dirty) {
      handleSaveDraft((saved) => performSign(saved.version, null));
    } else {
      performSign(note.version, null);
    }
  }

  function handleConfirmAmendSign() {
    const trimmed = amendReason.trim();
    if (!trimmed) {
      setAmendReasonErr("Say why the note is amended before signing.");
      return;
    }
    setAmendReasonErr(null);
    if (dirty) {
      handleSaveDraft((saved) => performSign(saved.version, trimmed));
    } else {
      performSign(note.version, trimmed);
    }
  }

  function handleMarkReviewed() {
    if (!allergyData?.listDigest) return;
    reviewAllergies.mutate(
      { listDigest: allergyData.listDigest, idempotencyKey: reviewAttemptRef.current },
      {
        onSuccess: () => {
          reviewAttemptRef.current = newAttemptKey();
        },
        onError: (err) => {
          if (err.code === PROBLEM.ALLERGIES_CHANGED || err.code === PROBLEM.ALLERGIES_NOT_RECORDED) {
            allergiesQuery.refetch();
          }
        },
      },
    );
  }

  function handleFinishVisit() {
    finishVisit.mutate(
      { id: visit.id, version: visit.version },
      {
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE) {
            refreshVisit();
            noteQuery.refetch();
          }
        },
      },
    );
  }

  const busy = saveDraft.isPending || signNote.isPending || amendNote.isPending || finishVisit.isPending;
  const serverFieldErrs = saveDraft.error?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(saveDraft.error) : {};
  const bannerError =
    (saveDraft.isError && saveDraft.error?.code !== PROBLEM.VALIDATION_FAILED && noteRefusalText(saveDraft.error, { keptText: true })) ||
    (signNote.isError && !amendDialogOpen && noteRefusalText(signNote.error)) ||
    (amendNote.isError && noteRefusalText(amendNote.error)) ||
    (finishVisit.isError && noteRefusalText(finishVisit.error)) ||
    null;

  return (
    <Stack gap="md">
      {!embedded && (
        <>
        <PageHeader
          title="Consultation"
          parents={[
            { label: "My queue", to: "/opd/queue" },
            { label: "OPD visit", to: `/opd/visits/${visit.id}` },
          ]}
          action={
            <Group gap="xs">
              {visit.token && (
                <Badge size="lg" variant="light">
                  Token {visit.token.no}
                </Badge>
              )}
              <Badge color={visit.status === "IN_CONSULTATION" ? "blue" : "gray"} variant="light">
                {visit.status === "COMPLETED" ? "Finished" : visit.status === "IN_CONSULTATION" ? "With you" : visit.status}
              </Badge>
              {mine && !given && visit.status === "IN_CONSULTATION" && (
                <Button color="dark" loading={finishVisit.isPending} disabled={busy} onClick={handleFinishVisit}>
                  Finish visit
                </Button>
              )}
            </Group>
          }
        >
          <Text size="sm" c="dimmed">
            {visit.department?.name} · {visit.doctor?.fullName} · {visit.service?.name}
          </Text>
        </PageHeader>

        <PatientBanner patient={visit.patient} today={visit.serviceDate} visitId={visit.id} />
        </>
      )}

      {bannerError && (
        <Alert color="red" role="alert">
          {bannerError}
        </Alert>
      )}

      {noteQuery.isSuccess && !mine && (
        <Alert color="blue" role="status">
          Only {visit.doctor?.fullName ?? "the doctor who took this case"} can write or amend this visit&apos;s consultation note. You can review the signed record below.
        </Alert>
      )}

      {mine && !given && visit.status === "WAITING" && (
        <Alert color="yellow" role="status">
          Call this patient in from <Link to="/opd/queue">My queue</Link> before writing the consultation note.
        </Alert>
      )}

      {/* Vitals snapshot */}
      {canReadVitals && (
        <Card withBorder aria-label="Vitals">
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap">
              <Title order={4} component="h3">
                Vitals
              </Title>
              <Group gap="xs">
                {!given && (
                  <Button component={Link} to={`/opd/visits/${visit.id}`} variant="subtle" size="xs">
                    Visit record
                  </Button>
                )}
                {!given && canRecordVitals && (visit.status === "WAITING" || visit.status === "IN_CONSULTATION") && (
                  <Button component={Link} to={`/opd/visits/${visit.id}/vitals`} variant="light" size="xs">
                    Record vitals
                  </Button>
                )}
              </Group>
            </Group>
            {vitalsQuery.isLoading ? (
              <Text size="sm" c="dimmed">
                Reading vitals...
              </Text>
            ) : latestActiveVitals ? (
              <VitalsSetView set={latestActiveVitals} />
            ) : (
              <Text size="sm" c="dimmed">
                No vitals recorded for this visit yet.
              </Text>
            )}
          </Stack>
        </Card>
      )}

      {/* Allergies and visit allergy review */}
      {canReadAllergies && (
        <AllergiesPanel
          patientId={visit.patient.id}
          visitId={visit.id}
          review={
            mine && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED") ? (
              <AllergyReviewRow
                allergyData={allergyData}
                reviewAllergies={reviewAllergies}
                errorText={reviewAllergies.isError ? noteRefusalText(reviewAllergies.error) : null}
                onMarkReviewed={handleMarkReviewed}
              />
            ) : null
          }
        />
      )}

      {/* Orders: the visit's own doctor orders while the patient is with them */}
      {canReadOrders && noteQuery.isSuccess && (
        <OrdersPanel visit={visit} canOrder={canPlaceOrders && mine && visit.status === "IN_CONSULTATION"} reviewed={isReviewedForCurrentList} defaultPriority={orderPriority} />
      )}

      {/* Lab results: status in words for each ordered test, released values, critical banner (slice 11) */}
      {canReadOrders && noteQuery.isSuccess && <LabResultsCard visitId={visit.id} />}
      {canReadOrders && noteQuery.isSuccess && <ImagingCard visitId={visit.id} />}

      {/* Prescription: the visit's own doctor prescribes while the patient is with them */}
      {canReadPrescriptions && noteQuery.isSuccess && (
        <PrescriptionPanel
          visit={visit}
          canPrescribe={canWritePrescription && mine && visit.status === "IN_CONSULTATION"}
          canCancel={canWritePrescription && mine && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED")}
          reviewed={isReviewedForCurrentList}
        />
      )}

      {/* Outcome: the visit's own doctor records how the visit ends; finishing needs it */}
      {canReadOutcome && noteQuery.isSuccess && !given && (
        <OutcomePanel visit={visit} canEdit={canWriteOutcome && mine && visit.status === "IN_CONSULTATION"} note={note} />
      )}

      {/* Signed versions (latest + history) */}
      {note && note.versions?.length > 0 && (
        <Stack gap="sm">
          <SignedNote note={note} />
          {mine && note.status === "SIGNED" && (visit.status === "IN_CONSULTATION" || visit.status === "COMPLETED") && (
            <Group>
              <Button
                variant="light"
                loading={amendNote.isPending}
                disabled={busy}
                onClick={() =>
                  amendNote.mutate(
                    { version: note.version },
                    {
                      onSuccess: () => onNoteChanged?.(),
                      onError: (err) => {
                        if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE) {
                          noteQuery.refetch();
                          refreshVisit();
                        }
                      },
                    },
                  )
                }
              >
                Amend note
              </Button>
            </Group>
          )}
        </Stack>
      )}

      {/* Draft editor */}
      {isEditableDraft && (
        <Card withBorder aria-label="Consultation note draft">
          <Stack gap="md">
            <Group justify="space-between" wrap="wrap">
              <Title order={4} component="h3">
                {isAmendment ? `Amending note (version ${note.currentVersion + 1})` : "Consultation note"}
              </Title>
              <Group gap="xs">
                {note?.status === "DRAFT" && !dirty && (
                  <Badge color="blue" variant="light">
                    Draft saved
                  </Badge>
                )}
                {savedNotice && !dirty && (
                  <Text size="xs" c="teal.9" role="status">
                    Saved
                  </Text>
                )}
              </Group>
            </Group>

            {NOTE_SECTIONS.map(({ field, label, max }) => (
              <Textarea
                key={field}
                label={label}
                name={field}
                minRows={field === "complaints" || field === "examination" ? 3 : 2}
                autosize
                maxLength={max}
                value={values[field] ?? ""}
                error={formErrors[field] ?? serverFieldErrs[field]}
                disabled={busy}
                onChange={(e) => updateSection(field, e.currentTarget.value)}
              />
            ))}

            <Divider label="Diagnoses (ICD-10)" labelPosition="left" />

            <DiagnosisPicker
              diagnoses={values.diagnoses}
              disabled={busy}
              onAdd={(item) => {
                setSavedNotice(false);
                setValues((prev) => ({ ...prev, diagnoses: addDiagnosis(prev.diagnoses, item) }));
              }}
            />

            {serverFieldErrs.diagnoses && (
              <Alert color="red" role="alert">
                {serverFieldErrs.diagnoses}
              </Alert>
            )}

            {values.diagnoses.length > 0 ? (
              <Stack gap="xs" role="list" aria-label="Selected diagnoses">
                {values.diagnoses.map((d) => (
                  <Card key={d.code} withBorder padding="sm" role="listitem">
                    <Stack gap="xs">
                      <Group justify="space-between" align="flex-start" wrap="wrap">
                        <Text size="sm" fw={600}>
                          {d.code}
                          {d.title ? ` — ${d.title}` : ""}
                        </Text>
                        <Group gap="sm">
                          <Radio
                            label="Principal"
                            name={`principal-${d.code}`}
                            checked={d.isPrincipal === true}
                            disabled={busy}
                            onChange={() => {
                              setSavedNotice(false);
                              setValues((prev) => ({ ...prev, diagnoses: makePrincipal(prev.diagnoses, d.code) }));
                            }}
                          />
                          <Button
                            size="xs"
                            variant="subtle"
                            color="red"
                            disabled={busy}
                            onClick={() => {
                              setSavedNotice(false);
                              setValues((prev) => ({ ...prev, diagnoses: removeDiagnosis(prev.diagnoses, d.code) }));
                            }}
                          >
                            Remove
                          </Button>
                        </Group>
                      </Group>
                      <TextInput
                        label={`Qualifier for ${d.code}`}
                        placeholder="Optional clinical qualifier (for example suspected, mild, controlled)"
                        autoComplete="off"
                        maxLength={NOTE_LIMITS.qualifier}
                        value={d.qualifier ?? ""}
                        disabled={busy}
                        onChange={(e) => {
                          const { value } = e.currentTarget;
                          setSavedNotice(false);
                          setValues((prev) => ({ ...prev, diagnoses: setQualifier(prev.diagnoses, d.code, value) }));
                        }}
                      />
                    </Stack>
                  </Card>
                ))}
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">
                No diagnosis selected yet. Search the ICD-10 list above to add at least one and mark one as Principal.
              </Text>
            )}

            {readinessReasons.length > 0 && (
              <Alert color="gray" role="status" title="Before signing">
                <Stack gap={2}>
                  {readinessReasons.map((reason) => (
                    <Text key={reason.id} size="sm">
                      • {reason.words}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}

            <Group justify="flex-end" gap="sm">
              <Button variant="light" loading={saveDraft.isPending} disabled={busy} onClick={() => handleSaveDraft()}>
                Save draft
              </Button>
              <Button loading={signNote.isPending && !amendDialogOpen} disabled={busy} onClick={handleSignClick}>
                {isAmendment ? `Sign version ${note.currentVersion + 1}` : "Sign note"}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {!note && !isEditableDraft && noteQuery.isSuccess && (
        <Alert color="gray" role="status">
          No consultation note has been written for this visit yet.
        </Alert>
      )}

      <ConfirmDialog
        opened={amendDialogOpen}
        title="Sign amended consultation note?"
        confirmLabel={`Sign version ${(note?.currentVersion ?? 0) + 1}`}
        cancelLabel="Keep editing"
        pending={saveDraft.isPending || signNote.isPending}
        error={
          (saveDraft.isError && noteRefusalText(saveDraft.error, { keptText: true })) ||
          (signNote.isError && noteRefusalText(signNote.error)) ||
          null
        }
        onConfirm={handleConfirmAmendSign}
        onCancel={() => {
          if (saveDraft.isPending || signNote.isPending) return;
          signNote.reset();
          setAmendDialogOpen(false);
        }}
      >
        <Stack gap="sm">
          <Text size="sm">
            The previous signed version stays intact in the consultation record. Give the reason for this amendment.
          </Text>
          <Textarea
            label="Why is the note amended?"
            placeholder="Describe what changed and why"
            withAsterisk
            minRows={2}
            autosize
            maxLength={NOTE_LIMITS.amendmentReason}
            value={amendReason}
            error={amendReasonErr}
            disabled={saveDraft.isPending || signNote.isPending}
            onChange={(e) => {
              setAmendReason(e.currentTarget.value);
              if (amendReasonErr) setAmendReasonErr(null);
            }}
          />
        </Stack>
      </ConfirmDialog>
    </Stack>
  );
}
