// One labelled fact in a review ("Patient: ..."), shared by the discount and refund reviews.
import { Text } from "@mantine/core";

export function Fact({ label, children }) {
  return (
    <Text size="sm" component="div">
      <Text span fw={600}>
        {label}:
      </Text>{" "}
      {children}
    </Text>
  );
}
