// One OT case (GET /ot/cases/:id; opening it is logged as an access): the booking, the times, the surgical safety checklist, the
// anaesthesia record, the operation note, the consumables and implants used, and Close case. What each person may do comes from
// the case's `youCan` (the OT nurse runs the case; the anaesthetist writes the anaesthesia record; the surgeon or a doctor of the
// department writes the operation note); the server checks again. The address carries only the id. No price appears here.
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { isUuid } from "../../shared/ids.js";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatInstant } from "../../shared/when.js";
import { BookingDetails } from "./BookingDetails.jsx";
import { CaseTimes } from "./CaseTimes.jsx";
import { ChecklistPanel } from "./ChecklistPanel.jsx";
import { CloseCasePanel } from "./CloseCasePanel.jsx";
import { ItemsPanel } from "./ItemsPanel.jsx";
import { AnaesthesiaPanel, OperationNotePanel } from "./RecordPanels.jsx";
import { useCase } from "./case.queries.js";
import { caseRefusalText } from "./words.js";

export function CasePage() {
  const { caseId } = useParams();
  const valid = isUuid(caseId);
  const query = useCase(caseId, { enabled: valid });
  const case_ = query.data?.case;
  const parents = [{ label: "OT schedule", to: "/ot/schedule" }];

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="OT case" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no case at this address, or it is not one you may open. Open it from Today's cases, the OT schedule or the chart.
        </Alert>
      </Stack>
    );
  }
  if (!case_) {
    return (
      <Stack maw={900}>
        <PageHeader title="OT case" parents={parents} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{caseRefusalText(query.error)}</Text>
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
  const booking = case_.booking;
  return (
    <Stack maw={1000}>
      <PageHeader title={`${booking.procedure.name} for ${booking.patient.fullName}`} current="OT case" parents={parents} />
      <Group gap="xs">
        <Button component={Link} to={`/ot/bookings/${encodeURIComponent(booking.id)}`} size="xs" variant="default">
          Open the booking
        </Button>
        <Text size="sm" c="dimmed">
          Checked in by {case_.checkedInBy.fullName} on {formatInstant(case_.checkedInAt)}.
        </Text>
      </Group>
      <BookingDetails booking={booking} />
      <CloseCasePanel case_={case_} />
      <CaseTimes case_={case_} key={`times-${case_.status}`} />
      <ChecklistPanel case_={case_} />
      <AnaesthesiaPanel case_={case_} />
      <OperationNotePanel case_={case_} />
      <ItemsPanel case_={case_} />
    </Stack>
  );
}
