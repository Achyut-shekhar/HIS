// Pharmacy > Formulary (slice 13): the generics and medicines the hospital prescribes and dispenses, and
// the dose rules. Everyone with the read grant searches; a pharmacist proposes changes, and the medical
// superintendent approves them (Approvals). A medicine or generic with a change waiting shows it.
//
// Tabs: Medicines, Generics, Dose rules. A search applies on Search. Inactive ones are hidden unless asked for.
import { useState } from "react";
import { Alert, Badge, Button, Group, Stack, Table, Tabs, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListState, SearchLine } from "../../../shared/masters/ListBits.jsx";
import { PendingList, WaitingBadge } from "../../../shared/masters/parts.jsx";
import { YES_NO } from "../../../shared/masters/words.js";
import { useAuth } from "../../platform/auth/index.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { DoseRulesTab } from "./DoseRulesTab.jsx";
import { ChangeGenericModal, ChangeMedicineModal, ProposeGenericModal, ProposeMedicineModal } from "./FormularyModals.jsx";
import { formWords, isStockOnly, itemTitle, kindWords, scheduleLabel, routeWords } from "./formulary-form.js";
import { useFormularySearch } from "./masters.queries.js";

function Items({ canPropose, onChange }) {
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const query = useFormularySearch({ kind: "ITEMS", includeInactive: inactive, q });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.items ?? []);
  return (
    <Stack gap="sm">
      <SearchLine label="Medicine" onSearch={setQ} includeInactive={inactive} onIncludeInactive={setInactive} />
      <ListState query={query} rows={rows} empty="No medicine matches.">
        <Table withTableBorder aria-label="Medicines" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Medicine</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Code</Table.Th>
              <Table.Th>Form and route</Table.Th>
              <Table.Th>Schedule</Table.Th>
              <Table.Th>In formulary</Table.Th>
              <Table.Th>State</Table.Th>
              {canPropose && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {itemTitle(i)}
                  </Text>
                  {i.brandName && !isStockOnly(i) && (
                    <Text size="xs" c="dimmed">
                      {i.brandName}
                    </Text>
                  )}
                  <PendingList pending={i.pending} />
                </Table.Td>
                <Table.Td>{kindWords(i.kind)}</Table.Td>
                <Table.Td>{i.code}</Table.Td>
                <Table.Td>
                  {isStockOnly(i) ? `${i.unitWord ?? "unit"}${i.serialTracked ? ", serial tracked" : ""}` : `${formWords(i.form)}, ${routeWords(i.defaultRoute)}`}
                </Table.Td>
                <Table.Td>{isStockOnly(i) ? "-" : scheduleLabel(i.schedule)}</Table.Td>
                <Table.Td>{isStockOnly(i) ? "-" : YES_NO(i.inFormulary)}</Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={i.active ? "green" : "gray"}>{i.active ? "Active" : "Inactive"}</Badge>
                    <WaitingBadge pending={i.pending} />
                  </Group>
                </Table.Td>
                {canPropose && (
                  <Table.Td>
                    <Button size="xs" variant="light" aria-label={`Propose a change to ${itemTitle(i)}`} onClick={() => onChange(i)}>
                      Propose a change
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ListState>
    </Stack>
  );
}

function Generics({ canPropose, onChange }) {
  const [q, setQ] = useState("");
  const [inactive, setInactive] = useState(false);
  const query = useFormularySearch({ kind: "GENERICS", includeInactive: inactive, q });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.generics ?? []);
  return (
    <Stack gap="sm">
      <SearchLine label="Generic" onSearch={setQ} includeInactive={inactive} onIncludeInactive={setInactive} />
      <ListState query={query} rows={rows} empty="No generic matches.">
        <Table withTableBorder aria-label="Generics" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Generic</Table.Th>
              <Table.Th>Allergy terms</Table.Th>
              <Table.Th>High alert</Table.Th>
              <Table.Th>Essential</Table.Th>
              <Table.Th>Medicines</Table.Th>
              <Table.Th>State</Table.Th>
              {canPropose && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((g) => (
              <Table.Tr key={g.id}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {g.name}
                  </Text>
                  <PendingList pending={g.pending} />
                </Table.Td>
                <Table.Td>{g.allergyTerms.length > 0 ? g.allergyTerms.join(", ") : "-"}</Table.Td>
                <Table.Td>{g.highAlert === true ? <Badge color="red">High alert</Badge> : "No"}</Table.Td>
                <Table.Td>{g.essential === true ? <Badge color="teal">Essential</Badge> : "No"}</Table.Td>
                <Table.Td>
                  {g.activeItemCount} active of {g.itemCount}
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={g.active ? "green" : "gray"}>{g.active ? "Active" : "Inactive"}</Badge>
                    <WaitingBadge pending={g.pending} />
                  </Group>
                </Table.Td>
                {canPropose && (
                  <Table.Td>
                    <Button size="xs" variant="light" aria-label={`Propose a change to ${g.name}`} onClick={() => onChange(g)}>
                      Propose a change
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ListState>
    </Stack>
  );
}

export function FormularyPage() {
  const { can } = useAuth();
  const canPropose = can(PHARMACY_PERMISSIONS.masterPropose, { hospitalWide: true });
  const [tab, setTab] = useState("items");
  const [newMedicine, setNewMedicine] = useState(false);
  const [newGeneric, setNewGeneric] = useState(false);
  const [item, setItem] = useState(null);
  const [generic, setGeneric] = useState(null);

  return (
    <Stack maw={1100}>
      <PageHeader
        title="Formulary"
        parents={[]}
        action={
          canPropose && (
            <>
              <Button onClick={() => setNewMedicine(true)}>Propose a new medicine</Button>
              <Button variant="default" onClick={() => setNewGeneric(true)}>
                Propose a generic
              </Button>
            </>
          )
        }
      />
      <Alert color="gray" role="note">
        Every change is proposed here and approved by the medical superintendent before it takes effect. A medicine&apos;s code, generic, form, strength and dose unit never change: a
        different strength is a new medicine.
      </Alert>
      <Tabs value={tab} onChange={(v) => setTab(v ?? "items")} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="items">Medicines</Tabs.Tab>
          <Tabs.Tab value="generics">Generics</Tabs.Tab>
          <Tabs.Tab value="dose">Dose rules</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="items" pt="sm">
          <Items canPropose={canPropose} onChange={setItem} />
        </Tabs.Panel>
        <Tabs.Panel value="generics" pt="sm">
          <Generics canPropose={canPropose} onChange={setGeneric} />
        </Tabs.Panel>
        <Tabs.Panel value="dose" pt="sm">
          <DoseRulesTab canPropose={canPropose} />
        </Tabs.Panel>
      </Tabs>
      <ProposeMedicineModal opened={newMedicine} onClose={() => setNewMedicine(false)} />
      <ProposeGenericModal opened={newGeneric} onClose={() => setNewGeneric(false)} />
      <ChangeMedicineModal item={item} onClose={() => setItem(null)} />
      <ChangeGenericModal generic={generic} onClose={() => setGeneric(null)} />
    </Stack>
  );
}
