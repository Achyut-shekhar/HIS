// "Staff this shift": the unit's current shift, who is rostered with their status (On leave is a word only, never why), how many are required and how
// many are absent. A card on the ward board, the ICU board and the emergency board; GET /hr/units/:unitId/shift-staff, read again every minute. It holds no
// leave reason and no phone number: the server sends none. When the caller may not read it (403/404) or there is no unit, the card shows nothing.
import { Alert, Badge, Card, Group, Loader, Stack, Text } from "@mantine/core";
import { useAuth } from "../../platform/auth/index.js";
import { formatTime } from "../../../shared/when.js";
import { attendanceStatusWords, shiftWords } from "../words.js";
import { useRosterScopes, useShiftStaff } from "../attendance/attendance.queries.js";

const COLOURS = Object.freeze({ PRESENT: "green", LATE: "yellow", ABSENT: "red", ON_LEAVE: "gray", NOT_YET: "blue" });

/**
 * unitId: the unit to show. A board that does not know its unit id (the emergency board) passes unitKind="EMERGENCY" instead; the card then takes the
 * first unit of that kind from GET /hr/roster-scopes (a person who may not read the scopes sees no card).
 */
export function StaffThisShiftCard({ unitId = null, unitKind = null }) {
  const { can } = useAuth();
  const mayRead = can("hr.roster.read") || can("hr.attendance.read");
  const lookup = !unitId && !!unitKind && can("hr.roster.read");
  const scopes = useRosterScopes({ enabled: lookup });
  const shownId = unitId ?? (lookup ? (scopes.data?.scopes ?? []).find((s) => s.kind === "UNIT" && s.unitKind === unitKind)?.id : null) ?? null;
  const query = useShiftStaff(shownId, { enabled: mayRead && !!shownId });
  if (!mayRead || (!unitId && !lookup)) return null;
  if (!shownId) return null;
  if (query.isPending) return <Loader size="xs" aria-label="Loading staff this shift" />;
  if (query.isError) {
    if (query.error?.status === 403 || query.error?.status === 404) return null;
    return (
      <Alert color="orange" role="status">
        Staff this shift could not be read. It will try again.
      </Alert>
    );
  }
  const card = query.data.card;
  return (
    <Card withBorder aria-label="Staff this shift">
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap">
          <Text fw={600}>Staff this shift</Text>
          <Text size="sm" c="dimmed">
            {shiftWords(card.shift)}, {formatTime(card.startsAt)} to {formatTime(card.endsAt)}
          </Text>
        </Group>
        {!card.rosterPublished ? (
          <Text size="sm" c="dimmed">
            There is no published roster for this week, so no staff are listed.
          </Text>
        ) : (
          <>
            <Text size="sm">
              {card.staff.length} rostered{card.required === null ? "" : `, ${card.required} required`}
              {card.absentCount > 0 ? `, ${card.absentCount} absent` : ""}
            </Text>
            {card.staff.length === 0 ? (
              <Text size="sm" c="dimmed">
                Nobody is rostered for this shift.
              </Text>
            ) : (
              <Stack gap={4} component="ul" m={0} p={0} style={{ listStyle: "none" }}>
                {card.staff.map((s) => (
                  <Group key={s.staffId} component="li" gap="xs" wrap="wrap">
                    <Text size="sm">{s.fullName}</Text>
                    {s.designation && (
                      <Text size="xs" c="dimmed">
                        {s.designation}
                      </Text>
                    )}
                    <Badge color={COLOURS[s.status] ?? "gray"} variant="light">
                      {attendanceStatusWords(s.status)}
                    </Badge>
                    {s.inAt && (
                      <Text size="xs" c="dimmed">
                        in {formatTime(s.inAt)}
                      </Text>
                    )}
                  </Group>
                ))}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}

