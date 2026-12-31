// Print slip for one booking: prints the slip already read when it is given (just
// booked), else reads it (GET /radiology/bookings/:id/slip) and then prints.
import { useEffect, useRef, useState } from "react";
import { Button, Text } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { useBookingSlip } from "../radiology.queries.js";
import { radiologyRefusalText } from "../words.js";
import { AppointmentSlip } from "./AppointmentSlip.jsx";

export function PrintSlipButton({ bookingId, slip: given, size = "xs", ariaLabel }) {
  const [wanted, setWanted] = useState(false);
  const read = useBookingSlip(bookingId, { enabled: wanted && !given });
  const slip = given ?? read.data?.slip;
  const { printing, print } = usePrint();
  const timer = useRef(null);
  useEffect(() => {
    if (!wanted || !slip) return;
    setWanted(false);
    // Not inside the effect: print() renders the slip with flushSync, which React refuses during an effect.
    timer.current = setTimeout(() => print("slip"), 0);
  }, [wanted, slip, print]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <Button size={size} variant="light" aria-label={ariaLabel} leftSection={<IconPrinter size={14} aria-hidden="true" />} loading={wanted && read.isFetching} onClick={() => (slip ? print("slip") : setWanted(true))}>
        Print slip
      </Button>
      {read.isError && (
        <Text size="xs" c="red" role="alert">
          {radiologyRefusalText(read.error)}
        </Text>
      )}
      {printing === "slip" && slip && (
        <PrintRoot>
          <AppointmentSlip slip={slip} />
        </PrintRoot>
      )}
    </>
  );
}
