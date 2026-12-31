// Ids in addresses: records are named by random UUIDs, so anything else in
// an id's place is not a record, and nothing is asked of the server for it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `value` is a UUID (any version). */
export const isUuid = (value) => typeof value === "string" && UUID.test(value);
