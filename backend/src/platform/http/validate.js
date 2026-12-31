// Validates req.body / req.query / req.params with a shared zod schema and
// replaces them with the parsed values. Unknown fields are rejected by .strict().
import { problems } from "./problem.js";

export function validate(schemas) {
  return (req, res, next) => {
    for (const part of ["body", "query", "params"]) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        throw problems.validation(
          result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
        );
      }
      if (part === "query") res.locals.query = result.data; // req.query is a getter in Express 5
      else req[part] = result.data;
    }
    next();
  };
}
