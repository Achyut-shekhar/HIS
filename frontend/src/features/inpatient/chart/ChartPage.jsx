// An inpatient's chart (Inpatient care 1 and 2; GET /inpatient/admissions/:id/chart), opened from Inpatients, My ward
// and Ward rounds: the banner (who, where, allergies, the latest early-warning score and what needs doing) and
// tabs: Rounds, Observations, Intake and output, Risks, Medicines (slice 20), and Orders and results. What each person may do comes from the
// chart's `youCan`; the server checks again. It reads again every 60 seconds (passively) and after every write.
// The address carries only the admission's id.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Tabs, Text } from "@mantine/core";
import { useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { wardCareRefusalText } from "../words.js";
import { ChartBanner } from "./ChartBanner.jsx";
import { DietTab } from "../diet/ChartDietTab.jsx";
import { OtTab } from "../../ot/index.js";
import { HandoverTab } from "../handover/ChartHandoverTab.jsx";
import { DevicesTab } from "../icu/DevicesTab.jsx";
import { DischargeTab, DISCHARGE_PERMISSIONS } from "../discharge/index.js";
import { IcuTab } from "../icu/IcuTab.jsx";
import { useIcuFlowsheet } from "../icu/icu.queries.js";
import { ICU_PERMISSIONS } from "../icu/permissions.js";
import { FluidsTab } from "./FluidsTab.jsx";
import { MedicinesTab } from "./MedicinesTab.jsx";
import { ObservationsTab } from "./ObservationsTab.jsx";
import { OrdersTab } from "./OrdersTab.jsx";
import { RisksTab } from "./RisksTab.jsx";
import { RoundsTab } from "./RoundsTab.jsx";
import { useChart } from "./chart.queries.js";

export const CHART_TABS = Object.freeze([
  { value: "rounds", label: "Rounds" },
  { value: "observations", label: "Observations" },
  { value: "fluids", label: "Intake and output" },
  { value: "risks", label: "Risks" },
  { value: "medicines", label: "Medicines" },
  { value: "orders", label: "Orders and results" },
  { value: "diet", label: "Diet" },
  { value: "handover", label: "Handover" },
  { value: "ot", label: "OT" },
  { value: "icu", label: "ICU" },
  { value: "devices", label: "Devices" },
  { value: "discharge", label: "Discharge" },
]);

/** The breadcrumb back to the list the user came from: their own list, by what they may open. */
function parentsFor(can) {
  if (can(INPATIENT_PERMISSIONS.transferRequest) || can(INPATIENT_PERMISSIONS.roundWrite)) return [{ label: "Inpatients", to: "/inpatient/inpatients" }];
  if (can(INPATIENT_PERMISSIONS.wardCare)) return [{ label: "My ward", to: "/inpatient/ward" }];
  if (can(INPATIENT_PERMISSIONS.roundsOversee)) return [{ label: "Ward rounds", to: "/inpatient/rounds" }];
  return [];
}

export function ChartPage() {
  const { admissionId } = useParams();
  const valid = isUuid(admissionId);
  const { can } = useAuth();
  const query = useChart(admissionId, { enabled: valid });
  const [tab, setTab] = useState(null);
  const [startTab, setStartTab] = useState(null); // chosen once, when both the chart and the flowsheet have been read
  // The ICU tab shows while the patient is in an ICU bed or has ICU entries (the flowsheet says); the ICU tab reads the same answer.
  const icu = useIcuFlowsheet(admissionId, null, { enabled: valid });
  const showIcu = Boolean(icu.data?.inIcuBed || icu.data?.hasEntries);
  const tabs = CHART_TABS.filter((t) => (t.value !== "icu" || showIcu) && (t.value !== "discharge" || can(DISCHARGE_PERMISSIONS.read) || can("records.chart.read", { hospitalWide: true })) &&
      (t.value !== "diet" || can(INPATIENT_PERMISSIONS.dietOrder) || can(INPATIENT_PERMISSIONS.chartRead) || can("records.chart.read", { hospitalWide: true })));
  const chart = query.data?.chart;
  const parents = parentsFor(can);

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="Chart" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no chart at this address, or the patient is not in your ward or department. Open it from the list.
        </Alert>
      </Stack>
    );
  }
  if (!chart) {
    return (
      <Stack maw={900}>
        <PageHeader title="Chart" parents={parents} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{wardCareRefusalText(query.error)}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  // The ICU nurse starts on ICU; a doctor who writes rounds on Rounds; everyone else on Observations. Chosen once, after the flowsheet
  // has been read, so the page does not jump to another tab when it arrives (no tab is open until then).
  if (startTab === null && !icu.isPending) setStartTab(icu.data?.inIcuBed && can(ICU_PERMISSIONS.record) ? "icu" : chart.youCan?.writeRound ? "rounds" : "observations");
  const active = tab ?? startTab;
  return (
    <Stack maw={1200}>
      <PageHeader title={`Chart of ${chart.patient.fullName}`} current="Chart" parents={parents} />
      <ChartBanner chart={chart} onOpenTab={setTab} />
      {chart.recordClosedAt && (
        <Alert color="gray" variant="light" role="status">
          Medical record closed on {formatInstant(chart.recordClosedAt)}. The clinical parts of this stay cannot change until medical records reopens it.
        </Alert>
      )}
      <Tabs value={active} onChange={setTab} keepMounted={false}>
        <Tabs.List aria-label="Chart">
          {tabs.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="rounds" pt="md">
          <RoundsTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="observations" pt="md">
          <ObservationsTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="fluids" pt="md">
          <FluidsTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="risks" pt="md">
          <RisksTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="medicines" pt="md">
          <MedicinesTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="orders" pt="md">
          <OrdersTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="diet" pt="md">
          <DietTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="handover" pt="md">
          <HandoverTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="ot" pt="md">
          <OtTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="icu" pt="md">
          <IcuTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="devices" pt="md">
          <DevicesTab chart={chart} />
        </Tabs.Panel>
        <Tabs.Panel value="discharge" pt="md">
          <DischargeTab chart={chart} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
