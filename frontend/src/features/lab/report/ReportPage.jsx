// A lab report (/lab/tests/:orderItemId/report, with ?version=N for an earlier
// version): the released values, who entered, verified and released them, the
// amendment reason, every version, and Print report. Opening a report is
// recorded with the reader's name (the server writes an access event), so it is
// read once per screen. The version number in the address is not patient data.
import { Alert, Anchor, Button, Card, Center, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { PROVISIONAL_RANGES_LINE } from "@his/shared/lab-rules";
import { formatUhid } from "@his/shared/uhid";
import { Link, useParams, useSearchParams } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { LAB_WORKLIST } from "../crumbs.js";
import { useLabReport } from "../lab.queries.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { ReportSheet } from "../print/ReportSheet.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { ReportTable } from "./ReportTable.jsx";

const parseVersion = (raw) => (/^[1-9]\d{0,3}$/.test(raw ?? "") ? Number(raw) : undefined);

export function ReportPage() {
  const { orderItemId } = useParams();
  const [search] = useSearchParams();
  const version = parseVersion(search.get("version"));
  const valid = isUuid(orderItemId);
  const { can } = useAuth();
  const query = useLabReport(orderItemId, version, { enabled: valid });
  const { printing, print } = usePrint();
  const report = query.data?.report;
  const parents = can(LAB_PERMISSIONS.worklistRead, { hospitalWide: true }) ? [LAB_WORKLIST] : [];
  return (
    <Stack maw={960}>
      <PageHeader
        title="Lab report"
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
            <Text size="sm">{describeError(query.error).message}</Text>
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
                  {report.testName}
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
                Sample <span className="his-mono">{report.sampleNo}</span> · collected {formatInstant(report.collectedAt)}, received {formatInstant(report.receivedAt)}, released{" "}
                {formatInstant(report.releasedAt)}
              </Text>
              {report.amended && (
                <Alert color="violet" variant="light" role="status">
                  {report.versionNo < report.latestVersionNo
                    ? `Replaced by version ${report.latestVersionNo}.`
                    : report.amendReason
                      ? `Amended. Reason: ${report.amendReason}`
                      : "Amended."}
                </Alert>
              )}
              <ReportTable parameters={report.parameters ?? []} label="Report values" />
              <Group gap="md">
                <Text size="xs" c="dimmed">
                  Entered by {report.enteredBy?.fullName}
                </Text>
                <Text size="xs" c="dimmed">
                  Verified by {report.verifiedBy?.fullName}
                </Text>
                <Text size="xs" c="dimmed">
                  Released by {report.releasedBy?.fullName}
                </Text>
              </Group>
              {report.provisional && (
                <Text size="xs" c="dimmed">
                  {report.provisionalLine || PROVISIONAL_RANGES_LINE}
                </Text>
              )}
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
                      <Anchor component={Link} to={`/lab/tests/${orderItemId}/report?version=${v.versionNo}`} size="sm">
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
              <ReportSheet report={report} />
            </PrintRoot>
          )}
        </>
      )}
    </Stack>
  );
}
