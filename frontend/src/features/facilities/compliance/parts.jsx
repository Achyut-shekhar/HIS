// Small pieces of the licence and duty screens: loading and error state, "Show more", the flag badges, the owner and unit pickers, the guard for a screen that
// two permissions open, and the day texts. Plain text only; nothing typed reaches an address or a key.
import { Alert, Badge, Button, Center, Group, Loader, NativeSelect } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { complianceFlagWords, facilitiesRefusalText } from "../words.js";
import { useComplianceLookups } from "./compliance.queries.js";

export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {facilitiesRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Group>
      <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
        Show more
      </Button>
    </Group>
  );
}

/** A route guard that lets in a login holding ANY of the codes (the licence page also opens for an owner who holds only the work permission). */
export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide: true }))) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}

const FLAG_COLOR = { EXPIRED: "red", EXPIRING_7: "red", EXPIRING_30: "orange", RENEWAL_DUE: "yellow", RENEWAL_STARTED: "blue", NO_EXPIRY: "gray", OVERDUE: "red", DUE_SOON: "yellow" };

/** One badge per flag of a licence or a duty. */
export function FlagBadges({ flags }) {
  if (!flags || flags.length === 0) return null;
  return (
    <Group gap={4}>
      {flags.map((f) => (
        <Badge key={f} color={FLAG_COLOR[f] ?? "gray"} variant="light">
          {complianceFlagWords(f)}
        </Badge>
      ))}
    </Group>
  );
}

export const personText = (staff) => (staff ? `${staff.fullName} (${staff.employeeNo})` : "No owner");

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Words for the days left to an expiry or due date. */
export function daysLeftText(days) {
  if (days === null || days === undefined) return "";
  if (days < 0) return `${plural(-days, "day", "days")} overdue`;
  if (days === 0) return "Today";
  return `In ${plural(days, "day", "days")}`;
}

/** The owner picker: people the server lists as able to own licences and duties. blank = the words for choosing nobody (null: nobody is a choice only when blank is given). */
export function OwnerSelect({ label = "Owner", value, onChange, blank = "All owners", disabled = false, w = 240, name }) {
  const lookups = useComplianceLookups();
  const owners = lookups.data?.owners ?? [];
  const data = [...(blank === null ? [] : [{ value: "", label: blank }]), ...owners.map((o) => ({ value: o.id, label: personText(o) }))];
  return <NativeSelect label={label} name={name} data={data} value={value} onChange={(e) => onChange(e.currentTarget.value)} disabled={disabled} w={w} />;
}

export function UnitSelect({ label = "Unit", value, onChange, blank = "All units", disabled = false, w = 220 }) {
  const lookups = useComplianceLookups();
  const units = lookups.data?.units ?? [];
  return <NativeSelect label={label} data={[{ value: "", label: blank }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={value} onChange={(e) => onChange(e.currentTarget.value)} disabled={disabled} w={w} />;
}
