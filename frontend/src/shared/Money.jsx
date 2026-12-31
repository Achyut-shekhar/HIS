// Money on screen: the rupee sign and formatPaise (Indian grouping, two
// decimals), in tabular figures so amounts line up in tables. Amounts are
// integer paise from the API; they are never divided or turned into floats
// here (shared/src/money.js does the only conversion).
import { Text } from "@mantine/core";
import { formatRupees } from "./rupees.js";

export { formatRupees, RUPEE } from "./rupees.js";

/** An amount in paise, or `empty` (a dash by default) when there is none. */
export function Money({ paise, empty = "-", ...props }) {
  const none = paise === null || paise === undefined;
  return (
    <Text span inherit style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }} {...props}>
      {none ? empty : formatRupees(paise)}
    </Text>
  );
}
