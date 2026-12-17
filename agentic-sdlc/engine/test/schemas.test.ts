import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { exportedSchemas } from '../src/contracts/index.ts';

const dir = fileURLToPath(new URL('../../schemas/', import.meta.url));

it('has one committed v1 JSON Schema file per contract, and no strays', () => {
  const expected = Object.keys(exportedSchemas).map((n) => `${n}.v1.schema.json`).sort();
  expect(readdirSync(dir).sort()).toEqual(expected);
});

it.each(Object.keys(exportedSchemas))('%s is a draft 2020-12 schema', (name) => {
  const schema: { $schema?: string } = JSON.parse(readFileSync(`${dir}${name}.v1.schema.json`, 'utf8'));
  expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
});
