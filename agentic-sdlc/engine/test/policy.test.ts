import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePolicy } from '../src/policy/policy.ts';

const source = readFileSync(fileURLToPath(new URL('../../policy.yaml', import.meta.url)), 'utf8');

describe('policy.yaml', () => {
  const policy = parsePolicy(source);

  it.each(['G1', 'G2', 'G4'] as const)('%s can be skipped with a full record', (gate) => {
    expect(policy.gates[gate].skippable).toBe(true);
  });
  it.each(['G3', 'G5'] as const)('%s cannot be skipped and says why', (gate) => {
    expect(policy.gates[gate].skippable).toBe(false);
    expect(policy.gates[gate].skip_forbidden_reason).toBeTruthy();
  });
  it.each(['G3', 'G5'] as const)('refuses to load a policy that makes %s skippable', (gate) => {
    const tampered = source.replace(new RegExp(`(  ${gate}:[\\s\\S]*?skippable: )false`), '$1true');
    expect(tampered).not.toBe(source);
    expect(() => parsePolicy(tampered)).toThrow(/immutable/);
  });
  it('refuses a pass budget above the contract maximum of 3', () => {
    expect(() => parsePolicy(source.replace('max_implementation_passes: 3', 'max_implementation_passes: 30'))).toThrow();
  });
  it('hashes content, not line endings', () => {
    expect(parsePolicy(source.replace(/\r?\n/g, '\r\n')).hash).toBe(policy.hash);
    expect(policy.hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it.each(['G1', 'G2', 'G3', 'G4', 'G5'] as const)('%s offers at least one Fix target', (gate) => {
    expect(policy.gates[gate].fix_targets.length).toBeGreaterThan(0);
  });
});
