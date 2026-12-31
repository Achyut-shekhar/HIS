// The Imaging card of a visit (slice 12, R8), on the consultation page and the visit
// page: each ordered imaging study with its status in words ("Booked for 18 Dec,
// 10:20 (CT scanner)"), the contrast status of a contrast study, and a released
// report with the impression first, then findings and technique, the accession
// number, Print report and Open images. A doctor never sees an unreleased report:
// a critical finding not yet released is shown on its own, without any text. The
// critical banner has Acknowledge for the ordering doctor.
//
// - Who sees it: users holding radiology.report.read (the doctor, radiology roles and
//   the medical superintendent) or radiology.status.read (the OPD nurse: status words
//   only). Anyone else gets no card and no request.
// - Open images appears when the server gives a PACS link (an https address it built
//   from the accession number); otherwise "Search the PACS for accession RD-...".
// - The card is read once per screen (the server logs an access); Reload reads it again.
// - Nothing is shown when the visit has no imaging study.
import { Alert, Anchor, Badge, Button, Card, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { describeError } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { fromUhidText } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { RadiologyReportSheet } from "../print/ReportSheet.jsx";
import { useAcknowledgeRadiologyCritical, useVisitImaging } from "../radiology.queries.js";
import { ReportBody } from "../report/ReportPage.jsx";
import { contrastWords, imagingStatusWords, radiologyRefusalText } from "../words.js";

const HW = Object.freeze({ hospitalWide: true });

// Mantine colours of the status words (a const map in this file: the contrast test reads it).
const IMAGING_STATUS_COLOR = Object.freeze({
  WAITING_FOR_PAYMENT: "orange",
  TO_BE_BOOKED: "gray",
  BOOKED: "blue",
  CHECKED_IN: "blue",
  IN_PROGRESS: "blue",
  DONE_REPORT_PENDING: "yellow",
  REPORT_READY: "green",
  AMENDED: "violet",
  CANCELLED: "red",
});

function CriticalBanner({ study }) {
  const ack = useAcknowledgeRadiologyCritical(study.critical.id);
  const { critical } = study;
  return (
    <Alert color="red" role="alert" title={`Critical finding: ${study.name}`}>
      <Stack gap="xs">
        <Text size="sm">
          {study.released ? "The radiologist marked this report as a critical finding." : "The radiologist has recorded a critical finding. The report is not released yet."}
          {critical.status === "overdue" ? " Nobody has been told yet: it is overdue." : ""}
        </Text>
        {critical.acknowledgeable && (
          <Group>
            <Button size="xs" color="red" loading={ack.isPending} onClick={() => ack.mutate()}>
              Acknowledge
            </Button>
            <Text size="xs" c="dimmed">
              Records you by name as the doctor who was told.
            </Text>
          </Group>
        )}
        {ack.isError && (
          <Text size="sm" c="red" role="alert">
            {radiologyRefusalText(ack.error)}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}

function StudyRow({ study, onPrint }) {
  const released = study.released;
  const banner = study.critical && study.critical.status !== "closed" ? <CriticalBanner study={study} /> : null;
  return (
    <Stack gap="xs" role="listitem" aria-label={study.name}>
      <Group justify="space-between" wrap="wrap" align="flex-start">
        <Text fw={600}>{study.name}</Text>
        <Group gap="xs">
          <Badge variant="light" color={IMAGING_STATUS_COLOR[study.status] ?? "gray"}>
            {imagingStatusWords(study)}
          </Badge>
          {released && (
            <Button size="xs" variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} onClick={() => onPrint(study.orderItemId)}>
              Print report
            </Button>
          )}
        </Group>
      </Group>
      {study.accession && (
        <Text size="xs" c="dimmed">
          Accession number <span className="his-mono">{study.accession}</span>
          {" · "}
          {study.pacsUrl ? (
            <Anchor href={study.pacsUrl} target="_blank" rel="noopener noreferrer" size="xs">
              Open images
            </Anchor>
          ) : (
            study.pacsSearchText
          )}
        </Text>
      )}
      {study.usesContrast && study.contrast && (
        <Text size="xs" c={study.contrast.status === "OK" ? "dimmed" : "orange.8"}>
          Contrast: {study.contrast.text || contrastWords(study.contrast.status)}
          {study.contrast.creatinine ? ` (creatinine ${study.contrast.creatinine.value} mg/dL, ${formatInstant(study.contrast.creatinine.at)}${study.contrast.creatinine.fromUhid ? `, ${fromUhidText(study.contrast.creatinine.fromUhid)}` : ""})` : ""}
        </Text>
      )}
      {banner}
      {!released && !banner && study.criticalPending && (
        <Alert color="red" role="alert" title={`Critical finding: ${study.name}`}>
          The radiologist has recorded a critical finding. The report is not released yet.
        </Alert>
      )}
      {released && (
        <Stack gap={4}>
          {released.amended && (
            <Alert color="violet" variant="light" role="status">
              Amended (version {released.versionNo}): {released.amendReason}. Earlier versions stay on record.
            </Alert>
          )}
          <ReportBody report={released} />
          <Text size="xs" c="dimmed">
            Released {formatInstant(released.releasedAt)} by {released.releasedBy?.fullName}.
          </Text>
        </Stack>
      )}
    </Stack>
  );
}

/** visitId: the OPD visit's id (radiology calls it encounterId). */
export function ImagingCard({ visitId }) {
  const { can } = useAuth();
  const allowed = can(RADIOLOGY_PERMISSIONS.reportRead, HW) || can(RADIOLOGY_PERMISSIONS.statusRead, HW);
  const query = useVisitImaging(visitId, { enabled: allowed });
  const { printing, print } = usePrint();
  if (!allowed) return null;
  const studies = query.data?.studies ?? [];
  if (query.isSuccess && studies.length === 0) return null;
  const printed = studies.find((s) => printing === `radiology-report-${s.orderItemId}`);
  return (
    <Card withBorder aria-label="Imaging">
      <Stack gap="md">
        <Group justify="space-between">
          <Title order={4} component="h3">
            Imaging
          </Title>
          <Button size="xs" variant="subtle" loading={query.isFetching && !query.isLoading} onClick={() => query.refetch()}>
            Reload
          </Button>
        </Group>
        {query.isLoading && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">
              Reading imaging studies...
            </Text>
          </Group>
        )}
        {query.isError && !query.data && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {studies.length > 0 && (
          <Stack gap="lg" role="list" aria-label="Imaging studies">
            {studies.map((s) => (
              <StudyRow key={s.orderItemId} study={s} onPrint={(id) => print(`radiology-report-${id}`)} />
            ))}
          </Stack>
        )}
      </Stack>
      {printed?.released && (
        <PrintRoot>
          <RadiologyReportSheet report={printed.released} />
        </PrintRoot>
      )}
    </Card>
  );
}
