// My shifts and leave (/workforce/me): for every login linked to a staff record, whatever it holds. My shifts for the next 4 weeks (with Propose a swap),
// Request leave (the shifts inside the dates, with a cover picker), My leave (Withdraw while it waits), and my swaps (the ones waiting for me: Agree or
// Decline). Every route acts on the caller's own staff record, taken from the session; a login with none is told so in plain words (403 no_staff_record).
// Leave reasons are shown only here, to their owner.
import { Alert, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { MyLeaveCard } from "./MyLeaveCard.jsx";
import { MyShiftsCard } from "./MyShiftsCard.jsx";
import { RequestLeaveCard } from "./RequestLeaveCard.jsx";
import { SwapsCard } from "./SwapsCard.jsx";

export function MyShiftsPage() {
  const { user } = useAuth();
  return (
    <Stack maw={1000}>
      <PageHeader title="My shifts and leave">
        <Text size="sm" c="dimmed">
          Your own shifts, leave and swaps. Nobody else can ask for leave or a swap in your name.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you have no shifts or leave here. Ask HR.
        </Alert>
      ) : (
        <>
          <MyShiftsCard />
          <SwapsCard />
          <RequestLeaveCard />
          <MyLeaveCard />
        </>
      )}
    </Stack>
  );
}
