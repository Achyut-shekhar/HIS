// Register asset (/facilities/assets/new, facilities.asset.manage): the kind, the asset's details and its location (a unit and the exact place). The code is
// made by the server (BME-nnnnn or FAC-nnnnn). Checked here with the shared schema; the server decides which kind this person may add. One Idempotency-Key per
// attempt.
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { useNavigate } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { createAssetRequest } from "@his/shared/contracts/facilities";
import { ASSET_KINDS } from "@his/shared/facilities-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { assetKindWords, facilitiesRefusalText } from "../words.js";
import { useCreateAsset, useFacilityLookups } from "./assets.queries.js";
import { AssetFields, bodyOf, QueryState, unitOptions } from "./parts.jsx";

/** The asset kinds a login's roles may add: facilities_manager FACILITY, biomedical_engineer BIOMEDICAL; both kinds when neither role is known (the server decides). */
export function kindsFor(roles) {
  const codes = new Set((roles ?? []).map((r) => (typeof r === "string" ? r : r?.code)));
  const kinds = ASSET_KINDS.filter((k) => (k === "FACILITY" ? codes.has("facilities_manager") : codes.has("biomedical_engineer")));
  return kinds.length > 0 ? kinds : [...ASSET_KINDS];
}

const EMPTY = { name: "", category: "", make: "", model: "", serialNumber: "", criticality: "NORMAL", commissionedOn: "", pmEveryMonths: "", calibrationEveryMonths: "" };

export function RegisterAssetPage() {
  const navigate = useNavigate();
  const lookups = useFacilityLookups();
  const create = useCreateAsset();
  const attempt = useAttemptKey();
  const { roles } = useAuth();
  // The server lets a facilities manager add facility assets and a biomedical engineer add biomedical equipment: offer only the kind(s) this login may save.
  const kinds = kindsFor(roles);
  const [kind, setKind] = useState(kinds[0]);
  const [values, setValues] = useState(EMPTY);
  const [unitId, setUnitId] = useState("");
  const [place, setPlace] = useState("");
  const [problem, setProblem] = useState(null);
  const set = (name, value) => setValues((v) => ({ ...v, [name]: value }));

  function submit(e) {
    e.preventDefault();
    create.reset();
    const parsed = createAssetRequest.safeParse({ kind, ...bodyOf(values), unitId, place: place.trim() });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    create.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          navigate(`/facilities/assets/${answer.asset.id}`);
        },
      },
    );
  }

  const pending = create.isPending;
  return (
    <Stack maw={640}>
      <PageHeader title="Register asset" parents={[{ label: "Assets", to: "/facilities/assets" }]} />
      <QueryState query={lookups} what="units" />
      <Card withBorder>
        <form onSubmit={submit} noValidate>
          <Stack gap="sm">
            <NativeSelect
              label="Kind"
              data={kinds.map((k) => ({ value: k, label: assetKindWords(k) }))}
              value={kind}
              onChange={(e) => {
                setKind(e.currentTarget.value);
                set("category", "");
              }}
              disabled={pending}
            />
            <AssetFields values={values} set={set} kind={kind} disabled={pending} />
            <NativeSelect label="Unit" withAsterisk data={unitOptions(lookups.data?.units)} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} disabled={pending} />
            <TextInput label="Exact place" withAsterisk description="For example Room 4, bathroom. Do not write patient names." maxLength={120} value={place} onChange={(e) => setPlace(e.currentTarget.value)} disabled={pending} />
            {(problem || create.isError) && (
              <Alert color="red" role="alert">
                {problem ?? facilitiesRefusalText(create.error)}
              </Alert>
            )}
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                The asset code is made when you save.
              </Text>
              <Button type="submit" loading={pending}>
                Save asset
              </Button>
            </Group>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
