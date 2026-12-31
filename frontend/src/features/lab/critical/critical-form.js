// The "Record who was told" form of a critical value. Pure.
//
// - The server needs a name (2 to 80 characters), a role (2 to 60), how (phone
//   or in person) and a confirmed read-back. The time told is the server's
//   now: a time typed here could disagree with the server's clock.
import { COMMUNICATION_HOWS } from "@his/shared/lab-rules";

const tidy = (s) => String(s ?? "").trim().replace(/\s+/g, " ");

/** What is wrong with the form, as { field: words }; {} when it can be sent. */
export function communicationProblems({ toName, toRole, how, readBack }) {
  const out = {};
  const name = tidy(toName);
  const role = tidy(toRole);
  if (name.length < 2 || name.length > 80) out.toName = "Enter the name of the person told (2 to 80 characters)";
  if (role.length < 2 || role.length > 60) out.toRole = "Enter their role, like Dr or Ward nurse (2 to 60 characters)";
  if (!COMMUNICATION_HOWS.includes(how)) out.how = "Choose phone or in person";
  if (readBack !== true) out.readBack = "Confirm the person read the value back";
  return out;
}

/** The request body. readBack is literally true: the box is never ticked for the user. */
export function communicationBody({ toName, toRole, how }) {
  return { toName: tidy(toName), toRole: tidy(toRole), how, readBack: true };
}
