// My work (/facilities/requests/work, facilities.request.work): the requests assigned to me, open ones first by default.
import { useState } from "react";
import { NativeSelect, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListBody } from "./parts.jsx";
import { useMyWork } from "./requests.queries.js";

const STATES = [
  { value: "OPEN", label: "To do" },
  { value: "WAITING_FOR_SIGN_OFF", label: "Waiting for sign-off" },
  { value: "ALL", label: "All" },
];

export function MyWorkPage() {
  const [state, setState] = useState("OPEN");
  const query = useMyWork({ state });
  return (
    <Stack maw={1100}>
      <PageHeader title="My work">
        <Text size="sm" c="dimmed">
          The requests assigned to you. Open one to start work, flag that you wait for parts, or mark the work done.
        </Text>
      </PageHeader>
      <NativeSelect label="Show" w={220} data={STATES} value={state} onChange={(e) => setState(e.currentTarget.value)} />
      <ListBody query={query} pick="requests" label="My work" what="your work" empty="Nothing is assigned to you here." />
    </Stack>
  );
}
