// Swaps (GET /hr/me/swaps): the ones waiting for ME (Agree, Decline), the ones I agreed to (the approval request is mine, so only I can Withdraw it while it
// waits for the keeper) and the ones I proposed (Withdraw while the partner has not answered). Agreeing raises an approval request for the roster's keeper;
// nothing changes on the roster until that is approved. Which button shows is the server's youCan flag.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useAgreeSwap, useDeclineSwap, useMySwaps, useWithdrawRequest, useWithdrawSwap } from "../leave/leave.queries.js";
import { dayAndShift, QueryState, SwapStatusBadge, swapRefusalText, timesOf } from "../leave/parts.jsx";
import { workforceRefusalText } from "../words.js";

/** What a swap moves, in one line each: what the proposer gives and what they get back. */
export function SwapSummary({ swap }) {
  return (
    <Stack gap={2}>
      <Text size="sm">
        {swap.proposer.fullName} gives {dayAndShift(swap.give)}, {timesOf(swap.give)} ({swap.give.scopeName})
      </Text>
      <Text size="sm">
        {swap.take
          ? `${swap.partner.fullName} gives ${dayAndShift(swap.take)}, ${timesOf(swap.take)}`
          : `${swap.partner.fullName} takes the shift and gives nothing back`}
      </Text>
    </Stack>
  );
}

export function SwapsCard() {
  const { user } = useAuth();
  const swaps = useMySwaps();
  const agree = useAgreeSwap();
  const decline = useDeclineSwap();
  const withdrawProposed = useWithdrawSwap();
  const withdrawAgreed = useWithdrawRequest();
  const [declining, setDeclining] = useState(null);
  const [note, setNote] = useState("");
  const rows = swaps.data?.swaps ?? [];
  const forMe = rows.filter((s) => s.partner.id === user.staffId && (s.youCan.agree || s.youCan.decline));
  const agreedByMe = rows.filter((s) => s.partner.id === user.staffId && s.status === "AGREED");
  const mine = rows.filter((s) => s.proposer.id === user.staffId);
  const failed = [agree, withdrawProposed, withdrawAgreed].find((m) => m.isError);

  return (
    <Card withBorder aria-label="Swaps">
      <Stack gap="md">
        <Title order={3} size="h4">
          Swaps
        </Title>
        <QueryState query={swaps} what="your swaps" />
        {failed && (
          <Alert color="red" role="alert">
            {swapRefusalText(failed.error)}
          </Alert>
        )}

        <Stack gap="xs">
          <Text fw={600}>Swaps waiting for me</Text>
          {swaps.isSuccess && forMe.length === 0 && (
            <Text size="sm" c="dimmed" role="status">
              No one is waiting for your answer.
            </Text>
          )}
          {forMe.length > 0 && (
            <Table withTableBorder aria-label="Swaps waiting for me">
              <Table.Tbody>
                {forMe.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>
                      <SwapSummary swap={s} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {s.youCan.agree && (
                          <Button size="xs" loading={agree.isPending && agree.variables?.id === s.id} onClick={() => agree.mutate({ id: s.id, body: {} })}>
                            Agree
                          </Button>
                        )}
                        {s.youCan.decline && (
                          <Button
                            size="xs"
                            variant="light"
                            color="red"
                            onClick={() => {
                              setNote("");
                              setDeclining(s);
                            }}
                          >
                            Decline
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>

        {agreedByMe.length > 0 && (
          <Stack gap="xs">
            <Text fw={600}>Swaps I agreed to</Text>
            <Table withTableBorder aria-label="Swaps I agreed to">
              <Table.Tbody>
                {agreedByMe.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>
                      <SwapSummary swap={s} />
                    </Table.Td>
                    <Table.Td>
                      <SwapStatusBadge status={s.status} />
                    </Table.Td>
                    <Table.Td>
                      {s.youCan.withdraw && s.approvalRequestId && (
                        <Button
                          size="xs"
                          variant="light"
                          color="red"
                          aria-label={`Withdraw my agreement to the swap for ${dayAndShift(s.give)}`}
                          loading={withdrawAgreed.isPending && withdrawAgreed.variables?.requestId === s.approvalRequestId}
                          onClick={() => withdrawAgreed.mutate({ requestId: s.approvalRequestId })}
                        >
                          Withdraw
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        )}

        <Stack gap="xs">
          <Text fw={600}>Swaps I proposed</Text>
          {swaps.isSuccess && mine.length === 0 && (
            <Text size="sm" c="dimmed" role="status">
              You have not proposed a swap.
            </Text>
          )}
          {mine.length > 0 && (
            <Table withTableBorder aria-label="Swaps I proposed">
              <Table.Tbody>
                {mine.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>
                      <SwapSummary swap={s} />
                    </Table.Td>
                    <Table.Td>
                      <SwapStatusBadge status={s.status} />
                    </Table.Td>
                    <Table.Td>
                      {s.status === "PROPOSED" && s.youCan.withdraw && (
                        <Button
                          size="xs"
                          variant="light"
                          color="red"
                          aria-label={`Withdraw the swap for ${dayAndShift(s.give)}`}
                          onClick={() => withdrawProposed.mutate({ id: s.id, body: {} })}
                        >
                          Withdraw
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Stack>

      <ConfirmDialog
        opened={declining !== null}
        title="Decline this swap?"
        confirmLabel="Decline the swap"
        cancelLabel="Keep it open"
        tone="danger"
        pending={decline.isPending}
        error={decline.isError ? workforceRefusalText(decline.error) : null}
        onCancel={() => {
          setDeclining(null);
          decline.reset();
        }}
        onConfirm={() => decline.mutate({ id: declining.id, body: { note: note.trim() === "" ? null : note.trim() } }, { onSuccess: () => setDeclining(null) })}
      >
        <Stack gap="xs">
          {declining && <SwapSummary swap={declining} />}
          <Textarea label="Note for the other person (optional)" maxLength={200} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        </Stack>
      </ConfirmDialog>
    </Card>
  );
}
