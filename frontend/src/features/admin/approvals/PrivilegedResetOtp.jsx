// Shown once to the IT administrator who approves a privileged password
// reset (spec section 10): the one-time password comes from POST
// /approvals/:id/approve { result: { oneTimePassword } } and stays only in
// the mutation's result (gcTime 0) until Done.
import { OneTimePasswordDialog } from "../components/OneTimePasswordDialog.jsx";

export function PrivilegedResetOtp({ result, detail, onDone }) {
  return (
    <OneTimePasswordDialog
      opened={Boolean(result?.oneTimePassword)}
      username={detail?.target?.username ?? ""}
      password={result?.oneTimePassword ?? ""}
      onDone={onDone}
    />
  );
}
