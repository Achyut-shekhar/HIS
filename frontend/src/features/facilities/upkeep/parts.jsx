// Small pieces of the upkeep screens: loading and error state, "Show more", the flag badges, the link to an asset and the "done by" fields. Plain text only.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, NativeSelect, SegmentedControl, Stack, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { ASSET_FLAG_LABELS } from "@his/shared/facilities-rules";
import { assetFlagWords, facilitiesRefusalText } from "../words.js";
import { useStaffPicker } from "./upkeep.queries.js";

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

const FLAG_COLOR = { PM_OVERDUE: "red", CALIBRATION_OVERDUE: "red", PM_DUE_SOON: "yellow", CALIBRATION_DUE_SOON: "yellow", CONTRACT_ENDING: "orange", NO_CONTRACT: "orange" };

/** One badge per flag of an asset or a due row. */
export function FlagBadges({ flags }) {
  const list = (flags ?? []).filter((f) => ASSET_FLAG_LABELS[f]);
  if (list.length === 0) return null;
  return (
    <Group gap={4}>
      {list.map((f) => (
        <Badge key={f} color={FLAG_COLOR[f] ?? "gray"} variant="light">
          {assetFlagWords(f)}
        </Badge>
      ))}
    </Group>
  );
}

/** The asset's code and name, linking to its page (the assets builder's route: /facilities/assets/:id). */
export function AssetLink({ asset }) {
  return (
    <Anchor component={Link} to={`/facilities/assets/${asset.id}`} size="sm">
      <span className="his-mono">{asset.code}</span> {asset.name}
    </Anchor>
  );
}

/** "3 days overdue", "Due today", "Due in 5 days". */
export function daysLeftText(days) {
  if (days < 0) return `${-days} ${-days === 1 ? "day" : "days"} overdue`;
  if (days === 0) return "Due today";
  return `Due in ${days} ${days === 1 ? "day" : "days"}`;
}

/** "2 h 05 min" for downtime minutes. */
export function minutesText(total) {
  const m = Math.max(0, Math.round(total));
  const h = Math.floor(m / 60);
  const rest = String(m % 60).padStart(2, "0");
  return h > 0 ? `${h} h ${rest} min` : `${m} min`;
}

/**
 * "Done by": our own staff (search by name or number, then choose) or a vendor's name. value: { doneByKind, doneByStaffId, vendorName }; onChange(patch).
 * Searching sends the typed text in a POST body only.
 */
export function DoneByFields({ value, onChange, disabled }) {
  const [q, setQ] = useState("");
  const staff = useStaffPicker(value.doneByKind === "INTERNAL" ? q : "");
  const found = staff.data?.staff ?? [];
  return (
    <Stack gap="xs">
      <SegmentedControl
        aria-label="Done by"
        data={[
          { value: "INTERNAL", label: "Our staff" },
          { value: "VENDOR", label: "A vendor" },
        ]}
        value={value.doneByKind}
        onChange={(kind) => onChange({ doneByKind: kind, doneByStaffId: null, vendorName: null })}
        disabled={disabled}
      />
      {value.doneByKind === "INTERNAL" ? (
        <>
          <TextInput label="Find the person" description="Type at least 2 letters of the name or employee number" name="staffSearch" value={q} onChange={(e) => setQ(e.currentTarget.value)} disabled={disabled} autoComplete="off" />
          {found.length > 0 && (
            <NativeSelect
              label="Person"
              name="doneByStaffId"
              data={[{ value: "", label: "Choose the person" }, ...found.map((s) => ({ value: s.id, label: `${s.fullName} (${s.employeeNo})` }))]}
              value={value.doneByStaffId ?? ""}
              onChange={(e) => onChange({ doneByStaffId: e.currentTarget.value || null })}
              disabled={disabled}
            />
          )}
        </>
      ) : (
        <TextInput label="Vendor's name" name="vendorName" maxLength={120} value={value.vendorName ?? ""} onChange={(e) => onChange({ vendorName: e.currentTarget.value || null })} disabled={disabled} />
      )}
    </Stack>
  );
}
