// What the three records Reviews share: a labelled fact and the "could not be read" note. The detail of GET /approvals/:id is the kind's payload
// as its describe gives it; it is read leniently (a missing field is left out, and the request's own summary is shown if nothing can be read).
import { Alert, Stack, Text } from "@mantine/core";

export function Fact({ label, children }) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </Stack>
  );
}

export const payloadOf = (detail) => detail?.payload ?? detail ?? {};

export function Unreadable({ request }) {
  return (
    <Alert color="gray" role="status">
      The request could not be read. {request?.summary ? `It says: ${request.summary}` : ""}
    </Alert>
  );
}

/** The stale note an approval's detail may carry (the record or request changed after it was asked). */
export function Stale({ detail, words, decided }) {
  if (decided || !detail?.stale) return null;
  return (
    <Alert color="red" role="alert">
      {words[detail.stale] ?? "This request can no longer be approved. Reject it."}
    </Alert>
  );
}
