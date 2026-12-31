// The acting user and request, as withTx needs them: who did it (stamps and
// audit rows), in which session, and the request id IT can find in the logs.
//   withTx(prisma, requestContext(req, res), (tx) => ...)

/**
 * { userId, sessionId, requestId } for an authenticated request. Throws (a 500,
 * logged) when auth.authenticate() has not run: a route that reaches the
 * database without a user is a bug to fix, not a login to ask for.
 */
export function requestContext(req, res) {
  const auth = req?.auth;
  if (!auth || typeof auth.userId !== "string" || auth.userId === "") {
    throw new Error("requestContext needs an authenticated request: put auth.authenticate() before this route");
  }
  return Object.freeze({
    userId: auth.userId,
    sessionId: auth.sessionId ?? null,
    requestId: res?.locals?.requestId ?? null,
  });
}
