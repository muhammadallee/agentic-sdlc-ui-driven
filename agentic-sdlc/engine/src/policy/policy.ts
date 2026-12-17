/** Loads and validates `policy.yaml`. Immutable controls are literals: a file that weakens them does not load. */
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { z } from 'zod';

const immutable = { error: 'immutable control: this gate cannot be made skippable' };
const text = z.string().trim().min(1);
const fixTargets = z.array(text).min(1);
const skippableGate = z.strictObject({
  title: text,
  skippable: z.boolean(),
  skip_forbidden_reason: text.optional(),
  fix_targets: fixTargets,
});
const mandatoryGate = z.strictObject({
  title: text,
  skippable: z.literal(false, immutable),
  skip_forbidden_reason: text,
  fix_targets: fixTargets,
});

const PolicyFile = z.strictObject({
  schema_version: z.literal(1),
  limits: z.strictObject({
    max_implementation_passes: z.int().min(1).max(3),
    max_job_attempts: z.int().min(1).max(10),
  }),
  gates: z.strictObject({
    G0: mandatoryGate,
    G1: skippableGate,
    G2: skippableGate,
    G3: mandatoryGate,
    G4: skippableGate,
    G5: mandatoryGate,
  }),
});

export type Policy = z.infer<typeof PolicyFile> & { hash: string };

export function parsePolicy(source: string): Policy {
  const normalised = source.replace(/\r\n/g, '\n');
  const file = PolicyFile.parse(parse(normalised));
  return { ...file, hash: createHash('sha256').update(normalised).digest('hex') };
}
