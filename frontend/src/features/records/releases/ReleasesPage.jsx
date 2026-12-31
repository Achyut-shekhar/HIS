// Releases (/records/releases; E9): the requests for copies of medical records. Tabs Requested, To release, Released and Refused or cancelled; the
// filters (who asked, a patient search, dates); New request; Cancel (before the decision); Record release (an approved request: how the copies were
// given and to whom); Print release slip (a released one). A medico-legal stay shows only "Medico-legal". Approving or refusing is done at Approvals
// by another officer, or the medical superintendent when the request needs them. Every button follows the server's youCan flags. Read again every 30 seconds.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, NativeSelect, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { DOCUMENT_KIND_LABELS, LEGAL_BASIS_LABELS, REQUESTER_KINDS, REQUESTER_KIND_LABELS, RELEASE_STATUS_LABELS } from "@his/shared/contracts/records";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { Refusal } from "./bits.jsx";
import { CancelDialog, DetailsDialog, RecordReleaseDialog } from "./ReleaseDialogs.jsx";
import { NewRequestDialog } from "./NewRequestDialog.jsx";
import { ReleaseSlip } from "./ReleaseSlip.jsx";
import { RELEASE_PERMISSIONS } from "./permissions.js";
import { usePrintSlipData, useReleaseLog } from "./releases.queries.js";

const TABS = Object.freeze([
  { value: "REQUESTED", label: "Requested" },
  { value: "TO_RELEASE", label: "To release" },
  { value: "RELEASED", label: "Released" },
  { value: "CLOSED", label: "Refused or cancelled" },
]);
const EMPTY_TEXT = Object.freeze({
  REQUESTED: "No request is waiting for a decision.",
  TO_RELEASE: "No approved request is waiting for its copies to be given.",
  RELEASED: "No request has been released.",
  CLOSED: "No request was refused or cancelled.",
});

function StaysCell({ items }) {
  return (
    <Stack gap={2}>
      {items.map((s) => (
        <Text key={s.admissionId} size="xs">
          IP {s.ipNo}:{" "}
          {s.medicoLegal ? (
            <Badge color="gray" variant="light" size="sm">
              Medico-legal
            </Badge>
          ) : (
            s.documents.map((d) => DOCUMENT_KIND_LABELS[d]).join(", ")
          )}
        </Text>
      ))}
    </Stack>
  );
}

export function ReleasesPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("REQUESTED");
  const [requesterKind, setRequesterKind] = useState("");
  const [requestedFrom, setFrom] = useState("");
  const [requestedTo, setTo] = useState("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState({ n: 0, text: "" });
  const [dialog, setDialog] = useState(null); // { kind: "new" | "cancel" | "record" | "details", release }
  const [notice, setNotice] = useState(null);
  const [printed, setPrinted] = useState(null);
  const slip = usePrintSlipData();
  const { printing, print } = usePrint();
  const dateProblem = requestedFrom && requestedTo && requestedFrom > requestedTo ? "The end date is before the start date" : null;
  const query = useReleaseLog(tab, {
    requesterKind: requesterKind || null,
    patientText: search.text,
    requestedFrom: dateProblem ? null : requestedFrom || null,
    requestedTo: dateProblem ? null : requestedTo || null,
    search: search.n,
  });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.rows ?? []);

  function doPrint(r) {
    slip.mutate(
      { id: r.id },
      {
        onSuccess: (data) => {
          setPrinted(data);
          queueMicrotask(() => print("slip"));
        },
      },
    );
  }

  return (
    <Stack maw={1400}>
      <PageHeader
        title="Releases"
        action={
          can(RELEASE_PERMISSIONS.request) ? (
            <Button onClick={() => setDialog({ kind: "new" })} aria-label="New request">
              New request
            </Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          Requests for copies of medical records. A second person approves each one (the medical superintendent, for a medico-legal stay, a police requisition or a court order). No fee is taken here.
        </Text>
      </PageHeader>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <Group align="flex-end">
        <NativeSelect
          label="Who asked"
          value={requesterKind}
          onChange={(e) => setRequesterKind(e.currentTarget.value)}
          data={[{ value: "", label: "Anyone" }, ...REQUESTER_KINDS.map((k) => ({ value: k, label: REQUESTER_KIND_LABELS[k] }))]}
          w={240}
        />
        <TextInput label="Requested from" type="date" value={requestedFrom} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput label="Requested to" type="date" value={requestedTo} error={dateProblem} onChange={(e) => setTo(e.currentTarget.value)} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSearch((s) => ({ n: s.n + 1, text: typed.trim() }));
          }}
        >
          <Group align="flex-end" gap="xs">
            <TextInput label="Patient" placeholder="Name or UHID" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
            <Button type="submit" variant="default">
              Find
            </Button>
          </Group>
        </form>
      </Group>
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          {TABS.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <Stack>
            {query.error && !query.data && (
              <Alert color="red" role="alert">
                <Group justify="space-between">
                  <Text size="sm">{describeError(query.error).message}</Text>
                  <Button size="xs" onClick={() => query.refetch()}>
                    Try again
                  </Button>
                </Group>
              </Alert>
            )}
            {query.isPending && !query.error && (
              <Center mt="md">
                <Loader />
              </Center>
            )}
            {query.data && rows.length === 0 && (
              <Text c="dimmed" role="status">
                {EMPTY_TEXT[tab]}
              </Text>
            )}
            {rows.length > 0 && (
              <Table striped highlightOnHover aria-label="Release requests">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Request</Table.Th>
                    <Table.Th>Patient</Table.Th>
                    <Table.Th>Asked by</Table.Th>
                    <Table.Th>Stays and documents</Table.Th>
                    <Table.Th>Basis</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Actions</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text fw={600} size="sm">
                          {r.number}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatInstant(r.requestedAt)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {r.patient.fullName}
                        <Text size="xs" c="dimmed" ff="monospace">
                          {formatUhid(r.patient.uhid)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {r.requesterName}
                        <Text size="xs" c="dimmed">
                          {REQUESTER_KIND_LABELS[r.requesterKind]}
                        </Text>
                        {r.origin === "INSURANCE" && (
                          <Badge color="grape" variant="light" size="sm" data-origin="insurance">
                            Insurance claim
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <StaysCell items={r.items} />
                      </Table.Td>
                      <Table.Td>
                        {LEGAL_BASIS_LABELS[r.legalBasis]}
                        {r.needsMs && (
                          <Text size="xs" c="dimmed">
                            Medical superintendent decides
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>{RELEASE_STATUS_LABELS[r.status]}</Table.Td>
                      <Table.Td>
                        <Group gap="xs">
                          <Button size="xs" variant="subtle" aria-label={`Details of request ${r.number}`} onClick={() => setDialog({ kind: "details", release: r })}>
                            Details
                          </Button>
                          {r.status === "REQUESTED" && r.approvalRequestId && (
                            <Anchor component={Link} to={`/approvals/${r.approvalRequestId}`} size="xs" aria-label={`Open the approval of request ${r.number}`}>
                              Open the approval
                            </Anchor>
                          )}
                          {r.youCan.cancel && (
                            <Button size="xs" variant="default" aria-label={`Cancel request ${r.number}`} onClick={() => setDialog({ kind: "cancel", release: r })}>
                              Cancel
                            </Button>
                          )}
                          {r.youCan.record && (
                            <Button size="xs" aria-label={`Record release of request ${r.number}`} onClick={() => setDialog({ kind: "record", release: r })}>
                              Record release
                            </Button>
                          )}
                          {r.youCan.printSlip && (
                            <Button size="xs" variant="default" leftSection={<IconPrinter size={14} aria-hidden="true" />} loading={slip.isPending && slip.variables?.id === r.id} aria-label={`Print release slip of request ${r.number}`} onClick={() => doPrint(r)}>
                              Print release slip
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <Refusal error={slip.error} />
            {query.hasNextPage && (
              <Group>
                <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
                  Show more
                </Button>
              </Group>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
      {dialog?.kind === "new" && (
        <NewRequestDialog
          onClose={() => setDialog(null)}
          onDone={(release) => {
            setDialog(null);
            setNotice(`Request ${release.number} was made. ${release.needsMs ? "The medical superintendent decides it at Approvals." : "A second officer, or the medical superintendent, decides it at Approvals."}`);
            setTab("REQUESTED");
          }}
        />
      )}
      {dialog?.kind === "cancel" && <CancelDialog release={dialog.release} onClose={() => setDialog(null)} />}
      {dialog?.kind === "record" && <RecordReleaseDialog release={dialog.release} onClose={() => setDialog(null)} />}
      {dialog?.kind === "details" && <DetailsDialog release={dialog.release} onClose={() => setDialog(null)} />}
      {printing === "slip" && printed && (
        <PrintRoot>
          <ReleaseSlip print={printed} />
        </PrintRoot>
      )}
    </Stack>
  );
}
