// Sign off (/facilities/requests/sign-off, facilities.request.sign_off): finished work waiting for the person who raised it or the ward in-charge of its unit.
// The server narrows the list to the units the login may sign off for; nobody signs off work they did (the request page says so).
import { useState } from "react";
import { NativeSelect, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListBody } from "./parts.jsx";
import { useLookups, useToSignOff } from "./requests.queries.js";

export function SignOffPage() {
  const [unitId, setUnitId] = useState("");
  const lookups = useLookups();
  const query = useToSignOff({ unitId });
  return (
    <Stack maw={1100}>
      <PageHeader title="Sign off">
        <Text size="sm" c="dimmed">
          Work the technician marked done. Check it, then sign it off as Fixed, or send it back as Not fixed with the reason.
        </Text>
      </PageHeader>
      <NativeSelect label="Unit" w={260} data={[{ value: "", label: "All my units" }, ...(lookups.data?.units ?? []).map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
      <ListBody query={query} pick="requests" label="Requests to sign off" what="the requests" empty="No work is waiting for your sign-off." />
    </Stack>
  );
}
