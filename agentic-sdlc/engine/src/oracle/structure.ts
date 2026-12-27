/**
 * The structure of a schema that existed before this tool: tables, columns and keys. Never a row of it.
 *
 * A person approves it before anything is designed with it. Later readings are compared with what was approved.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

const name = z.string().min(1).max(260);
const Key = z.strictObject({ name, columns: z.array(name) });
export const ExistingTable = z.strictObject({
  name,
  columns: z.array(z.strictObject({ name, type: name, nullable: z.boolean() })),
  primary_key: z.array(name),
  unique: z.array(Key),
  foreign_keys: z.array(Key.extend({ references: name })),
});
export const SchemaStructure = z.strictObject({ schema: name, tables: z.array(ExistingTable) });
export type ExistingTable = z.output<typeof ExistingTable>;
export type SchemaStructure = z.output<typeof SchemaStructure>;

/** Whether another system uses the schema, as far as the person who connected it knows. */
export const SharedUse = z.enum(['yes', 'no', 'unknown']);
export type SharedUse = z.output<typeof SharedUse>;

/** What was read last, for a person to look at. */
export interface TablesView {
  shared: SharedUse;
  fingerprint: string;
  read_at: string;
  structure: SchemaStructure;
  /** Whether this is what a person approved. */
  approved: boolean;
  /** What differs from what was approved before. */
  differences: string[];
  /** How the tables are created and changed, as found in the files of the code. Null when unknown. */
  migrations: string | null;
}

const byName = <T extends { name: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/** The same tables in the same order, however the database listed them. The order of columns is part of a table. */
export function ordered(structure: SchemaStructure): SchemaStructure {
  return { schema: structure.schema, tables: byName(structure.tables).map((t) => ({ ...t, unique: byName(t.unique), foreign_keys: byName(t.foreign_keys) })) };
}

export const fingerprintOf = (structure: SchemaStructure): string => createHash('sha256').update(JSON.stringify(ordered(structure))).digest('hex');

/** Names as Oracle keeps them: without quotes or owner, in capitals unless quoted. */
export function tableName(written: string): string {
  const last = written.trim().match(/"[^"]+"|[^".\s]+/g)?.at(-1) ?? '';
  return last.startsWith('"') ? last.slice(1, -1) : last.toUpperCase();
}

const keyText = (t: ExistingTable): string[] => [
  ...(t.primary_key.length > 0 ? [`primary key (${t.primary_key.join(', ')})`] : []),
  ...t.unique.map((k) => `unique (${k.columns.join(', ')})`),
  ...t.foreign_keys.map((k) => `(${k.columns.join(', ')}) refers to ${k.references}`),
];

/** What is different now, a sentence for each difference. */
export function differences(approved: SchemaStructure, current: SchemaStructure): string[] {
  const now = new Map(current.tables.map((t) => [t.name, t]));
  const before = new Map(approved.tables.map((t) => [t.name, t]));
  const found: string[] = [];
  for (const old of byName(approved.tables)) {
    const table = now.get(old.name);
    if (!table) {
      found.push(`${old.name} is gone.`);
      continue;
    }
    const columns = new Map(table.columns.map((c) => [c.name, c]));
    for (const column of old.columns) {
      const other = columns.get(column.name);
      if (!other) found.push(`${old.name}: the column ${column.name} is gone.`);
      else if (other.type !== column.type) found.push(`${old.name}: ${column.name} was ${column.type} and is now ${other.type}.`);
      else if (other.nullable !== column.nullable) found.push(`${old.name}: ${column.name} ${other.nullable ? 'may now be empty' : 'may no longer be empty'}.`);
    }
    for (const column of table.columns) if (!old.columns.some((c) => c.name === column.name)) found.push(`${old.name}: there is a new column ${column.name}, ${column.type}.`);
    const [had, has] = [keyText(old), keyText(table)];
    for (const key of had) if (!has.includes(key)) found.push(`${old.name}: it no longer has ${key}.`);
    for (const key of has) if (!had.includes(key)) found.push(`${old.name}: it now has ${key}.`);
  }
  for (const table of byName(current.tables)) if (!before.has(table.name)) found.push(`${table.name} is new.`);
  // Such as columns in another order, or a key with another name.
  if (found.length === 0 && fingerprintOf(approved) !== fingerprintOf(current)) found.push('The order of columns or the name of a key is different.');
  return found;
}

/** For the agents: one line for each table. */
export function structureText(structure: SchemaStructure): string {
  if (structure.tables.length === 0) return 'The schema has no tables.';
  return ordered(structure).tables.map((t) => `${t.name}: ${t.columns.map((c) => `${c.name} ${c.type}${c.nullable ? '' : ' not null'}`).join(', ')}${keyText(t).map((k) => `; ${k}`).join('')}`).join('\n');
}

const NAME = String.raw`((?:"[^"]+"|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|[\w$#]+))?)`;
const TOUCHES = [
  String.raw`\b(?:ALTER|DROP|TRUNCATE)\s+TABLE\s+${NAME}`,
  String.raw`\bRENAME\s+${NAME}\s+TO\b`,
  String.raw`\bCREATE\s+(?:UNIQUE\s+|BITMAP\s+)?INDEX\s+${NAME}\s+ON\s+${NAME}`,
  String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?TRIGGER\b[\s\S]{0,400}?\bON\s+${NAME}`,
  String.raw`\bCOMMENT\s+ON\s+TABLE\s+${NAME}`,
  String.raw`\b(?:DELETE\s+FROM|INSERT\s+INTO|MERGE\s+INTO)\s+${NAME}`,
  String.raw`\bUPDATE\s+${NAME}\s+(?:\w+\s+)?SET\b`,
].map((pattern) => new RegExp(pattern, 'gi'));

/** The tables that a database script changes, in structure or in content. A table it creates is not one of them. */
export function tablesChangedBy(script: string): string[] {
  // Comments and text in quotes can name a table without touching it.
  const sql = script.replaceAll(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replaceAll(/'(?:[^']|'')*'/g, "''");
  return [...new Set(TOUCHES.flatMap((pattern) => [...sql.matchAll(pattern)].map((m) => tableName(m.slice(1).filter(Boolean).at(-1) ?? ''))))].filter(Boolean).sort();
}
