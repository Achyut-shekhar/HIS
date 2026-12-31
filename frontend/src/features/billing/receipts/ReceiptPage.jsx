// One receipt (GET /billing/receipts/:id), for the cashier: the receipt
// slip, with Print receipt, and the visit's token slip, with Print token
// (the token is issued with the receipt). Both print from this screen
// (shared/print.jsx): nothing about the patient goes in the address.
import { Alert, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { Link, useLocation, useParams } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { TokenSlip, useVisit } from "../../opd/index.js";
import { CASHIER } from "../crumbs.js";
import { useReceipt } from "../payments.queries.js";
import { isDepositReceipt, ReceiptSlip } from "./ReceiptSlip.jsx";

export function ReceiptPage() {
  const { receiptId } = useParams();
  const valid = isUuid(receiptId);
  const query = useReceipt(receiptId, { enabled: valid });
  const receipt = query.data;
  const visitId = receipt?.visit?.id;
  const deposit = isDepositReceipt(receipt);
  // A deposit receipt belongs to an inpatient encounter, not an OPD visit: the token slip needs the visit only for payments.
  const visit = useVisit(visitId, { enabled: isUuid(visitId) && !deposit });
  const location = useLocation();
  const { printing, print } = usePrint();
  const token = visit.data?.token ? visit.data : null;

  const header = (
    <PageHeader
      title={deposit ? "Deposit receipt" : "Receipt"}
      parents={deposit ? [{ label: "Deposits", to: "/billing/deposits" }] : [CASHIER]}
      action={
        receipt && (
          <>
            <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={() => print("receipt")}>
              Print receipt
            </Button>
            {!deposit && token && (
              <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} variant="default" onClick={() => print("token")}>
                Print token
              </Button>
            )}
          </>
        )
      }
    />
  );

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no receipt at this address.
        </Alert>
      </Stack>
    );
  }
  if (!receipt) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{describeError(query.error).message}</Text>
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

  return (
    <Stack maw={900}>
      {header}
      {location.state?.justCollected === true && (
        <Alert color="green" title={deposit ? "Deposit taken" : "Payment taken"} role="status">
          {deposit
            ? "Print the deposit receipt for the patient's family."
            : location.state?.forMedicines === true
            ? "Print the receipt for the medicines. The pharmacist hands them over."
            : location.state?.forOrders === true
              ? "Print the receipt for the tests and procedures."
              : token ? `Print the receipt and the token (token ${token.token.no}), and send the patient to ${token.doctor.fullName}.` : "Print the receipt."}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card withBorder>
          <Stack gap="xs">
            <Title order={3} size="h4">
              Receipt slip
            </Title>
            <ReceiptSlip receipt={receipt} />
          </Stack>
        </Card>
        {!deposit && (
        <Card withBorder>
          <Stack gap="xs">
            <Title order={3} size="h4">
              Token slip
            </Title>
            {visit.isPending && isUuid(visitId) && <Loader size="sm" />}
            {visit.error && <Text size="sm">{describeError(visit.error).message}</Text>}
            {token ? <TokenSlip visit={token} /> : visit.data && <Text size="sm">This visit has no token.</Text>}
          </Stack>
        </Card>
        )}
      </SimpleGrid>
      <Group>
        {deposit ? (
          <Button component={Link} to="/billing/deposits" variant="default">
            Back to deposits
          </Button>
        ) : (
          <Button component={Link} to="/billing/cashier" variant="default">
            Back to fees due
          </Button>
        )}
        {!deposit && isUuid(visitId) && (
          <Button component={Link} to={`/opd/visits/${visitId}/bill`} variant="default">
            OPD bill
          </Button>
        )}
      </Group>
      {printing === "receipt" && (
        <PrintRoot>
          <ReceiptSlip receipt={receipt} />
        </PrintRoot>
      )}
      {printing === "token" && token && !deposit && (
        <PrintRoot>
          <TokenSlip visit={token} />
        </PrintRoot>
      )}
    </Stack>
  );
}
