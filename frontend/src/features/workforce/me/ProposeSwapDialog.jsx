// Propose a swap for one of my shifts: the people of the same roster who are not on leave, with their own shifts (POST /hr/swaps/options). Choose the
// person, then either "Take my shift, give nothing back" or one of their shifts in exchange. The other person must agree, then the roster's keeper approves;
// the shifts stay as they are until then. One Idempotency-Key per attempt.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Stack, Text, Title } from "@mantine/core";
import { proposeSwapRequest } from "@his/shared/contracts/workforce";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useProposeSwap, useSwapOptions } from "../leave/leave.queries.js";
import { dayAndShift, QueryState, swapRefusalText, timesOf } from "../leave/parts.jsx";

export function ProposeSwapDialog({ shift, onClose }) {
  const options = useSwapOptions(shift.entryId);
  const propose = useProposeSwap();
  const attempt = useAttemptKey();
  const [partnerId, setPartnerId] = useState("");
  const [partnerEntryId, setPartnerEntryId] = useState("");
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState(null);
  const partners = options.data?.partners ?? [];
  const partner = partners.find((p) => p.staff.id === partnerId);

  function submit() {
    if (propose.isPending) return;
    const parsed = proposeSwapRequest.safeParse({ entryId: shift.entryId, partnerStaffId: partnerId, partnerEntryId: partnerEntryId === "" ? null : partnerEntryId });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    propose.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); setSent(true); } });
  }

  return (
    <Modal
      opened
      centered
      size="lg"
      closeOnClickOutside={false}
      onClose={() => !propose.isPending && onClose()}
      title={
        <Title order={4} component="span">
          Propose a swap
        </Title>
      }
    >
      {sent ? (
        <Stack>
          <Alert color="green" role="status">
            The swap was proposed. It waits for {partner?.staff.fullName ?? "the other person"} to agree under My shifts and leave. Your shift stays yours until the swap is approved.
          </Alert>
          <Group justify="flex-end">
            <Button onClick={onClose}>Close</Button>
          </Group>
        </Stack>
      ) : (
        <form
          noValidate
          aria-label="Propose a swap"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Stack>
            <Text size="sm">
              Your shift: {dayAndShift(shift)}, {timesOf(shift)} ({shift.scopeName}). The other person agrees first, then the roster&apos;s keeper approves.
            </Text>
            <QueryState query={options} what="the people you could swap with" />
            {options.isSuccess && partners.length === 0 && (
              <Alert color="gray" role="status">
                No one on this roster can swap with you for this shift.
              </Alert>
            )}
            {partners.length > 0 && (
              <>
                <NativeSelect
                  label="Swap with"
                  data={[{ value: "", label: "Choose a person" }, ...partners.map((p) => ({ value: p.staff.id, label: p.staff.fullName }))]}
                  value={partnerId}
                  onChange={(e) => {
                    setPartnerId(e.currentTarget.value);
                    setPartnerEntryId("");
                  }}
                  disabled={propose.isPending}
                />
                {partner && (
                  <NativeSelect
                    label="In return"
                    data={[
                      { value: "", label: "They take my shift and give nothing back" },
                      ...partner.shifts.map((s) => ({ value: s.entryId, label: `Their shift: ${dayAndShift(s)}, ${timesOf(s)}` })),
                    ]}
                    value={partnerEntryId}
                    onChange={(e) => setPartnerEntryId(e.currentTarget.value)}
                    disabled={propose.isPending}
                  />
                )}
              </>
            )}
            {problem && (
              <Alert color="red" role="alert">
                {problem}
              </Alert>
            )}
            {propose.isError && (
              <Alert color="red" role="alert">
                {swapRefusalText(propose.error)}
              </Alert>
            )}
            <Group justify="space-between">
              <Button type="button" variant="subtle" color="gray" onClick={onClose} disabled={propose.isPending}>
                Cancel
              </Button>
              <Button type="submit" loading={propose.isPending} disabled={partners.length === 0}>
                Propose swap
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
