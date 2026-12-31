// An opaque page cursor of a list ordered by (time, id): the last row's time (microseconds, UTC) and id, base64url. Only a cursor this
// server made decodes; anything else is null (the route answers 422).
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const encodeCursor = (at, id) => Buffer.from(`${at}|${id}`).toString("base64url");
export function decodeCursor(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(text)) return null;
  const m = CURSOR.exec(Buffer.from(text, "base64url").toString("utf8"));
  return m ? { at: m[1], id: m[2] } : null;
}
/** SQL text that renders a timestamptz column as the cursor's microsecond UTC form. */
export const CURSOR_AT = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
