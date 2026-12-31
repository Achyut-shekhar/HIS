// Small pieces the release dialogs share: a labelled fact, the refusal in words (with the list a refusal carries), a modal shell with its
// form, and the label of a stay. Nothing here prices anything or decides who may do what: the server's youCan flags and refusals do.
import { Alert, Button, Group, List, Modal, Stack, Text, Title } from "@mantine/core";
import { END_KIND_LABELS } from "@his/shared/contracts/records";
import { formatInstant } from "../../../shared/when.js";
import { problemsOf, releaseRefusalText } from "./words.js";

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

/** The words of a refused write, with the list of what is wrong when the server sends one. */
export function Refusal({ error }) {
  if (!error) return null;
  const problems = problemsOf(error);
  return (
    <Alert color="red" role="alert">
      <Text size="sm">{releaseRefusalText(error)}</Text>
      {problems.length > 0 && (
        <List size="sm" mt={4}>
          {problems.map((p) => (
            <List.Item key={`${p.code}${p.text}`}>{p.text}</List.Item>
          ))}
        </List>
      )}
    </Alert>
  );
}

/** The dialog every release step uses: a title, the fields, the refusal and the buttons. */
export function FormModal({ title, onClose, onSubmit, pending, error, submitLabel, size = "lg", children }) {
  return (
    <Modal opened centered size={size} onClose={() => !pending && onClose()} title={<Title order={4} component="span">{title}</Title>}>
      <form
        noValidate
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) onSubmit();
        }}
      >
        <Stack>
          {children}
          <Refusal error={error} />
          <Group justify="space-between">
            <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
              Close
            </Button>
            <Button type="submit" loading={pending}>
              {submitLabel ?? title}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** "IP 26-0012, Discharged on 14 Dec 2026, 10:05". */
export const stayLabel = (stay) => (stay.endedAt ? `IP ${stay.ipNo}, ${END_KIND_LABELS[stay.endKind]} on ${formatInstant(stay.endedAt)}` : `IP ${stay.ipNo}, in the ward`);
