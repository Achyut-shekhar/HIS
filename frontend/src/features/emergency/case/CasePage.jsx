// The Emergency case page (/ed/cases/:encounterId): everything about one emergency patient, in cards shown by what the
// user may do. Triage, Doctor (Take this case, Take over), the consultation (note, allergies, orders with Urgent as the
// starting priority, lab and imaging status, prescription: the same parts OPD uses), Medicines given, MLC, Dues,
// Disposition, Hand-over, and Identify patient for an unknown patient.
//
// After a hand-over the case is closed and frozen: every card shows what was recorded and offers nothing to change.
// The case is read once, and again after each write (every write answers with the case).
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { useParams } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ConsultationScreen, OPD_PERMISSIONS } from "../../opd/index.js";
import { PatientBanner } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { IdentifyPatientCard } from "../identify/IdentifyPatientCard.jsx";
import { useCase } from "../emergency.queries.js";
import { ED_PERMISSIONS } from "../permissions.js";
import { MlcBadge } from "../parts.jsx";
import { DispositionCard } from "./DispositionCard.jsx";
import { DoctorCard } from "./DoctorCard.jsx";
import { DuesCard } from "./DuesCard.jsx";
import { HandoverCard } from "./HandoverCard.jsx";
import { MedicationCard } from "./MedicationCard.jsx";
import { MlcCard } from "./MlcCard.jsx";
import { StatusCard } from "./StatusCard.jsx";
import { TriageCard } from "./TriageCard.jsx";

const BOARD = Object.freeze({ label: "Emergency board", to: "/ed/board" });

/** The case as the visit-shaped object the consultation parts read (an emergency case has no token and no OPD status). */
export function visitOf(c) {
  const status = c.state === "DISPOSED" || c.state === "HANDED_OVER" ? "COMPLETED" : c.state === "WITH_DOCTOR" ? "IN_CONSULTATION" : "WAITING";
  return {
    id: c.encounterId,
    visitNo: c.visitNo,
    version: c.version,
    status,
    serviceDate: hospitalDate(new Date(c.arrivedAt)),
    patient: c.patient,
    doctor: c.doctor,
    department: { name: "Emergency" },
    service: { name: "Emergency consultation" },
    token: null,
  };
}

export function CasePage() {
  const { encounterId } = useParams();
  const valid = isUuid(encounterId);
  const { can } = useAuth();
  const query = useCase(encounterId, { enabled: valid });
  const c = query.data?.case;

  if (!valid) {
    return (
      <Stack>
        <PageHeader title="Emergency case" parents={[BOARD]} />
        <Alert color="gray" role="status">
          There is no case at this address. Open one from the Emergency board.
        </Alert>
      </Stack>
    );
  }
  if (query.isLoading) {
    return (
      <Stack>
        <PageHeader title="Emergency case" parents={[BOARD]} />
        <Center mt="xl">
          <Loader />
        </Center>
      </Stack>
    );
  }
  if (query.isError || !c) {
    const notFound = query.error?.status === 404;
    return (
      <Stack>
        <PageHeader title="Emergency case" parents={[BOARD]} />
        <Alert color={notFound ? "gray" : "red"} role={notFound ? "status" : "alert"}>
          {notFound ? "Case not found. It may not be yours to open." : (describeError(query.error)?.message ?? "Could not load this case.")}
        </Alert>
        {!notFound && (
          <Group>
            <Button variant="light" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        )}
      </Stack>
    );
  }

  const closed = Boolean(c.departedAt);
  const canClinical = can(OPD_PERMISSIONS.noteRead) || can(OPD_PERMISSIONS.consultNote);
  const canReadVitals = can(OPD_PERMISSIONS.vitalsRead) || can(OPD_PERMISSIONS.vitalsRecord);
  return (
    <Stack gap="md" maw={1100}>
      <PageHeader
        title="Emergency case"
        parents={[BOARD]}
        action={
          <Button variant="default" loading={query.isFetching} onClick={() => query.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          {closed ? "Handed over: this case is closed." : "Open case."}
        </Text>
      </PageHeader>
      <PatientBanner patient={c.patient} visitId={c.encounterId}>
        {c.isMlc && <MlcBadge />}
      </PatientBanner>
      <StatusCard kase={c} />
      <IdentifyPatientCard patient={c.patient} onIdentified={() => query.refetch()} />
      {can(ED_PERMISSIONS.triageRecord) || c.triage.length > 0 ? <TriageCard kase={c} canRecord={can(ED_PERMISSIONS.triageRecord) && !closed && !c.disposition} canReadVitals={canReadVitals} /> : null}
      <DoctorCard kase={c} canTake={can(ED_PERMISSIONS.treatmentTake)} />
      {canClinical && (
        <ConsultationScreen
          embedded
          visitId={c.encounterId}
          visit={visitOf(c)}
          mine={c.youAreCurrentDoctor && !closed}
          orderPriority="URGENT"
          onRefresh={() => query.refetch()}
          onNoteChanged={() => query.refetch()}
        />
      )}
      <MedicationCard kase={c} canRecord={can(ED_PERMISSIONS.medicationRecord) && !closed} />
      <MlcCard kase={c} canWrite={can(ED_PERMISSIONS.mlcWrite)} />
      <DuesCard dues={c.dues} />
      <DispositionCard kase={c} canRecord={can(ED_PERMISSIONS.dispositionRecord) && !closed && c.youAreCurrentDoctor} />
      <HandoverCard kase={c} canRecord={can(ED_PERMISSIONS.handoverRecord)} />
    </Stack>
  );
}
