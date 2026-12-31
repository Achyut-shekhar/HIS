// Report a fault (/facilities/requests/new): every login linked to a staff record (the staff id comes from the session, never from the form). The unit, the
// Exact place (not a patient's name), the kind of work, an optional asset of that unit (choosing a biomedical one makes the kind Biomedical equipment), what is
// wrong, a suggested priority (the facilities manager decides the final one) and an optional photo, sent on its own route after the request is raised. One
// Idempotency-Key per attempt. If the photo cannot be added the request still exists: the page opens it, where the photo can be added again.
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { useNavigate } from "react-router";
import { PLACE_MAX, DESCRIPTION_MAX, PRIORITIES, REQUEST_CATEGORIES, raiseRequest } from "@his/shared/contracts/facilities";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { facilitiesRefusalText, priorityWords, requestCategoryWords } from "../words.js";
import { PhotoPicker } from "./PhotoPicker.jsx";
import { QueryState } from "./parts.jsx";
import { useLookupAssets, useLookups, useRaiseRequest, useUploadPhoto } from "./requests.queries.js";

export function ReportFaultPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const lookups = useLookups();
  const raise = useRaiseRequest();
  const upload = useUploadPhoto();
  const attempt = useAttemptKey();
  const [unitId, setUnitId] = useState("");
  const [place, setPlace] = useState("");
  const [category, setCategory] = useState("");
  const [assetId, setAssetId] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [photo, setPhoto] = useState(null);
  const [problem, setProblem] = useState(null);
  const assets = useLookupAssets(unitId);
  const assetList = assets.data?.assets ?? [];
  const chosenAsset = assetList.find((a) => a.id === assetId) ?? null;
  const biomedical = chosenAsset?.kind === "BIOMEDICAL";
  const effectiveCategory = biomedical ? "BIOMEDICAL" : category;
  const pending = raise.isPending || upload.isPending;

  function chooseUnit(e) {
    setUnitId(e.currentTarget.value);
    setAssetId("");
  }

  function submit(e) {
    e.preventDefault();
    raise.reset();
    const parsed = raiseRequest.safeParse({ unitId, place: place.trim(), category: effectiveCategory, assetId, description: description.trim(), priority });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    raise.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: async ({ request }) => {
          attempt.renew();
          if (photo) {
            try {
              await upload.mutateAsync({ id: request.id, file: photo });
            } catch {
              // The request exists: its page offers the photo again (Add a photo) while it is still New.
              navigate(`/facilities/requests/${request.id}`);
              return;
            }
          }
          navigate(`/facilities/requests/${request.id}`);
        },
      },
    );
  }

  return (
    <Stack maw={720}>
      <PageHeader title="Report a fault" parents={[{ label: "My maintenance requests", to: "/facilities/requests/mine" }]}>
        <Text size="sm" c="dimmed">
          Tell maintenance what is wrong and where. Do not write patient names in the place or the description.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you cannot report a fault here. Ask HR.
        </Alert>
      ) : (
        <Card withBorder component="form" onSubmit={submit} noValidate>
          <Stack gap="sm">
            <QueryState query={lookups} what="the units" />
            <NativeSelect
              label="Unit"
              name="unitId"
              withAsterisk
              data={[{ value: "", label: "Choose the unit" }, ...(lookups.data?.units ?? []).map((u) => ({ value: u.id, label: u.name }))]}
              value={unitId}
              onChange={chooseUnit}
              disabled={pending}
            />
            <TextInput label="Exact place" description="For example Room 4, bathroom. Do not write patient names." name="place" withAsterisk value={place} onChange={(e) => setPlace(e.currentTarget.value)} maxLength={PLACE_MAX} disabled={pending} />
            <NativeSelect
              label="Asset"
              description="Optional. Equipment of this unit that is faulty."
              name="assetId"
              data={[{ value: "", label: unitId ? "No particular asset" : "Choose the unit first" }, ...assetList.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))]}
              value={assetId}
              onChange={(e) => setAssetId(e.currentTarget.value)}
              disabled={pending || !unitId}
            />
            <NativeSelect
              label="Kind of work"
              name="category"
              withAsterisk
              description={biomedical ? "Biomedical equipment is always reported as Biomedical equipment." : undefined}
              data={[{ value: "", label: "Choose the kind of work" }, ...REQUEST_CATEGORIES.map((c) => ({ value: c, label: requestCategoryWords(c) }))]}
              value={effectiveCategory}
              onChange={(e) => setCategory(e.currentTarget.value)}
              disabled={pending || biomedical}
            />
            <Textarea label="What is wrong" description="Do not write patient names." name="description" withAsterisk autosize minRows={3} value={description} onChange={(e) => setDescription(e.currentTarget.value)} maxLength={DESCRIPTION_MAX} disabled={pending} />
            <NativeSelect
              label="Suggested priority"
              description="The facilities manager decides the final priority."
              name="priority"
              data={PRIORITIES.map((p) => ({ value: p, label: priorityWords(p) }))}
              value={priority}
              onChange={(e) => setPriority(e.currentTarget.value)}
              disabled={pending}
            />
            <PhotoPicker file={photo} onChange={setPhoto} disabled={pending} />
            {(problem || raise.isError) && (
              <Alert color="red" role="alert">
                {problem ?? facilitiesRefusalText(raise.error)}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button type="submit" loading={pending}>
                Raise request
              </Button>
            </Group>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
