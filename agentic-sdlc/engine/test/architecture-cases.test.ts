/**
 * AC-54: recommendations differ with the case. The fixture holds the output of the live architecture phase (real Claude, recorded)
 * for three requirement sets. These tests check properties of those recordings, not exact wording.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BACKEND_ORGANIZATIONS, FRONTEND_ORGANIZATIONS, OPTIONAL_PATTERNS, TOPOLOGIES } from '../src/architecture/catalogue.ts';

interface Case {
  requirements: string;
  baseline?: string;
  backend: { recommended: string; rationale: string };
  topology: { recommended: string; rationale: string };
  patterns: string[];
  frontend: { recommended: string; rationale: string };
  missing_information: string[];
}
const recorded = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/architecture-cases.json', import.meta.url)), 'utf8')) as { cases: Record<'simple_crud' | 'complex_workflow' | 'brownfield', Case> };
const { simple_crud: crud, complex_workflow: complex, brownfield } = recorded.cases;
const ids = (text: string) => new Set(text.match(/REQ-\d+/g) ?? []);

describe('the three recorded cases', () => {
  it.each(Object.entries(recorded.cases))('%s uses only options from the catalogue', (_name, c) => {
    expect(BACKEND_ORGANIZATIONS as readonly string[]).toContain(c.backend.recommended);
    expect(TOPOLOGIES as readonly string[]).toContain(c.topology.recommended);
    expect(FRONTEND_ORGANIZATIONS as readonly string[]).toContain(c.frontend.recommended);
    for (const pattern of c.patterns) expect(OPTIONAL_PATTERNS as readonly string[]).toContain(pattern);
  });
  it.each(Object.entries(recorded.cases))('%s gives backend, topology and frontend their own rationale, each tied to requirements', (_name, c) => {
    const given = ids(c.requirements);
    const rationales = [c.backend.rationale, c.topology.rationale, c.frontend.rationale];
    expect(new Set(rationales).size).toBe(3);
    for (const rationale of rationales) {
      const cited = [...ids(rationale)];
      expect(cited.length).toBeGreaterThan(0);
      for (const id of cited) expect(given).toContain(id);
    }
  });
  it.each(Object.entries(recorded.cases))('%s says what is missing', (_name, c) => {
    expect(c.missing_information.length).toBeGreaterThan(0);
  });
});

describe('recommendations differ with the case, and nothing optional is forced', () => {
  it('a simple CRUD application gets the simplest shape: no optional patterns, one deployable, no micro-frontends', () => {
    expect(crud.patterns).toEqual([]);
    expect(crud.topology.recommended).toBe('modular_monolith');
    expect(['layered', 'feature_based']).toContain(crud.backend.recommended);
    expect(crud.frontend.recommended).not.toBe('micro_frontends');
  });
  it('a complex workflow domain gets a richer backend and the patterns its requirements call for', () => {
    expect(complex.backend.recommended).not.toBe(crud.backend.recommended);
    expect(['hexagonal', 'clean', 'vertical_slice', 'custom_hybrid']).toContain(complex.backend.recommended);
    expect(complex.patterns.length).toBeGreaterThan(0);
    expect(complex.patterns).not.toEqual(crud.patterns);
  });
  it('microservices are not chosen when no requirement asks for independent deployment', () => {
    for (const c of [crud, complex, brownfield]) expect(c.topology.recommended).not.toBe('microservices');
    expect(complex.topology.rationale).toMatch(/independent deployment/i);
  });
  it('a brownfield change keeps the baseline instead of restructuring it', () => {
    expect(brownfield.baseline).toContain('feature packages');
    expect(brownfield.backend.recommended).toBe('feature_based');
    expect(brownfield.frontend.recommended).toBe('feature_based_spa');
    expect(brownfield.patterns).toEqual([]);
    expect(brownfield.backend.rationale).toMatch(/existing/i);
  });
  it('the three cases do not all get the same answer', () => {
    const shape = (c: Case) => JSON.stringify([c.backend.recommended, c.patterns, c.frontend.recommended]);
    expect(new Set([crud, complex, brownfield].map(shape)).size).toBe(3);
  });
});
