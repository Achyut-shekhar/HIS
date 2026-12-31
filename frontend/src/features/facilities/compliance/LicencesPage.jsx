// Licences (/facilities/licences, facilities.licence.read): every licence with its owner, valid-until date and flags (POST /facilities/licences/search). The
// Expired tab is the search with the Expired flag. Add licence needs facilities.licence.manage. A licence is opened for its terms, renewals and alerts.
import { useState } from "react";
import { Anchor, Button, Group, NativeSelect, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { LICENCE_FLAGS, LICENCE_KINDS, LICENCE_STATES } from "@his/shared/contracts/facilities-compliance";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { licenceFlagWords, licenceKindWords, licenceStateWords } from "../words.js";
import { useLicences } from "./compliance.queries.js";
import { AddLicenceDialog } from "./dialogs.jsx";
import { FlagBadges, OwnerSelect, QueryState, ShowMore, personText } from "./parts.jsx";

/** The valid-until text of a licence summary. */
export function validUntilText(licence) {
  if (licence.currentTerm) return licence.currentTerm.validUntil ? formatDay(licence.currentTerm.validUntil) : "No expiry";
  if (licence.lastTerm?.validUntil) return `Ended ${formatDay(licence.lastTerm.validUntil)}`;
  return "No period recorded";
}

export function LicencesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [flag, setFlag] = useState("");
  const [state, setState] = useState("ACTIVE");
  const [adding, setAdding] = useState(false);
  const expiredTab = tab === "expired";
  const query = useLicences({ q: q.trim(), kind, ownerId, flag: expiredTab ? "EXPIRED" : flag, state: expiredTab ? "" : state });
  const rows = query.data?.items ?? [];
  return (
    <Stack maw={1200}>
      <PageHeader
        title="Licences"
        action={
          can(FACILITIES_PERMISSIONS.licenceManage, { hospitalWide: true }) ? (
            <Button onClick={() => setAdding(true)}>Add licence</Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          The hospital's licences and registrations, with who owns each and when it expires. Open one to start or record a renewal.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(v) => setTab(v ?? "all")}>
        <Tabs.List>
          <Tabs.Tab value="all">All licences</Tabs.Tab>
          <Tabs.Tab value="expired">Expired</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      <Group align="flex-end">
        <TextInput label="Name" placeholder="Part of the licence's name" value={q} onChange={(e) => setQ(e.currentTarget.value)} w={240} />
        <NativeSelect label="Kind" data={[{ value: "", label: "Every kind" }, ...LICENCE_KINDS.map((k) => ({ value: k, label: licenceKindWords(k) }))]} value={kind} onChange={(e) => setKind(e.currentTarget.value)} w={280} />
        <OwnerSelect value={ownerId} onChange={setOwnerId} />
        {!expiredTab && (
          <>
            <NativeSelect label="Flag" data={[{ value: "", label: "Every flag" }, ...LICENCE_FLAGS.map((f) => ({ value: f, label: licenceFlagWords(f) }))]} value={flag} onChange={(e) => setFlag(e.currentTarget.value)} w={220} />
            <NativeSelect label="State" data={[{ value: "", label: "Active and surrendered" }, ...LICENCE_STATES.map((s) => ({ value: s, label: licenceStateWords(s) }))]} value={state} onChange={(e) => setState(e.currentTarget.value)} w={220} />
          </>
        )}
      </Group>
      <QueryState query={query} what="licences" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          {expiredTab ? "No licence is expired." : "No licence matches."}
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Licences">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Licence</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Valid until</Table.Th>
              <Table.Th>Flags</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/licences/${l.id}`} size="sm">
                    {l.name}
                  </Anchor>
                  {l.state === "SURRENDERED" && (
                    <Text size="xs" c="dimmed">
                      Surrendered
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{licenceKindWords(l.kind)}</Table.Td>
                <Table.Td>{personText(l.owner)}</Table.Td>
                <Table.Td>
                  {validUntilText(l)}
                  {l.daysExpired !== null && (
                    <Text size="xs" c="red">
                      {l.daysExpired} {l.daysExpired === 1 ? "day" : "days"} expired
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <FlagBadges flags={l.flags} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {adding && <AddLicenceDialog opened onClose={() => setAdding(false)} onDone={(a) => { setAdding(false); navigate(`/facilities/licences/${a.licence.id}`); }} />}
    </Stack>
  );
}
