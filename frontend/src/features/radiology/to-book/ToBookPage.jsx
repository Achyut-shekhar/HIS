// To book (/radiology/to-book): imaging orders still to book, urgent first
// (POST /radiology/to-book/search, read again every 30 s), each with the clinical
// question and the contrast status. Book opens the booking dialog.
// - A study waiting for payment cannot be booked: the patient pays at the cashier first. An emergency study is
//   never held: it shows Emergency and Pay later and is booked like any other.
// - A contrast study (state CONTRAST_CHECK) is shown with its kidney status and
//   can be booked: the contrast rule is enforced at Start, not at booking.
// - A booking that was cancelled shows its reason, and the study is ready to book again.
// - A booking marked "Did not come" shows that day, and the study is ready to book again.
import { useState } from "react";
import { Alert, Badge, Button, Group, Stack, Table, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { hospitalDate } from "@his/shared/dates";
import { formatDay } from "../../../shared/when.js";
import { fromUhidText } from "../../patients/index.js";
import { BookingDialog } from "../calendar/BookingDialog.jsx";
import { ListFeedback, PatientCell, ShowMore, pagesOf } from "../parts.jsx";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { useToBookList } from "../radiology.queries.js";
import { contrastWords, isBookable, modalityWords, priorityWords, slotWords, toBookStateWords } from "../words.js";
import { useAuth } from "../../platform/auth/index.js";

const STATE_COLOR = Object.freeze({ READY: "green", WAITING_FOR_PAYMENT: "orange", CONTRAST_CHECK: "yellow" });

export function ToBookPage() {
  const list = useToBookList();
  const { can } = useAuth();
  const items = pagesOf(list, "items");
  const [booking, setBooking] = useState(null);
  const canBook = can(RADIOLOGY_PERMISSIONS.bookingManage, { hospitalWide: true });
  return (
    <Stack maw={1200}>
      <PageHeader title="To book">
        <Text size="sm" c="dimmed">
          Imaging studies ordered by doctors and not booked yet, urgent first. A study must be paid before it can be booked. The list updates every 30 seconds.
        </Text>
      </PageHeader>
      <ListFeedback query={list} count={items.length} empty="No imaging study is waiting to be booked." />
      {items.length > 0 && (
        <Table withTableBorder aria-label="Studies to book">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Study</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Clinical question</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((i) => (
              <Table.Tr key={i.orderItemId}>
                <Table.Td>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>
                      {i.serviceName}
                    </Text>
                    {i.emergency === true && (
                      <Badge color="red" variant="filled">
                        Emergency
                      </Badge>
                    )}
                    {i.priority === "URGENT" && (
                      <Badge color="red" variant="filled">
                        {priorityWords(i.priority)}
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {modalityWords(i.modality)} · {slotWords(i.slotMinutes)} · {i.doctor?.fullName ?? "No doctor yet"} · {formatDay(i.serviceDate)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <PatientCell patient={i.patient} inpatient={i.inpatient} />
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{i.clinicalQuestion}</Text>
                  {i.usesContrast && i.contrast && (
                    <Text size="xs" c={i.contrast.status === "OK" ? "dimmed" : "orange.8"}>
                      Contrast: {contrastWords(i.contrast.status)}
                      {i.contrast.creatinine ? ` (creatinine ${i.contrast.creatinine.value} mg/dL${i.contrast.creatinine.fromUhid ? `, ${fromUhidText(i.contrast.creatinine.fromUhid)}` : ""})` : ""}
                    </Text>
                  )}
                  {i.cancelledBooking && (
                    <Text size="xs" c="dimmed">
                      An earlier booking was cancelled: {i.cancelledBooking.reason}
                    </Text>
                  )}
                  {i.missedBooking && (
                    <Text size="xs" c="dimmed">
                      Did not come on {formatDay(hospitalDate(new Date(i.missedBooking.missedAt)))}: book again
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {i.payLater === true ? (
                    <Badge variant="light" color="orange">
                      Pay later
                    </Badge>
                  ) : (
                    <Badge variant="light" color={STATE_COLOR[i.state] ?? "gray"}>
                      {toBookStateWords(i.state)}
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  {canBook && isBookable(i) && (
                    <Button size="xs" variant="light" onClick={() => setBooking(i.orderItemId)} aria-label={`Book ${i.serviceName} of ${i.patient?.fullName}`}>
                      Book
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={list} />
      {canBook && items.some((i) => i.state === "CONTRAST_CHECK") && (
        <Alert color="yellow" role="note">
          A contrast study needs a released creatinine from the last 30 days at or below 1.5 mg/dL. The study can be booked now, but Start is refused until the check passes: if the status says not cleared, ask the doctor to order kidney function tests.
        </Alert>
      )}
      <BookingDialog opened={booking !== null} onClose={() => setBooking(null)} items={items} initial={booking ? { orderItemId: booking } : undefined} />
    </Stack>
  );
}
