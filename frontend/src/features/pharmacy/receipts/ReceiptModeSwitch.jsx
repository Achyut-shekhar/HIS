// The goods receipt's two kinds, side by side: Without an order (the OPD pharmacy and the OT store) and Against an order (the main store).
import { Button, Group } from "@mantine/core";
import { Link } from "react-router";

/** `mode` is "direct" or "order": the one shown. */
export function ReceiptModeSwitch({ mode }) {
  return (
    <Group gap="xs" role="group" aria-label="Kind of goods receipt">
      <Button component={Link} to="/pharmacy/goods-receipts" variant={mode === "direct" ? "filled" : "default"} size="xs" aria-current={mode === "direct" ? "page" : undefined}>
        Without an order
      </Button>
      <Button component={Link} to="/pharmacy/goods-receipts/against-order" variant={mode === "order" ? "filled" : "default"} size="xs" aria-current={mode === "order" ? "page" : undefined}>
        Against an order
      </Button>
    </Group>
  );
}
