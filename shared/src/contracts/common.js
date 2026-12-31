// Building blocks the request contracts share (patients, billing, approvals),
// so a text rule is written once. Messages never repeat the typed value.
import { z } from "zod";

/** Trims and turns every run of whitespace (line breaks included) into one space. */
export const collapse = (s) => s.trim().replace(/\s+/g, " ");
/** A blank form field ("" or only spaces) means "none". */
export const blankAsNull = (v) => (typeof v === "string" && v.trim() === "" ? null : v);
export const orNull = (schema) => z.preprocess(blankAsNull, schema.nullable());
/** The first failed rule is the only message. */
export const hold = (error) => ({ error, abort: true });

// ---- Free text: trimmed, inner spaces collapsed, blank means null. Control
// characters (Cc), format characters (Cf: text-direction marks, embeddings,
// overrides and isolates, the zero-width space, the soft hyphen U+00AD, the
// byte-order mark, tag characters) and unpaired surrogates (Cs) are refused:
// they cannot be stored (NUL), are invisible, or can make a screen show
// something other than what was saved. Written as escapes, never as literal
// characters, so this line shows what it matches. The zero-width non-joiner
// and joiner (U+200C, U+200D) stay allowed: Indian scripts use them inside
// words. The database's his_is_clean_text refuses the same characters (a
// test compares the two over every code point).
export const HIDDEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Cs}]/u;
export const HIDDEN_MESSAGE = "Remove hidden characters (control or text-direction marks)";

/** Required free text of min..max characters after collapsing; `message` when it is missing or too short. */
export const requiredText = (max, min, message) =>
  z
    .string({ error: message })
    .overwrite(collapse)
    .min(min, hold(message))
    .max(max, hold(`Use at most ${max} characters`))
    .refine((s) => !HIDDEN.test(s), HIDDEN_MESSAGE);

/** Free text of min..max characters, or null when absent or blank. */
export const textOrNull = (max, min = 1) =>
  orNull(
    z
      .string({ error: "Enter text" })
      .overwrite(collapse)
      .min(min, hold(`Write at least ${min} characters`))
      .max(max, hold(`Use at most ${max} characters`))
      .refine((s) => !HIDDEN.test(s), HIDDEN_MESSAGE),
  );
/** Optional free text: null when absent or blank. */
export const optionalText = (max) => textOrNull(max).default(null);
/** A note: 3..max characters, or null. Add .default(null) where it may be left out. */
export const noteText = (max) => textOrNull(max, 3);

export const OTHER_NEEDS_NOTE = "Add a note when the reason is Other";

/** A UUID in any letter case, kept lower-case as PostgreSQL prints it. */
export const uuid = (error) => z.uuid({ error }).overwrite((s) => s.toLowerCase());

/** The body (or query) of a request that takes no fields: anything sent is a 422. */
export const emptyRequest = z.object({}).strict();

/** The query of a staff picker: nothing (the first 500 by name) or `q`, at least 2 characters, the start of a name (at most 50 answers). */
export const staffNameQuery = z.object({ q: z.string().trim().min(2, { error: "Type at least 2 letters" }).max(60).optional() }).strict();

/** The row version an edit was based on (optimistic locking): a PostgreSQL integer from 0. */
export const rowVersion = z
  .int({ error: "Reload the record: its version is missing" })
  .min(0, "Reload the record: its version is missing")
  .max(2_147_483_647, "Reload the record: its version is missing");

/** A list's search box: hidden characters refused, spaces collapsed, 2 to 60 characters. */
export const searchText = z
  .string({ error: "Type a name or a number" })
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .overwrite(collapse)
  .min(2, hold("Type at least 2 characters"))
  .max(60, hold("Use at most 60 characters"));

/** An opaque list cursor from the previous page. */
export const listCursor = z.string({ error: "Not a valid page" }).max(100, "Not a valid page");
