// TanStack Query keys of the approvals feature. Every key the feature uses is
// here, so a key is never typed twice. Keys hold only fixed words and request
// ids (random UUIDs).
//
// Everything under ["approvals"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["approvals"]);

export const approvalKeys = Object.freeze({
  all: ALL,
  /** GET /approvals/inbox: requests the user may decide, oldest first. */
  inbox: Object.freeze([...ALL, "inbox"]),
  /** GET /approvals/mine?status=: the user's own requests. mine() is the prefix of both lists. */
  mine: (status) => Object.freeze(status === undefined ? [...ALL, "mine"] : [...ALL, "mine", status]),
  /** GET /approvals/:id: one request with its payload hash and the kind's detail. */
  detail: (id) => Object.freeze([...ALL, "detail", id]),
});

export const approvalMutationKeys = Object.freeze({
  decide: (id) => Object.freeze([...ALL, "decide", id]),
});
