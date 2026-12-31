// One paid refund's voucher (/billing/cashier/refunds/:refundId, GET
// /billing/refunds/:id), for the cashier: the voucher with Print voucher
// (shared/print.jsx): nothing about the patient goes in the address.
import {
  Alert,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { Link, useLocation, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { useRefund } from "../adjustments.queries.js";
import { CASHIER } from "../crumbs.js";
import { RefundVoucherSlip } from "./RefundVoucherSlip.jsx";

export function RefundVoucherPage() {
  const { refundId } = useParams();
  const valid = isUuid(refundId);
  const query = useRefund(refundId, { enabled: valid });
  const location = useLocation();
  const { printing, print } = usePrint();
  const refund = query.data;
  const paid = refund?.status === "PAID";

  const header = (
    <PageHeader
      title="Refund voucher"
      parents={[CASHIER]}
      action={
        paid && (
          <Button
            leftSection={<IconPrinter size={16} aria-hidden="true" />}
            onClick={() => print("voucher")}
          >
            Print voucher
          </Button>
        )
      }
    />
  );

  if (
    !valid ||
    query.error?.code === PROBLEM.NOT_FOUND ||
    query.error?.code === PROBLEM.VALIDATION_FAILED
  ) {
    return (
      <Stack maw={700}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no refund voucher at this address.
        </Alert>
      </Stack>
    );
  }
  if (!refund) {
    return (
      <Stack maw={700}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }
  return (
    <Stack maw={700}>
      {header}
      {location.state?.justPaid === true && (
        <Alert color="green" title="Refund paid" role="status">
          Print the voucher and give it to the patient with the money.
        </Alert>
      )}
      {!paid && (
        <Alert color="orange" role="status">
          This refund has not been paid yet, so it has no voucher. Pay it from
          Refunds to pay on the Cashier screen.
        </Alert>
      )}
      {paid && (
        <Card withBorder>
          <Stack gap="xs">
            <Title order={3} size="h4">
              Voucher
            </Title>
            <RefundVoucherSlip refund={refund} />
          </Stack>
        </Card>
      )}
      <Group>
        <Button component={Link} to="/billing/cashier" variant="default">
          Back to the cashier
        </Button>
      </Group>
      {printing === "voucher" && paid && (
        <PrintRoot>
          <RefundVoucherSlip refund={refund} />
        </PrintRoot>
      )}
    </Stack>
  );
}
