// Generates the entity-relationship diagrams in docs/design/er/ from the Prisma schema
// (backend/prisma/schema/*.prisma): one Markdown file per schema file with Mermaid erDiagram
// blocks, plus a README with an overview of the core tables.
//
// Run:  npm run docs:er -w backend      (no database needed; output is sorted, so a re-run with no
//                                        schema change changes nothing)
// Check: npm run docs:er -w backend -- --check   (exits 1 if docs/design/er/ is out of date)
//
// Why the Prisma schema is the source: every foreign key in the migrated database is declared
// there (the count is verified against pg_constraint of a database built from the migrations;
// see the "How this is made" section of docs/design/er/README.md). Nothing is inferred from
// column names: a column that is not declared as a relation is never drawn as one.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaDir = path.join(backend, "prisma", "schema");
const outDir = path.resolve(backend, "..", "docs", "design", "er");
const REGEN = "npm run docs:er -w backend";
const MAX_BLOCK_TABLES = 25; // a diagram block above this many tables is split by feature
const MAX_STUB_EDGES_IN = 12; // inbound edges from other files are drawn only for a table with at most this many

// The tables drawn in the README overview (real table names; checked against the schema).
const CORE = [
  "patient", "encounter", "clinical_order", "clinical_order_item", "prescription", "dispense", "billable_service", "tariff",
  "charge", "receipt", "cashier_session", "admission_request", "admission", "bed", "bed_stay", "ot_case", "ins_case", "mrd_chart",
  "lab_test_definition", "lab_sample", "lab_result", "lab_report_version", "rad_study_definition", "rad_booking", "rad_report_version",
  "pharmacy_store", "drug_item", "drug_batch", "goods_receipt", "staff", "app_user", "role", "department", "unit",
  "approval_request", "alert", "audit_event",
];

// ---------- parsing ----------

function stripComments(src) {
  let out = "";
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' && src[i - 1] !== "\\") inStr = !inStr;
    if (!inStr && ch === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
const bracket = (s, key) => {
  const m = s.match(new RegExp(`${key}:\\s*\\[([^\\]]*)\\]`));
  return m ? list(m[1]) : null;
};

const NATIVE = { Uuid: "uuid", Date: "date", Timestamptz: "timestamptz", Timestamp: "timestamp", Time: "time", Text: "text", Citext: "citext", Inet: "inet", Bytea: "bytea", SmallInt: "smallint", Integer: "int", BigInt: "bigint", Boolean: "bool", Real: "real", DoublePrecision: "float8", JsonB: "jsonb", Json: "json", Money: "money", Oid: "oid" };
const SCALAR = { String: "text", Int: "int", BigInt: "bigint", Boolean: "bool", DateTime: "timestamptz", Json: "jsonb", Decimal: "numeric", Float: "float8", Bytes: "bytea" };

function sqlType(scalar, attrs) {
  const db = attrs.match(/@db\.(\w+)(?:\(([^)]*)\))?/);
  if (db) {
    const [, name, arg] = db;
    if (name === "VarChar") return arg ? `varchar_${arg}` : "varchar";
    if (name === "Char") return arg ? `char_${arg}` : "char";
    if (name === "Decimal") return arg ? `numeric_${arg.replace(/\s*,\s*/g, "_")}` : "numeric";
    if (NATIVE[name]) return NATIVE[name];
    return name.toLowerCase();
  }
  return SCALAR[scalar] ?? scalar.toLowerCase();
}

function parseFiles() {
  const files = readdirSync(schemaDir).filter((f) => f.endsWith(".prisma")).sort();
  const enums = new Map(); // prisma name -> { table name, values }
  const models = []; // { file, name, table, fields, ... }
  for (const file of files) {
    const src = stripComments(readFileSync(path.join(schemaDir, file), "utf8"));
    const re = /^(model|enum)\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
    for (const m of src.matchAll(re)) {
      const [, kind, name, body] = m;
      const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
      if (kind === "enum") {
        const map = lines.map((l) => l.match(/^@@map\("([^"]+)"\)/)).find(Boolean);
        enums.set(name, { table: map ? map[1] : name, values: lines.filter((l) => !l.startsWith("@@")).map((l) => l.split(/\s+/)[0]) });
        continue;
      }
      const model = { file: file.replace(/\.prisma$/, ""), name, table: name, fields: [], blockPk: null, blockUniques: [] };
      for (const line of lines) {
        if (line.startsWith("@@")) {
          const map = line.match(/^@@map\("([^"]+)"\)/);
          if (map) model.table = map[1];
          const id = line.match(/^@@id\(\s*\[([^\]]*)\]/);
          if (id) model.blockPk = list(id[1]);
          const uq = line.match(/^@@unique\(\s*\[([^\]]*)\]/);
          if (uq) model.blockUniques.push(list(uq[1]));
          continue;
        }
        const f = line.match(/^(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/);
        if (!f) continue;
        model.fields.push({ name: f[1], type: f[2], list: f[3] === "[]", optional: f[3] === "?", attrs: f[4] });
      }
      models.push(model);
    }
  }
  const byName = new Map(models.map((m) => [m.name, m]));
  for (const m of models) {
    const fieldCol = new Map();
    m.cols = [];
    m.rels = [];
    for (const f of m.fields) {
      if (byName.has(f.type)) {
        const rel = f.attrs.match(/@relation\(([^)]*)\)/);
        const fields = rel ? bracket(rel[1], "fields") : null;
        if (fields) m.rels.push({ target: byName.get(f.type), fields, optional: f.optional, field: f.name });
        continue; // relation fields are not columns
      }
      const mapped = f.attrs.match(/@map\("([^"]+)"\)/);
      const col = mapped ? mapped[1] : f.name;
      fieldCol.set(f.name, col);
      const en = enums.get(f.type);
      m.cols.push({
        field: f.name, name: col, optional: f.optional,
        type: (en ? en.table : sqlType(f.type, f.attrs)) + (f.list ? "_array" : ""),
        enum: en ? en.table : null,
        pk: /@id\b/.test(f.attrs), uk: /@unique\b/.test(f.attrs),
      });
    }
    const colOf = (fieldName) => fieldCol.get(fieldName) ?? fieldName;
    const pkCols = m.blockPk ? m.blockPk.map(colOf) : m.cols.filter((c) => c.pk).map((c) => c.name);
    m.pkCols = pkCols;
    for (const c of m.cols) c.pk = pkCols.includes(c.name);
    m.uniques = [...m.cols.filter((c) => c.uk).map((c) => [c.name]), ...m.blockUniques.map((u) => u.map(colOf))];
    m.fkEdges = m.rels.map((r) => ({
      from: m, to: r.target, cols: r.fields.map(colOf), optional: r.optional || r.fields.some((f) => m.cols.find((c) => c.field === f)?.optional),
    }));
    for (const e of m.fkEdges) {
      const set = [...e.cols].sort().join(",");
      e.one = [pkCols, ...m.uniques].some((u) => u.length === e.cols.length && [...u].sort().join(",") === set);
      for (const c of m.cols) if (e.cols.includes(c.name)) c.fk = true;
    }
  }
  return { files: files.map((f) => f.replace(/\.prisma$/, "")), models, enums };
}

// ---------- rendering ----------

const edgeLine = (e) => {
  const left = e.optional ? "|o" : "||";
  const right = e.one ? "o|" : "o{";
  return `    ${e.to.table} ${left}--${right} ${e.from.table} : "${e.cols.join(", ")}"`;
};

function entity(m) {
  const lines = [`    ${m.table} {`];
  const comp = new Map();
  for (const u of m.uniques) if (u.length > 1) for (const c of u) comp.set(c, [...(comp.get(c) ?? []), u.join("+")]);
  for (const c of [...m.cols].sort((a, b) => (b.pk - a.pk) || 0)) {
    const keys = [c.pk && "PK", c.fk && "FK", c.uk && !c.pk && "UK"].filter(Boolean).join(", ");
    const notes = [c.optional ? "nullable" : null, c.enum ? "enum" : null, comp.has(c.name) ? `unique with ${comp.get(c.name).join("; ")}` : null].filter(Boolean).join("; ");
    lines.push(`        ${c.type} ${c.name}${keys ? " " + keys : ""}${notes ? ` "${notes}"` : ""}`);
  }
  lines.push("    }");
  return lines.join("\n");
}

const stub = (t) => `    ${t}`;
const link = (file) => `[${file}](${file}.md)`;

function block(title, tables, ctx) {
  const inSet = new Set(tables.map((t) => t.table));
  const edges = [];
  const stubs = new Map(); // table -> file
  const seen = new Set();
  for (const m of tables) {
    for (const e of m.fkEdges) {
      const key = `${e.from.table}>${e.to.table}>${e.cols}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!inSet.has(e.to.table) && e.to.file === m.file) continue; // same file, other block: not drawn here (listed in text)
      if (!inSet.has(e.to.table)) stubs.set(e.to.table, e.to.file);
      edges.push(e);
    }
    for (const e of ctx.inbound.get(m.table) ?? []) {
      if (e.from.file === m.file) {
        if (inSet.has(e.from.table)) continue; // already drawn from the child's side
        continue;
      }
      if (ctx.inboundCount.get(m.table) > MAX_STUB_EDGES_IN) continue;
      const key = `${e.from.table}>${e.to.table}>${e.cols}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stubs.set(e.from.table, e.from.file);
      edges.push(e);
    }
  }
  const out = ["```mermaid", "erDiagram"];
  for (const m of tables) out.push(entity(m));
  for (const t of [...stubs.keys()].sort()) out.push(stub(t));
  for (const l of edges.map(edgeLine).sort()) out.push(l);
  out.push("```");
  return { text: out.join("\n"), stubs, edges };
}

// Splits a file's tables into feature groups: by the first word of the table name, small groups merged.
function splitByFeature(tables) {
  const groups = new Map();
  for (const t of tables) {
    const key = t.table.split("_")[0];
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return groups;
}

function connectedGroups(tables) {
  // Union tables joined by a foreign key inside the file, then name the group by its most common prefix.
  const parent = new Map(tables.map((t) => [t.table, t.table]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const inFile = new Set(tables.map((t) => t.table));
  for (const t of tables) for (const e of t.fkEdges) if (inFile.has(e.to.table) && e.to.table !== "patient") parent.set(find(t.table), find(e.to.table));
  const comps = new Map();
  for (const t of tables) comps.set(find(t.table), [...(comps.get(find(t.table)) ?? []), t]);
  return [...comps.values()];
}

function main() {
  const { files, models } = parseFiles();
  const byTable = new Map(models.map((m) => [m.table, m]));
  const inbound = new Map();
  for (const m of models) for (const e of m.fkEdges) inbound.set(e.to.table, [...(inbound.get(e.to.table) ?? []), e]);
  const inboundCount = new Map();
  for (const [t, es] of inbound) inboundCount.set(t, es.filter((e) => e.from.file !== byTable.get(t).file).length);
  const ctx = { inbound, inboundCount };
  const fkTotal = models.reduce((n, m) => n + m.fkEdges.length, 0);
  const outputs = new Map();
  const header = (title) => `<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: ${REGEN} -->\n\n# ${title}\n\n> Generated from the Prisma schema by \`backend/scripts/er-diagram.js\`. To regenerate: \`${REGEN}\` (from the repository root). Do not edit by hand.\n`;

  const summary = [];
  let crossTotal = 0;
  for (const file of files) {
    const tables = models.filter((m) => m.file === file).sort((a, b) => a.table.localeCompare(b.table));
    let blocks;
    if (tables.length <= MAX_BLOCK_TABLES) blocks = [{ title: null, tables }];
    else {
      // Group by name prefix; fold groups of fewer than 3 tables into the group they reference most (or "Other").
      const groups = [...splitByFeature(tables)].sort(([a], [b]) => a.localeCompare(b));
      const big = [], small = [];
      for (const [k, ts] of groups) (ts.length >= 3 ? big : small).push([k, ts]);
      blocks = big.map(([k, ts]) => ({ title: `${k} tables`, tables: ts }));
      const other = small.flatMap(([, ts]) => ts);
      if (other.length) blocks.push({ title: "Other tables", tables: other });
      // A block above the limit is split again by foreign-key connectivity.
      blocks = blocks.flatMap((b) => {
        if (b.tables.length <= MAX_BLOCK_TABLES) return [b];
        const comps = connectedGroups(b.tables).sort((x, y) => y.length - x.length);
        return comps.map((c, i) => ({ title: `${b.title} (part ${i + 1})`, tables: c }));
      });
    }
    const cross = { out: new Map(), in: new Map() };
    for (const m of tables) {
      for (const e of m.fkEdges) if (e.to.file !== file) cross.out.set(`${m.table}>${e.to.table}`, e);
      for (const e of inbound.get(m.table) ?? []) if (e.from.file !== file) cross.in.set(`${e.from.table}>${m.table}`, e);
    }
    crossTotal += [...cross.out.values()].length;

    const md = [header(`${file}: tables and relations`)];
    const enumNames = new Set(tables.flatMap((m) => m.cols.filter((c) => c.enum).map((c) => c.enum)));
    md.push(`Schema file: \`backend/prisma/schema/${file}.prisma\`. **${tables.length} tables**, ${tables.reduce((n, m) => n + m.fkEdges.length, 0)} foreign keys declared by these tables.\n`);
    md.push("Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).\n");
    for (const b of blocks) {
      const r = block(b.title, b.tables, ctx);
      if (b.title) md.push(`## ${b.title}\n\nTables: ${b.tables.map((t) => `\`${t.table}\``).join(", ")}.\n`);
      md.push(r.text + "\n");
      const names = [...r.stubs].sort(([a], [b2]) => a.localeCompare(b2));
      if (names.length) md.push(`Stub tables in this diagram: ${names.map(([t, f]) => `\`${t}\` (${link(f)})`).join(", ")}.\n`);
      b.stubs = r.stubs;
    }
    // Same-file relations that cross blocks
    if (blocks.length > 1) {
      const blockOf = new Map(blocks.flatMap((b, i) => b.tables.map((t) => [t.table, i])));
      const x = [];
      for (const m of tables) for (const e of m.fkEdges) if (e.to.file === file && blockOf.get(e.to.table) !== blockOf.get(m.table)) x.push(`\`${m.table}\`.${e.cols.join(", ")} references \`${e.to.table}\``);
      if (x.length) md.push(`## Relations between the blocks above\n\nThese relations join tables drawn in different blocks of this file.\n\n${x.sort().map((s) => `- ${s}`).join("\n")}\n`);
    }
    const outRows = [...cross.out.values()].sort((a, b) => (a.from.table + a.to.table).localeCompare(b.from.table + b.to.table));
    md.push(`## Relations to other schema files\n`);
    if (outRows.length) {
      md.push("This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).\n");
      md.push("| Table here | Column | References | In file |\n|---|---|---|---|");
      for (const e of outRows) md.push(`| \`${e.from.table}\` | \`${e.cols.join(", ")}\` | \`${e.to.table}\` | ${link(e.to.file)} |`);
      md.push("");
    } else md.push("None: no table here references a table of another file.\n");
    const inRows = [...cross.in.values()].sort((a, b) => (a.to.table + a.from.table).localeCompare(b.to.table + b.from.table));
    md.push(`## Referenced from other schema files\n`);
    if (inRows.length) {
      md.push("Tables of other files that reference this file's tables. Where a table here has more than " + MAX_STUB_EDGES_IN + " such references they are listed only, not drawn.\n");
      md.push("| Table here | Referenced by | Column | In file |\n|---|---|---|---|");
      for (const e of inRows) md.push(`| \`${e.to.table}\` | \`${e.from.table}\` | \`${e.cols.join(", ")}\` | ${link(e.from.file)} |`);
      md.push("");
    } else md.push("None.\n");
    if (enumNames.size) md.push(`## Enumerations used\n\nColumns marked \`enum\` have a PostgreSQL enum type shown as the type name: ${[...enumNames].sort().map((e) => `\`${e}\``).join(", ")}. Values are in the Prisma schema file.\n`);
    outputs.set(`${file}.md`, md.join("\n"));
    summary.push({ file, tables: tables.length, fks: tables.reduce((n, m) => n + m.fkEdges.length, 0), cross: outRows.length, blocks: blocks.length });
  }

  // README
  const missing = CORE.filter((t) => !byTable.has(t));
  if (missing.length) throw new Error(`Core tables not in the schema: ${missing.join(", ")}`);
  const coreSet = new Set(CORE);
  const coreEdges = models.filter((m) => coreSet.has(m.table)).flatMap((m) => m.fkEdges).filter((e) => coreSet.has(e.to.table));
  const overview = ["```mermaid", "erDiagram", ...CORE.slice().sort().map((t) => stub(t)), ...[...new Set(coreEdges.map(edgeLine))].sort(), "```"].join("\n");
  const r = [header("Entity-relationship diagrams of the HIS database")];
  r.push(`These diagrams show every table of the HIS PostgreSQL database and the foreign keys between them: **${models.length} tables**, **${fkTotal} foreign keys**, in **${files.length} schema files** (one per module area, see \`backend/prisma/schema/\`). Each schema file has its own page below.\n`);
  r.push(`## How to read the diagrams\n
- Each box is a table, named with its real SQL name (snake_case). Each row is a column: type, name, then markers.
- **PK** primary key. **FK** foreign key (the relation line carries the column name). **UK** unique on that column alone; a unique over several columns is written in the column's note ("unique with a+b").
- Quoted notes after a column: \`nullable\` (the column accepts NULL), \`enum\` (a PostgreSQL enum type, shown as its type name).
- Types: \`varchar_30\` is varchar(30), \`numeric_12_2\` is numeric(12,2), \`*_array\` is an array, \`timestamptz\` is a UTC timestamp, \`date\` is a hospital-local date (Asia/Kolkata) and money columns are \`bigint\` integer paise.
- Relation lines use crow's-foot notation. The line is drawn from the referenced (parent) table to the referencing (child) table:
  - \`||--o{\` one parent, zero or many children, the foreign key is required (NOT NULL).
  - \`|o--o{\` the foreign key is optional (nullable): a child may have no parent.
  - \`||--o|\` and \`|o--o|\` one-to-one: the foreign key column is also unique (or the primary key).
  - The label on the line is the foreign key column (or columns, for a composite key).
- A **stub** is a box with a name and no columns. It is a table that belongs to another schema file, drawn only so a relation can be seen. Open the file named under the diagram to see its columns.
- Not drawn as relations: the audit columns \`created_by_id\` and \`updated_by_id\` (listed as plain columns: the database triggers stamp them from the session user and they are not declared as foreign keys). Not in the diagrams at all: indexes, CHECK constraints, triggers and grants. See [docs/database.md](../../database.md).
- Large files are split into blocks by feature under headings so each block renders; relations between blocks are listed in text.
- A table that has more than ${MAX_STUB_EDGES_IN} references from other files (for example \`patient\`, \`staff\` and \`app_user\`) shows those inbound references in the "Referenced from other schema files" table, not as lines.
`);
  r.push(`## Overview: core entities\n\nA map of the main tables only, without columns. Only foreign keys between these tables are drawn; the others are in the per-file diagrams.\n`);
  r.push(overview + "\n");
  r.push(`## Diagram files\n\n| Diagram | Tables | Foreign keys | Relations to other files | Diagram blocks |\n|---|---|---|---|---|`);
  for (const s of summary) r.push(`| ${link(s.file)} | ${s.tables} | ${s.fks} | ${s.cross} | ${s.blocks} |`);
  r.push(`| **Total** | **${summary.reduce((n, s) => n + s.tables, 0)}** | **${fkTotal}** | **${crossTotal}** | |\n`);
  const linked = new Set(models.flatMap((m) => m.fkEdges.flatMap((e) => [e.from.table, e.to.table])));
  const lone = models.filter((m) => !linked.has(m.table)).sort((a, b) => a.table.localeCompare(b.table));
  r.push(`## Tables with no foreign key\n\n${lone.length} tables neither reference nor are referenced by any table through a foreign key: settings and register tables, and tables that point at other records by kind and id (for example \`approval_request\` and \`audit_event\`) rather than by a foreign key. They appear in their file's diagram with no relation line.\n\n${lone.map((m) => `- \`${m.table}\` (${link(m.file)})`).join("\n")}\n`);
  r.push(`## PNG images\n\nEvery diagram is also an image in [png/](png/), for slides, documents and printing: \`overview.png\` is the map above, \`<file>.png\` each page's diagram, and \`<file>-<n>.png\` each block of a split page (for example \`inpatient-1.png\` to \`inpatient-4.png\`). Regenerate them after \`${REGEN}\` with \`npm run docs:er:png -w backend\` (it uses Playwright's Chromium and loads Mermaid from the internet).\n`);
  r.push(`## How this is made\n
Generated by \`backend/scripts/er-diagram.js\` from \`backend/prisma/schema/*.prisma\` (the table name is each model's \`@@map\`; a relation is drawn only where the schema declares it with \`@relation(fields: ...)\`). The Prisma schema is complete: the foreign keys of a database built by replaying every migration (\`pg_constraint\`) equal the relations declared in the schema, so none exist only in hand-written SQL (\`npm run db:check\` keeps migrations and schema identical).

Regenerate after any schema change: \`${REGEN}\`. The output is sorted, so a run with no schema change produces no diff. \`${REGEN} -- --check\` fails when the files are out of date.
`);
  outputs.set("README.md", r.join("\n"));

  const check = process.argv.includes("--check");
  mkdirSync(outDir, { recursive: true });
  let stale = 0;
  for (const [name, text] of outputs) {
    const p = path.join(outDir, name);
    const body = text.replace(/\n+$/, "") + "\n";
    if (check) { if (!existsSync(p) || readFileSync(p, "utf8") !== body) { stale++; console.error(`out of date: ${name}`); } }
    else writeFileSync(p, body);
  }
  if (check) { if (stale) process.exit(1); console.log("ER diagrams are up to date"); return; }
  console.log(`${models.length} tables, ${fkTotal} foreign keys, ${crossTotal} cross-file relations, ${files.length} files + README written to docs/design/er/`);
}

main();
