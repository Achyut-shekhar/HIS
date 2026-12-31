// The "Request non-formulary medicine" button of the prescription screen and the medicine order screen (slice 29): shown only to a holder of
// pharmacy.non_formulary.request, opens the dialog for this encounter and says in words that the request was sent. The server decides who may request
// for which encounter (its own doctor, while it is current) and answers 404 otherwise.
import { useState } from "react";
import { Alert, Button, Stack } from "@mantine/core";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { RequestNonFormularyDialog } from "./RequestNonFormularyDialog.jsx";

/** `encounter` is { kind: "VISIT" | "ADMISSION", id }. */
export function RequestNonFormularyButton({ encounter, disabled = false }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  if (!can(STORES_PERMISSIONS.nonFormularyRequest)) return null;
  return (
    <Stack gap="xs">
      <Button variant="subtle" size="compact-sm" disabled={disabled} onClick={() => setOpen(true)} style={{ alignSelf: "flex-start" }}>
        Request non-formulary medicine
      </Button>
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {open && (
        <RequestNonFormularyDialog
          encounter={encounter}
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            setNotice("The request was sent to the medical superintendent. Search for the medicine again once it is approved.");
          }}
        />
      )}
    </Stack>
  );
}
