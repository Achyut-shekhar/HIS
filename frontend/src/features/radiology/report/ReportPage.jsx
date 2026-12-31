// A radiology report (/radiology/studies/:bookingId/report, with ?version=N for an
// earlier version): the impression first, then findings and technique, who
// released it, the amendment reason, every version, and Print report. Opening a
// report is recorded with the reader's name (the server writes an access event), so
// it is read once per screen. The version number in the address is not patient data.
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { formatUhid } from "@his/shared/uhid";
import { Link, useParams, useSearchParams } from "react-router";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { RADIOLOGY_REPORTING } from "../crumbs.js";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { RadiologyReportSheet } from "../print/ReportSheet.jsx";
import { useRadiologyReport } from "../radiology.queries.js";
import { modalityWords, radiologyRefusalText } from "../words.js";

const parseVersion = (raw) => (/^[1-9]\d{0,3}$/.test(raw ?? "") ? Number(raw) : undefined);

/** The report's text sections in reading order: impression first. */
export function ReportBody({ report }) {
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text size="sm" fw={700}>
          Impression
        </Text>
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {report.impression}
        </Text>
      </Stack>
      <Stack gap={2}>
        <Text size="sm" fw={700}>
          Findings
        </Text>
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {report.findings}
        </Text>
      </Stack>
      <Stack gap={2}>
        <Text size="sm" fw={700}>
          Technique
        </Text>
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {report.technique}
        </Text>
      </Stack>
    </Stack>
  );
}

export function ReportPage() {
  const { bookingId } = useParams();
  const [search] = useSearchParams();
  const version = parseVersion(search.get("version"));
  const valid = isUuid(bookingId);
  const { can } = useAuth();
  const query = useRadiologyReport(bookingId, version, { enabled: valid });
  const { printing, print } = usePrint();
  const report = query.data?.report;
  const parents = can(RADIOLOGY_PERMISSIONS.reportWrite, { hospitalWide: true }) ? [RADIOLOGY_REPORTING] : [];
  return (
    <Stack maw={960}>
      <PageHeader
        title="Radiology report"
        parents={parents}
        action={
          report && (
            <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={() => print("report")}>
              Print report
            </Button>
          )
        }
      />
      {!valid && (
        <Alert color="red" role="alert">
          This is not a valid report address.
        </Alert>
      )}
      {valid && query.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {valid && query.isError && !report && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{radiologyRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {report && (
        <>
          <Card withBorder aria-label="Report">
            <Stack gap="sm">
              <Group gap="xs">
                <Title order={3} size="h4">
                  {report.studyName}
                </Title>
                <Text size="sm" c="dimmed">
                  version {report.versionNo}
                  {report.latestVersionNo !== report.versionNo ? ` (the latest is version ${report.latestVersionNo})` : ""}
                </Text>
              </Group>
              <Text size="sm">
                <strong>{report.patient?.fullName}</strong> · <span className="his-mono">{formatUhid(report.patient?.uhid)}</span> · {report.patient?.ageText}
                {report.patient?.ageEstimated ? " (age estimated)" : ""}, {report.patient?.sex}
              </Text>
              <Text size="xs" c="dimmed">
                Accession <span className="his-mono">{report.accession}</span> · {modalityWords(report.modality)} · performed {formatInstant(report.performedAt)}, released {formatInstant(report.releasedAt)}
              </Text>
              {report.clinicalQuestion && <Text size="sm">Clinical question: {report.clinicalQuestion}</Text>}
              {report.critical && (
                <Alert color="red" variant="light" role="status">
                  Critical finding.
                </Alert>
              )}
              {report.amended && (
                <Alert color="violet" variant="light" role="status">
                  {report.versionNo < report.latestVersionNo ? `Replaced by version ${report.latestVersionNo}.` : report.amendReason ? `Amended. Reason: ${report.amendReason}` : "Amended."}
                </Alert>
              )}
              <ReportBody report={report} />
              <Text size="xs" c="dimmed">
                Requested by {report.doctor?.fullName} · released by {report.releasedBy?.fullName}
              </Text>
            </Stack>
          </Card>
          {(report.versions ?? []).length > 1 && (
            <Card withBorder aria-label="Report versions">
              <Stack gap={4}>
                <Title order={4} component="h3">
                  Versions
                </Title>
                {report.versions.map((v) => (
                  <Group key={v.versionNo} gap="xs">
                    {v.versionNo === report.versionNo ? (
                      <Text size="sm" fw={600}>
                        Version {v.versionNo} (shown)
                      </Text>
                    ) : (
                      <Anchor component={Link} to={`/radiology/studies/${bookingId}/report?version=${v.versionNo}`} size="sm">
                        Version {v.versionNo}
                      </Anchor>
                    )}
                    <Text size="xs" c="dimmed">
                      released {formatInstant(v.releasedAt)}
                      {v.amendReason ? `, amended: ${v.amendReason}` : ""}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Card>
          )}
          {printing === "report" && (
            <PrintRoot>
              <RadiologyReportSheet report={report} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}
