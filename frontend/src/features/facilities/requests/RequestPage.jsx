// One request (/facilities/requests/:id): what and where, its state with the flags (Repeat fault, Overdue, Escalated), the time limits in force, the photo (read
// from the authenticated GET as a Blob and shown from an object URL, revoked when the screen closes), the work done, every step with who and when, and the
// buttons the server's youCan flags allow. The server answers 404 to anyone who may not see it, and the page says so.
import { useEffect, useState } from "react";
import { Anchor, Button, Card, Group, Image, List, Stack, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { facilitiesRefusalText, requestCategoryWords, requestEventWords } from "../words.js";
import { LogBreakdownDialog } from "../upkeep/dialogs.jsx";
import { PhotoPicker } from "./PhotoPicker.jsx";
import { PriorityBadge, QueryState, RequestFlags, StateBadge, formatInstant, minutesText } from "./parts.jsx";
import { RequestActions } from "./RequestActions.jsx";
import { useRequest, useRequestPhoto, useUploadPhoto } from "./requests.queries.js";

/** The photo of a request, from the authenticated GET. */
function RequestPhoto({ id }) {
  const query = useRequestPhoto(id);
  const [url, setUrl] = useState(null);
  const blob = query.data ?? null;
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return undefined;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  if (query.isError) {
    return (
      <Text size="sm" c="red" role="alert">
        The photo could not be shown. {facilitiesRefusalText(query.error)}
      </Text>
    );
  }
  return url ? <Image src={url} alt="Photo of the fault" maw={360} radius="sm" /> : null;
}

/** Add the photo while the request is New and has none (the raiser only; the server decides). */
function AddPhoto({ id }) {
  const upload = useUploadPhoto();
  const [file, setFile] = useState(null);
  return (
    <Stack gap="xs">
      <PhotoPicker file={file} onChange={setFile} disabled={upload.isPending} label="Add a photo" />
      {file && (
        <Group>
          <Button loading={upload.isPending} onClick={() => upload.mutate({ id, file }, { onSuccess: () => setFile(null) })}>
            Upload the photo
          </Button>
        </Group>
      )}
      {upload.isError && (
        <Text size="sm" c="red" role="alert">
          {facilitiesRefusalText(upload.error)}
        </Text>
      )}
    </Stack>
  );
}

/** Log breakdown (a BIOMEDICAL request whose asset is in service) or a link to the asset's open breakdown; both as the server's youCan flags say. */
function BreakdownActions({ request }) {
  const [opened, setOpened] = useState(false);
  const can = request.youCan;
  if (!request.asset || (!can.logBreakdown && !request.openBreakdownId)) return null;
  return (
    <Group gap="sm">
      {can.logBreakdown && (
        <Button variant="default" color="red" onClick={() => setOpened(true)}>
          Log breakdown
        </Button>
      )}
      {request.openBreakdownId && (
        <Anchor component={Link} to={`/facilities/breakdowns/${request.openBreakdownId}`} size="sm">
          Open the breakdown
        </Anchor>
      )}
      {can.logBreakdown && <LogBreakdownDialog opened={opened} asset={request.asset} requestId={request.id} onClose={() => setOpened(false)} onDone={() => setOpened(false)} />}
    </Group>
  );
}

export function RequestPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const mayOpenAsset = can(FACILITIES_PERMISSIONS.assetRead, { hospitalWide: true });
  const query = useRequest(id);
  const r = query.data?.request;
  return (
    <Stack maw={900}>
      <PageHeader title={r ? `Request ${r.number}` : "Request"} parents={[{ label: "Maintenance requests", to: "/facilities/requests" }]} />
      <QueryState query={query} what="the request" />
      {r && (
        <>
          <Group gap="xs">
            <StateBadge state={r.state} />
            <PriorityBadge priority={r.priority} />
            <RequestFlags request={r} />
          </Group>
          <RequestActions request={r} />
          <BreakdownActions request={r} />
          <Card withBorder>
            <Stack gap={4}>
              <Text size="sm">
                <b>Where:</b> {r.unit.name}, {r.place}
              </Text>
              <Text size="sm">
                <b>Kind of work:</b> {requestCategoryWords(r.category)}
              </Text>
              {r.asset && (
                <Text size="sm">
                  <b>Asset:</b>{" "}
                  {mayOpenAsset ? (
                    <Anchor component={Link} to={`/facilities/assets/${r.asset.id}`} size="sm">
                      {r.asset.code} {r.asset.name}
                    </Anchor>
                  ) : (
                    `${r.asset.code} ${r.asset.name}`
                  )}
                </Text>
              )}
              <Text size="sm">
                <b>Raised:</b> {formatInstant(r.raisedAt)} by {r.raisedBy.fullName}
              </Text>
              <Text size="sm">
                <b>Assigned to:</b> {r.assignee ? r.assignee.fullName : "Not assigned yet"}
              </Text>
              <Text size="sm">
                <b>What is wrong:</b> {r.description}
              </Text>
              {r.repeatFault && (
                <Text size="sm">
                  <b>Repeat fault:</b> {r.repeatFaultCount} other requests on this asset in the 30 days before this one.
                </Text>
              )}
              {r.reopenCount > 0 && (
                <Text size="sm">
                  <b>Sent back as not fixed:</b> {r.reopenCount} {r.reopenCount === 1 ? "time" : "times"}.
                </Text>
              )}
              <Text size="sm">
                <b>Assign by:</b> {formatInstant(r.limits.assignDueAt)} ({minutesText(r.limits.assignWithinMinutes)}). <b>Done by:</b> {formatInstant(r.limits.doneDueAt)} ({minutesText(r.limits.doneWithinMinutes)}).
              </Text>
              {r.waitingForPartsSince && (
                <Text size="sm">
                  <b>Waiting for parts since:</b> {formatInstant(r.waitingForPartsSince)}
                </Text>
              )}
            </Stack>
          </Card>
          {r.actionTaken && (
            <Card withBorder>
              <Title order={5}>Work done</Title>
              <Text size="sm">{r.actionTaken}</Text>
              {r.partsNote && <Text size="sm" c="dimmed">Parts: {r.partsNote}</Text>}
            </Card>
          )}
          {r.photo && (
            <Card withBorder>
              <Title order={5} mb="xs">
                Photo
              </Title>
              <RequestPhoto id={r.id} />
            </Card>
          )}
          {!r.photo && r.youCan.addPhoto && (
            <Card withBorder>
              <AddPhoto id={r.id} />
            </Card>
          )}
          <Card withBorder>
            <Title order={5} mb="xs">
              What happened
            </Title>
            <List spacing={4} aria-label="What happened">
              {r.events.map((e) => (
                <List.Item key={e.id}>
                  <Text size="sm">
                    {formatInstant(e.at)}: {requestEventWords(e.kind)} {e.by ? `by ${e.by.fullName}` : "by the system"}
                    {e.note ? `. ${e.note}` : ""}
                  </Text>
                </List.Item>
              ))}
            </List>
          </Card>
        </>
      )}
    </Stack>
  );
}
