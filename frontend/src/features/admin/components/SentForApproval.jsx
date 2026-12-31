// What a screen says when a change was sent for approval instead of done (a
// 202 from a grant or a reset that needs a second IT administrator, or a
// professional registration waiting for a second person to verify it): pending,
// in yellow like a waiting request, never "done" in green, with a link to the
// request. The same link names a request already waiting (a 409 conflict).
import { Alert, Anchor, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

/** A link to approval request `approvalId` (a UUID; only ids go in a URL). */
export function RequestLink({ approvalId, children = "Open the request" }) {
  return (
    <Anchor component={Link} to={`/approvals/${approvalId}`} size="sm">
      {children}
    </Anchor>
  );
}

/** "Sent for approval" (or `title`, such as "Sent for verification"): `children` says what waits; onClose (optional) dismisses it. */
export function SentForApproval({ approvalId, children, onClose, title = "Sent for approval" }) {
  return (
    <Alert
      color="yellow"
      role="status"
      title={title}
      withCloseButton={Boolean(onClose)}
      onClose={onClose}
      closeButtonLabel="Dismiss"
    >
      <Stack gap={4}>
        <Text size="sm">{children}</Text>
        <RequestLink approvalId={approvalId} />
      </Stack>
    </Alert>
  );
}
