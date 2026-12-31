// Set up a lab test (slice 13): for an active Laboratory service that has no setup yet. The container, whether
// a pathologist must release the result, the parameters (code, name, unit, number or text, decimal places)
// and the first ranges and limits. A pathologist approves; doctors can order the test once it is approved.
// A parameter's code and a test's container never change afterwards.
import { useMemo, useRef, useState } from "react";
import { Alert, Button, Checkbox, Group, NativeSelect, Stack, Table, Text, TextInput, Title, ActionIcon } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { Link, useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/masters";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { TEST_SETUP } from "../crumbs.js";
import { RangeSetEditor } from "./RangeSetEditor.jsx";
import { useCheckLabSetup, useProposeLabSetup, useTestSetup } from "./masters.queries.js";
import { blankParameter, CONTAINER_OPTIONS, definitionCreate, KIND_WORDS, PARAMETER_KINDS } from "./setup-form.js";

export function SetupFormPage() {
  const { serviceId } = useParams();
  const valid = serviceIdParams.safeParse({ serviceId }).success;
  const query = useTestSetup(valid ? serviceId : null);
  const test = query.data?.test;
  const blocked = query.data && (query.data.definition || (test && test.state !== "NOT_SET_UP"));
  // Once the form has been shown it stays: sending the setup makes the test "waiting for approval", which would
  // otherwise swap the form for the "already has a setup" notice and drop the "Sent for approval" answer.
  const formShown = useRef(false);
  if (test && !blocked) formShown.current = true;
  const showForm = test && (!blocked || formShown.current);
  return (
    <Stack maw={1100}>
      <PageHeader title={test ? `Set up ${test.name}` : "Set up a test"} parents={[TEST_SETUP]} current="Set up" />
      {!valid && <Alert color="red">This is not a test. Go back to Test setup.</Alert>}
      {query.isLoading && <Text size="sm">Reading...</Text>}
      {query.isError && (
        <Alert color="red" role="alert">
          {describeError(query.error).message}
        </Alert>
      )}
      {blocked && !showForm && (
        <Alert color="orange" role="alert">
          This test already has a setup, or one waits for approval.{" "}
          <Button component={Link} to={`/lab/test-setup/${serviceId}`} size="xs" variant="light">
            Open it
          </Button>
        </Alert>
      )}
      {showForm && <Form test={test} />}
    </Stack>
  );
}

function Form({ test }) {
  const [f, setF] = useState(() => ({ container: "PLAIN", needsPathologist: false, parameters: [blankParameter()], ranges: [], rules: [] }));
  const [errors, setErrors] = useState({});
  const check = useCheckLabSetup();
  const propose = useProposeLabSetup();
  const change = useMemo(() => definitionCreate(test.serviceId, f), [test.serviceId, f]);
  const editParameter = (id, name) => (e) => {
    const { value } = e.currentTarget;
    setF((p) => ({ ...p, parameters: p.parameters.map((x) => (x.id === id ? { ...x, [name]: value } : x)) }));
  };
  return (
    <Stack gap="md">
      <Group align="flex-start" gap="md" wrap="wrap">
        <NativeSelect
          label="Container"
          description="Never changes afterwards"
          data={CONTAINER_OPTIONS}
          value={f.container}
          error={errors.container}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setF((p) => ({ ...p, container: value }));
          }}
        />
        <Checkbox
          mt={28}
          label="A pathologist must release the result"
          checked={f.needsPathologist}
          onChange={(e) => {
            const { checked } = e.currentTarget;
            setF((p) => ({ ...p, needsPathologist: checked }));
          }}
        />
      </Group>

      <Stack gap="xs">
        <Title order={5}>Parameters</Title>
        <Text size="xs" c="dimmed">
          A code has up to 30 capital letters, digits or _, and starts with a letter. A text parameter (for example a stain result) has no ranges or limits.
        </Text>
        {errors.parameters && (
          <Text size="sm" c="red">
            {errors.parameters}
          </Text>
        )}
        <Table withTableBorder aria-label="Parameters" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Code</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Unit</Table.Th>
              <Table.Th>Result is</Table.Th>
              <Table.Th>Decimal places</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {f.parameters.map((p, i) => {
              const at = (name) => errors[`parameters[${i}].${name}`];
              const label = (t) => `${t} of parameter ${i + 1}`;
              return (
                <Table.Tr key={p.id}>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <TextInput aria-label={label("Code")} value={p.code} error={at("code")} autoComplete="off" w={130} onChange={editParameter(p.id, "code")} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <TextInput aria-label={label("Name")} value={p.name} error={at("name")} autoComplete="off" onChange={editParameter(p.id, "name")} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <TextInput aria-label={label("Unit")} value={p.unit} error={at("unit")} autoComplete="off" w={90} onChange={editParameter(p.id, "unit")} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <NativeSelect aria-label={label("Result kind")} data={PARAMETER_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))} value={p.kind} error={at("kind")} onChange={editParameter(p.id, "kind")} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <TextInput aria-label={label("Decimal places")} value={p.kind === "TEXT" ? "0" : p.decimals} disabled={p.kind === "TEXT"} error={at("decimals")} inputMode="numeric" w={80} onChange={editParameter(p.id, "decimals")} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <ActionIcon variant="subtle" color="red" aria-label={`Remove parameter ${i + 1}`} disabled={f.parameters.length === 1} onClick={() => setF((s) => ({ ...s, parameters: s.parameters.filter((x) => x.id !== p.id) }))}>
                      <IconTrash size={16} aria-hidden="true" />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
        <div>
          <Button size="xs" variant="default" onClick={() => setF((s) => ({ ...s, parameters: [...s.parameters, blankParameter()] }))}>
            Add a parameter
          </Button>
        </div>
      </Stack>

      <RangeSetEditor
        parameters={f.parameters}
        ranges={f.ranges}
        rules={f.rules}
        onRanges={(ranges) => setF((s) => ({ ...s, ranges }))}
        onRules={(rules) => setF((s) => ({ ...s, rules }))}
        errors={errors}
      />
      <ProposePanel change={change} check={check} propose={propose} submitLabel="Send setup for approval" onFieldErrors={setErrors} />
    </Stack>
  );
}
