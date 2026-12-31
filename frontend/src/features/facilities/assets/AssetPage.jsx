// One asset (/facilities/assets/:assetId, facilities.asset.read): its details and flags, Edit, Move, Retire and Link radiology machine (each only when the
// server's youCan says so), its service contracts (Add contract, Edit), its maintenance requests with the repeat-fault count, and the upkeep cards
// (preventive maintenance, calibration, breakdowns) which another builder fills in. Dialogs are mounted only while open, so each starts from the current asset.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { assetCategoryWords, assetKindWords, contractKindWords, criticalityWords, priorityWords, requestStateWords } from "../words.js";
import { useAsset } from "./assets.queries.js";
import { ContractDialog } from "./ContractDialog.jsx";
import { EditAssetDialog, LinkMachineDialog, MoveAssetDialog, RetireAssetDialog } from "./AssetDialogs.jsx";
import { FlagBadges, QueryState, StatusBadge } from "./parts.jsx";
import { AssetUpkeepCards } from "./AssetUpkeepCards.jsx";

const orDash = (v) => (v === null || v === undefined || v === "" ? "-" : v);

function Detail({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{children}</Text>
    </div>
  );
}

export function AssetPage() {
  const { assetId } = useParams();
  const query = useAsset(assetId);
  const { can } = useAuth();
  // Someone who may read assets but not requests (the radiology desk) must not see requests here: the request page would answer 404.
  const mayReadRequests = can("facilities.request.read");
  const [dialog, setDialog] = useState(null); // "edit" | "move" | "retire" | "link" | "contract" | { contract }
  const asset = query.data?.asset;
  const close = () => setDialog(null);
  return (
    <Stack maw={1100}>
      <PageHeader title={asset ? `${asset.code} ${asset.name}` : "Asset"} parents={[{ label: "Assets", to: "/facilities/assets" }]} current={asset ? `${asset.code}` : "Asset"} />
      <QueryState query={query} what="the asset" />
      {asset && (
        <>
          <Group gap="xs">
            <StatusBadge status={asset.status} />
            <FlagBadges flags={asset.flags} />
          </Group>
          {asset.retired && (
            <Alert color="gray" role="status">
              Retired on {formatDay(asset.retired.on)}: {asset.retired.reason}
            </Alert>
          )}
          <Card withBorder>
            <Group justify="space-between" mb="sm">
              <Title order={4}>Details</Title>
              <Group gap="xs">
                {asset.youCan.edit && (
                  <Button variant="default" size="xs" onClick={() => setDialog("edit")}>
                    Edit
                  </Button>
                )}
                {asset.youCan.edit && (
                  <Button variant="default" size="xs" onClick={() => setDialog("move")}>
                    Move
                  </Button>
                )}
                {asset.youCan.linkMachine && asset.kind === "BIOMEDICAL" && (
                  <Button variant="default" size="xs" onClick={() => setDialog("link")}>
                    Link radiology machine
                  </Button>
                )}
                {asset.youCan.retire && (
                  <Button variant="default" color="red" size="xs" onClick={() => setDialog("retire")}>
                    Retire
                  </Button>
                )}
              </Group>
            </Group>
            <Group gap="xl" align="flex-start">
              <Detail label="Kind">{assetKindWords(asset.kind)}</Detail>
              <Detail label="Category">{assetCategoryWords(asset.category)}</Detail>
              <Detail label="Make and model">{[asset.make, asset.model].filter(Boolean).join(" ")}</Detail>
              <Detail label="Serial number">{orDash(asset.serialNumber)}</Detail>
              <Detail label="Criticality">{criticalityWords(asset.criticality)}</Detail>
              <Detail label="Location">
                {asset.unit.name}, {asset.place}
              </Detail>
              <Detail label="Commissioned on">{formatDay(asset.commissionedOn)}</Detail>
              <Detail label="Preventive maintenance">{asset.pmEveryMonths ? `Every ${asset.pmEveryMonths} months` : "None"}</Detail>
              <Detail label="Calibration">{asset.calibrationEveryMonths ? `Every ${asset.calibrationEveryMonths} months` : "None"}</Detail>
              <Detail label="Radiology machine">{asset.radiologyMachine ? `${asset.radiologyMachine.code} ${asset.radiologyMachine.name}` : "None linked"}</Detail>
            </Group>
          </Card>

          <Card withBorder>
            <Group justify="space-between" mb="sm">
              <Title order={4}>Service contracts</Title>
              {asset.youCan.manageContracts && (
                <Button size="xs" onClick={() => setDialog("contract")}>
                  Add contract
                </Button>
              )}
            </Group>
            {asset.contracts.length === 0 ? (
              <Text size="sm" c="dimmed" role="status">
                No contract recorded for this asset.
              </Text>
            ) : (
              <Table aria-label="Service contracts">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Kind</Table.Th>
                    <Table.Th>Vendor</Table.Th>
                    <Table.Th>Contract number</Table.Th>
                    <Table.Th>Starts</Table.Th>
                    <Table.Th>Ends</Table.Th>
                    <Table.Th>Notes</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {asset.contracts.map((c) => (
                    <Table.Tr key={c.id}>
                      <Table.Td>
                        {contractKindWords(c.kind)} {c.current && <Badge color="green" variant="light">Current</Badge>}
                      </Table.Td>
                      <Table.Td>{c.vendor.name}</Table.Td>
                      <Table.Td>{orDash(c.contractNumber)}</Table.Td>
                      <Table.Td>{formatDay(c.startsOn)}</Table.Td>
                      <Table.Td>{formatDay(c.endsOn)}</Table.Td>
                      <Table.Td>{orDash(c.notes)}</Table.Td>
                      <Table.Td>
                        {asset.youCan.manageContracts && (
                          <Button variant="subtle" size="xs" aria-label={`Edit contract ${c.contractNumber ?? c.vendor.name}`} onClick={() => setDialog({ contract: c })}>
                            Edit
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>

          {mayReadRequests && (
            <Card withBorder>
              <Title order={4} mb="xs">
                Maintenance requests
              </Title>
              <Text size="sm" mb="sm" role="status">
                {asset.requestsLast30Days === 1 ? "1 request" : `${asset.requestsLast30Days} requests`} raised on this asset in the last 30 days.
              </Text>
              {asset.requests.length === 0 ? (
                <Text size="sm" c="dimmed">
                  No request has been raised on this asset.
                </Text>
              ) : (
                <Table aria-label="Maintenance requests of this asset">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Number</Table.Th>
                      <Table.Th>Raised</Table.Th>
                      <Table.Th>State</Table.Th>
                      <Table.Th>Priority</Table.Th>
                      <Table.Th>Description</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {asset.requests.map((r) => (
                      <Table.Tr key={r.id}>
                        <Table.Td>
                          <Anchor component={Link} to={`/facilities/requests/${r.id}`} size="sm">
                            {r.number}
                          </Anchor>
                        </Table.Td>
                        <Table.Td>{formatInstant(r.raisedAt)}</Table.Td>
                        <Table.Td>{requestStateWords(r.state)}</Table.Td>
                        <Table.Td>{priorityWords(r.priority)}</Table.Td>
                        <Table.Td>
                          {r.description}{" "}
                          {r.repeatFault && (
                            <Badge color="orange" variant="light">
                              Repeat fault
                            </Badge>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Card>
          )}

          <AssetUpkeepCards asset={asset} />

          {dialog === "edit" && <EditAssetDialog asset={asset} opened onClose={close} />}
          {dialog === "move" && <MoveAssetDialog asset={asset} opened onClose={close} />}
          {dialog === "retire" && <RetireAssetDialog asset={asset} opened onClose={close} />}
          {dialog === "link" && <LinkMachineDialog asset={asset} opened onClose={close} />}
          {dialog === "contract" && <ContractDialog asset={asset} opened onClose={close} />}
          {dialog?.contract && <ContractDialog asset={asset} contract={dialog.contract} opened onClose={close} />}
        </>
      )}
    </Stack>
  );
}
