// The problems with one line of a proposed change, shown beside it: the
// server's LineErrors ({ line, field, code, message, approvalRequestId?,
// count? }) and the form's own checks. A line blocked by a request waiting
// for approval links to that request; `extra` adds a link for a code (the
// catalogue form's "End its prices first").
import { Alert, Anchor, List, Text } from "@mantine/core";
import { Link } from "react-router";

const FIELD_LABEL = Object.freeze({
  priceListCode: "Price list",
  serviceCode: "Service",
  doctorEmployeeNo: "Doctor",
  action: "Action",
  amountPaise: "Amount",
  code: "Code",
  name: "Name",
  category: "Category",
  departmentCode: "Department",
  doctorPricing: "Doctor-specific prices",
  payerType: "Payer type",
  fallbackToCash: "Cash prices",
  op: "This line",
});

export function LineIssues({ issues, extra }) {
  if (!issues || issues.length === 0) return null;
  return (
    <Alert color="red" variant="light" p="xs" role="alert">
      <List size="sm" spacing={2}>
        {issues.map((e, i) => (
          <List.Item key={`${e.field}-${e.code ?? ""}-${i}`}>
            <Text span size="sm" fw={600}>
              {FIELD_LABEL[e.field] ?? "Line"}:
            </Text>{" "}
            {e.message}
            {e.approvalRequestId && (
              <>
                {" "}
                <Anchor component={Link} to={`/approvals/${e.approvalRequestId}`} size="sm">
                  Open the waiting request
                </Anchor>
              </>
            )}
            {extra?.(e)}
          </List.Item>
        ))}
      </List>
    </Alert>
  );
}

/** The issues of line `line` (1-based) from a list of LineErrors, in field order. */
export function issuesOf(errors, line) {
  return (errors ?? []).filter((e) => e.line === line);
}
