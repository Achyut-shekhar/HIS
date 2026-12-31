// Errors the change forms show, from the server: a 422 validation_failed's
// field errors ({ field: "lines.0.amountPaise" | "note", message }) as
// { line (1-based) | null, field, message }, the shape the forms use for
// their own checks and the server's LineErrors.

/** Field errors of a 422 validation_failed as { line, field, message }. */
export function serverFieldErrors(err) {
  return (err?.errors ?? []).map((e) => {
    const [first, index, field] = String(e.field ?? "").split(".");
    if (first === "lines" && /^[0-9]+$/.test(index ?? "")) return { line: Number(index) + 1, field: field ?? "line", message: e.message };
    if (first === "lines") return { line: 1, field: "line", message: e.message };
    return { line: null, field: first, message: e.message };
  });
}

/** The message for `field` of line `line` (null: the header), or undefined. */
export function messageFor(errors, line, field) {
  return errors.find((e) => e.line === line && e.field === field)?.message;
}
