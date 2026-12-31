// One Idempotency-Key per attempt at a creating POST (see shared/attempt-key.js). A screen asks keyFor(body): the
// same body gets the same key on every send of the attempt (the user's Retry after "Not sure this was saved"), and a
// changed body is a different attempt with a new key. renew() ends the attempt (saved).
import { useRef } from "react";
import { newAttemptKey } from "../../shared/attempt-key.js";

export function useAttemptKey() {
  const state = useRef(null);
  if (state.current === null) {
    const s = { key: newAttemptKey(), body: null };
    state.current = {
      key: () => s.key,
      keyFor(body) {
        const text = JSON.stringify(body);
        if (s.body !== null && s.body !== text) s.key = newAttemptKey();
        s.body = text;
        return s.key;
      },
      renew() {
        s.key = newAttemptKey();
        s.body = null;
      },
    };
  }
  return state.current;
}
