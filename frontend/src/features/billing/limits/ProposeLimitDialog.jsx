// "Propose a change" on Approval limits: the billing head picks a role, what the limit covers and the new limit (an amount in rupees, or no limit),
// with a reason of 20 or more characters. The medical superintendent decides it in Approvals; nothing changes before. A role that has no row for the kind yet
// can be given one (it cannot approve that kind until then). One Idempotency-Key per attempt (ProposalDialog). The limit is read into whole paise by the
// money helpers; the request is checked with the shared schema.
import { useState } from "react";
import { NativeSelect, Radio, Stack, TextInput } from "@mantine/core";
import { LIMIT_SCOPES, limitChangeProblem, LIMIT_CHANGE_PROBLEM_TEXT } from "@his/shared/billing-control-rules";
import { proposeLimitChangeRequest } from "@his/shared/contracts/billing-controls";
import { readRupees } from "../cashier/cashier-money.js";
import { issuesByField, ProposalDialog } from "../packages/ProposalDialog.jsx";
import { useProposeLimitChange } from "./limits.queries.js";
import { limitChangeRefusalText, scopeLabel } from "./words.js";

const OTHER_ROLE = "__other";

export function ProposeLimitDialog({ limits, onClose, onSent }) {
  const propose = useProposeLimitChange();
  const roles = [...new Map(limits.map((l) => [l.roleCode, l.roleName])).entries()];
  const [role, setRole] = useState("");
  const [otherRole, setOtherRole] = useState("");
  const [scope, setScope] = useState("");
  const [mode, setMode] = useState("AMOUNT");
  const [typed, setTyped] = useState("");
  return (
    <ProposalDialog
      title="Propose a change to an approval limit"
      intro="The medical superintendent decides. Nothing changes until it is approved; the new limit then applies from that day, and the old one ends."
      reasonLabel="Why does the limit change?"
      mutation={propose}
      refusalText={limitChangeRefusalText}
      check={(reason) => {
        const errors = {};
        const roleCode = role === OTHER_ROLE ? otherRole.trim() : role;
        let maxPaise = null;
        if (mode === "AMOUNT") {
          const read = readRupees(typed);
          if (!read.ok) errors.maxPaise = read.message ?? "Type the limit in rupees";
          else maxPaise = read.paise;
        }
        const parsed = proposeLimitChangeRequest.safeParse({ roleCode, scope, maxPaise, reason });
        if (!parsed.success) return { errors: { ...issuesByField(parsed.error), ...errors } };
        if (Object.keys(errors).length > 0) return { errors };
        const current = limits.find((l) => l.roleCode === roleCode && l.scope === scope);
        if (current && limitChangeProblem(current.maxPaise, parsed.data.maxPaise)) return { errors: { maxPaise: LIMIT_CHANGE_PROBLEM_TEXT.SAME_LIMIT } };
        return { body: parsed.data };
      }}
      onClose={onClose}
      onSent={onSent}
    >
      {({ errors, pending }) => (
        <Stack gap="sm">
          <NativeSelect
            label="Role"
            withAsterisk
            disabled={pending}
            value={role}
            error={errors.roleCode}
            data={[{ value: "", label: "Choose the role" }, ...roles.map(([value, label]) => ({ value, label })), { value: OTHER_ROLE, label: "Another role (type its code)" }]}
            onChange={(e) => setRole(e.currentTarget.value)}
          />
          {role === OTHER_ROLE && <TextInput label="Role code" description="For example billing_executive" autoComplete="off" spellCheck={false} disabled={pending} value={otherRole} error={errors.roleCode} onChange={(e) => setOtherRole(e.currentTarget.value)} />}
          <NativeSelect
            label="What the limit covers"
            withAsterisk
            disabled={pending}
            value={scope}
            error={errors.scope}
            data={[{ value: "", label: "Choose" }, ...LIMIT_SCOPES.map((s) => ({ value: s, label: scopeLabel(s) }))]}
            onChange={(e) => setScope(e.currentTarget.value)}
          />
          <Radio.Group label="New limit" value={mode} onChange={setMode}>
            <Stack gap={4} mt={4}>
              <Radio value="AMOUNT" label="Up to an amount" disabled={pending} />
              <Radio value="NONE" label="No limit" disabled={pending} />
            </Stack>
          </Radio.Group>
          {mode === "AMOUNT" && (
            <TextInput label="Limit (rupees)" inputMode="decimal" autoComplete="off" spellCheck={false} disabled={pending} value={typed} error={errors.maxPaise} onChange={(e) => setTyped(e.currentTarget.value)} />
          )}
          {mode === "NONE" && errors.maxPaise && <span role="alert">{errors.maxPaise}</span>}
        </Stack>
      )}
    </ProposalDialog>
  );
}
