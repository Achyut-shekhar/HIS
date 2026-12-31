// A signed amount (the balance of a stay can be negative: the patient owes). The shared Money component refuses a negative
// amount, so the sign is split off here and the size is shown through the same shared helper. Integer paise only.
import { Text } from "@mantine/core";
import { formatRupees } from "../../../shared/rupees.js";

/** "-" + the rupee text for a negative amount, else the rupee text. Throws on anything but a safe integer, like formatRupees. */
export function formatSignedRupees(paise) {
  if (!Number.isSafeInteger(paise)) throw new TypeError("a signed amount must be whole paise");
  return paise < 0 ? `-${formatRupees(-paise)}` : formatRupees(paise);
}

export function SignedMoney({ paise, empty = "-", ...props }) {
  const none = paise === null || paise === undefined;
  return (
    <Text span inherit style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }} {...props}>
      {none ? empty : formatSignedRupees(paise)}
    </Text>
  );
}
