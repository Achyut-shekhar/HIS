// "Propose a change" on Purchase approval limits: the materials manager picks a role, what the limit covers (purchase order or stock adjustment), the
// new limit (an amount in rupees, or no limit), the day it starts and a reason of 20 or more characters. The medical superintendent decides it in
// Approvals; nothing changes before. One Idempotency-Key per attempt (ProposalDialog). The limit is read into whole paise by the money helpers and the
// request is checked with the shared schema.
import { useState } from "react";
import { NativeSelect, Radio, Stack, TextInput } from "@mantine/core";
import { LIMIT_CHANGE_PROBLEM_TEXT } from "@his/shared/billing-control-rules";
import { proposePurchaseLimitChangeRequest } from "@his/shared/contracts/stores";
import { hospitalDate } from "@his/shared/dates";
import { PURCHASE_LIMIT_SCOPES, limitChangeProblem } from "@his/shared/stores-rules";
import { readRupees } from "../../billing/cashier/cashier-money.js";
import { issuesByField, ProposalDialog } from "../../billing/packages/ProposalDialog.jsx";
import { limitScopeWords, storesRefusalText } from "../words.js";
import { useProposePurchaseLimitChange } from "./limits.queries.js";

const OTHER_ROLE = "__other";

export function ProposePurchaseLimitDialog({ limits, onClose, onSent }) {
  const propose = useProposePurchaseLimitChange();
  const roles = [...new Map(limits.map((l) => [l.roleCode, l.roleName])).entries()];
  const [role, setRole] = useState("");
  const [otherRole, setOtherRole] = useState("");
  const [scope, setScope] = useState("");
  const [mode, setMode] = useState("AMOUNT");
  const [typed, setTyped] = useState("");
  const [validFrom, setValidFrom] = useState(() => hospitalDate());
  return (
    <ProposalDialog
      title="Propose a change to a purchase approval limit"
      intro="The medical superintendent decides. Nothing changes until it is approved; the new limit then applies from the day you choose, and the old one ends."
      reasonLabel="Why does the limit change?"
      mutation={propose}
      refusalText={storesRefusalText}
      check={(reason) => {
        const errors = {};
        const roleCode = role === OTHER_ROLE ? otherRole.trim() : role;
        let maxPaise = null;
        if (mode === "AMOUNT") {
          const read = readRupees(typed);
          if (!read.ok) errors.maxPaise = read.message ?? "Type the limit in rupees";
          else maxPaise = read.paise;
        }
        const parsed = proposePurchaseLimitChangeRequest.safeParse({ roleCode, scope, maxPaise, validFrom, reason });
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
          {role === OTHER_ROLE && (
            <TextInput label="Role code" description="For example purchase_officer" autoComplete="off" spellCheck={false} disabled={pending} value={otherRole} error={errors.roleCode} onChange={(e) => setOtherRole(e.currentTarget.value)} />
          )}
          <NativeSelect
            label="What the limit covers"
            withAsterisk
            disabled={pending}
            value={scope}
            error={errors.scope}
            data={[{ value: "", label: "Choose" }, ...PURCHASE_LIMIT_SCOPES.map((s) => ({ value: s, label: limitScopeWords(s) }))]}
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
          <TextInput type="date" label="Starts on" withAsterisk disabled={pending} value={validFrom} error={errors.validFrom} onChange={(e) => setValidFrom(e.currentTarget.value)} />
        </Stack>
      )}
    </ProposalDialog>
  );
}
