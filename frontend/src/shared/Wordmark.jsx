// The app's name as text, in navy as AttendX's app titles: "GEIMS" heavier,
// then "HIS". Text only, no logo or image.
import { Text } from "@mantine/core";

export function Wordmark({ size = "xl" }) {
  return (
    <Text component="span" fw={700} size={size} c="navy.6" style={{ letterSpacing: "0.02em", whiteSpace: "nowrap" }}>
      <Text component="span" inherit fw={800}>
        GEIMS
      </Text>{" "}
      HIS
    </Text>
  );
}
