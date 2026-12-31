// End downtime early. Sends the downtime's version; a stale one is read again.
import { Button, Text } from "@mantine/core";
import { useEndDowntime } from "../radiology.queries.js";
import { radiologyRefusalText } from "../words.js";

export function EndDowntimeButton({ machineId, downtime }) {
  const end = useEndDowntime(machineId, downtime.id);
  return (
    <>
      <Button size="xs" variant="white" loading={end.isPending} onClick={() => end.mutate({ version: downtime.version })} aria-label={`End downtime of ${downtime.reason}`}>
        End downtime
      </Button>
      {end.isError && (
        <Text size="xs" role="alert">
          {radiologyRefusalText(end.error)}
        </Text>
      )}
    </>
  );
}
