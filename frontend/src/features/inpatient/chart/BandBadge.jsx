// The early-warning band as a coloured badge. Written out here: the colour contrast check reads the names in the file.
import { Badge } from "@mantine/core";
import { bandWords } from "./chart-words.js";

const BAND_COLOR = Object.freeze({ ZERO: "gray", LOW: "green", LOW_MEDIUM: "yellow", MEDIUM: "orange", HIGH: "red" });

/** band: an EWS band (null: nothing is shown). */
export function BandBadge({ band, size = "sm" }) {
  if (!band) return null;
  return (
    <Badge color={BAND_COLOR[band] ?? "gray"} variant="light" size={size}>
      {bandWords(band)}
    </Badge>
  );
}
