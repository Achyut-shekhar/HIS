// A line for the admission page (slice 27): the insurance claim's status with a link to the case. Shows nothing for a cash admission or for a
// reader without billing.insurance.read. Reads GET /billing/admissions/:id/insurance.
import { Anchor, Badge, Group } from "@mantine/core";
import { Link } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { useAdmissionInsurance } from "./insurance.queries.js";
import { STATUS_COLORS } from "./words.js";

export function AdmissionInsuranceLine({ admissionId }) {
  const { can } = useAuth();
  const mayRead = can(BILLING_PERMISSIONS.insuranceRead, { hospitalWide: true });
  const b = useAdmissionInsurance(admissionId, { enabled: mayRead }).data?.insurance;
  if (!mayRead || !b) return null;
  return (
    <Group gap="xs" mt={4} data-line="insurance-case">
      <Badge variant="light" color={STATUS_COLORS[b.status] ?? "gray"}>
        {b.statusText}
      </Badge>
      <Anchor component={Link} to={`/billing/insurance/${b.caseId}`} size="sm">
        Open the claim
      </Anchor>
    </Group>
  );
}
