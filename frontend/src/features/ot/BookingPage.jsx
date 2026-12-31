// One OT booking (GET /ot/bookings/:id; opening it is logged as an access): the booking in words, the pre-anaesthetic check and
// consent ticks, Record consent / Void consent, Reschedule and Cancel booking, and, for the anaesthetist, Record pre-anaesthetic
// check. What each person may do comes from the booking's `youCan`; the server checks again. The address carries only the id.
import { useState } from "react";
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { OT_REASON_MAX } from "@his/shared/contracts/ot";
import { PROBLEM } from "@his/shared/problems";
import { isUuid } from "../../shared/ids.js";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { ReasonDialog } from "../inpatient/admissions/ReasonDialog.jsx";
import { BookingDetails } from "./BookingDetails.jsx";
import { CheckInDialog } from "./CheckInDialog.jsx";
import { ConsentPanel } from "./ConsentPanel.jsx";
import { RescheduleDialog } from "./RescheduleDialog.jsx";
import { useBooking, useBookingPost } from "./ot.queries.js";
import { otRefusalText } from "./words.js";

export function BookingPage() {
  const { bookingId } = useParams();
  const valid = isUuid(bookingId);
  const query = useBooking(bookingId, { enabled: valid });
  const post = useBookingPost(bookingId);
  const [dialog, setDialog] = useState(null);
  const booking = query.data?.booking;
  const parents = [{ label: "OT schedule", to: "/ot/schedule" }];

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        <PageHeader title="OT booking" parents={parents} />
        <Alert color="gray" role="status" maw={520}>
          There is no booking at this address, or it is not one you may open. Open it from the OT schedule or the chart.
        </Alert>
      </Stack>
    );
  }
  if (!booking) {
    return (
      <Stack maw={900}>
        <PageHeader title="OT booking" parents={parents} />
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{otRefusalText(query.error)}</Text>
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

  const can = booking.youCan;
  const close = () => {
    setDialog(null);
    post.reset();
  };
  return (
    <Stack maw={1000}>
      <PageHeader title={`${booking.procedure.name} for ${booking.patient.fullName}`} current="OT booking" parents={parents} />
      <Group gap="xs">
        {can.recordPac && (
          <Button component={Link} to={`/ot/pre-anaesthetic/${encodeURIComponent(booking.id)}`} size="xs">
            Record pre-anaesthetic check
          </Button>
        )}
        {can.checkIn && (
          <Button size="xs" onClick={() => setDialog("checkIn")}>
            Check in
          </Button>
        )}
        {can.reschedule && (
          <Button size="xs" variant="default" onClick={() => setDialog("reschedule")}>
            Reschedule
          </Button>
        )}
        {can.cancel && (
          <Button size="xs" variant="default" color="red" onClick={() => setDialog("cancel")}>
            Cancel booking
          </Button>
        )}
        {booking.caseId && (
          <Button component={Link} to={`/ot/cases/${encodeURIComponent(booking.caseId)}`} size="xs" variant="default">
            Open the case
          </Button>
        )}
        <Button component={Link} to={`/inpatient/admissions/${encodeURIComponent(booking.admissionId)}/chart`} size="xs" variant="subtle">
          Open the chart
        </Button>
      </Group>
      <BookingDetails booking={booking} />
      <ConsentPanel booking={booking} />
      {dialog === "checkIn" && <CheckInDialog booking={booking} onClose={close} />}
      {dialog === "reschedule" && <RescheduleDialog booking={booking} onClose={close} />}
      <ReasonDialog
        opened={dialog === "cancel"}
        title="Cancel this booking?"
        description="The theatre's time is freed. The booking stays in the record, marked Cancelled."
        label="Why is it cancelled?"
        confirmLabel="Cancel booking"
        cancelLabel="Keep it"
        tone="danger"
        max={OT_REASON_MAX}
        pending={post.isPending}
        error={post.isError && dialog === "cancel" ? otRefusalText(post.error) : null}
        onCancel={close}
        onConfirm={(reason) => post.mutate({ path: "cancel", body: { version: booking.version, reason } }, { onSuccess: close })}
      />
    </Stack>
  );
}
