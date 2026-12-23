/** Architecture catalogue and selection rules (plan section 5.2). */
import { z } from 'zod';

export const BACKEND_ORGANIZATIONS = ['layered', 'feature_based', 'vertical_slice', 'clean', 'hexagonal', 'custom_hybrid'] as const;
export const TOPOLOGIES = ['modular_monolith', 'microservices', 'existing'] as const;
export const OPTIONAL_PATTERNS = ['cqrs', 'ddd', 'transactional_outbox', 'messaging', 'saga', 'event_driven'] as const;
export const FRONTEND_ORGANIZATIONS = ['component_page', 'feature_based_spa', 'feature_sliced', 'clean', 'route_centric', 'micro_frontends', 'custom_hybrid'] as const;

export interface Option {
  id: string;
  label: string;
  fits: string;
  tradeoff: string;
}
export interface Recommendation {
  simulated: boolean;
  requirements_revision: string;
  missing_information: string[];
  /** The backend parts are absent when the iteration builds no backend, and the frontend when it builds none. */
  backend?: { recommended: string; rationale: string; evidence: string[]; options: Option[]; dependency_rules: string[] } | undefined;
  topology?: { recommended: string; rationale: string; options: Option[] } | undefined;
  patterns?: { recommended: string[]; options: Option[] } | undefined;
  frontend?: { recommended: string; rationale: string; evidence: string[]; options: Option[]; dependency_rules: string[] } | undefined;
}
/** With every part present, as the catalogue has it. */
export type FullRecommendation = Recommendation & { [K in 'backend' | 'topology' | 'patterns' | 'frontend']-?: NonNullable<Recommendation[K]> };

/** Leaves out the parts that are not built, so nobody is asked about them. */
export function onlyFor(rec: Recommendation, roles: readonly ('backend' | 'frontend')[]): Recommendation {
  const { backend, topology, patterns, frontend, ...rest } = rec;
  return { ...rest, ...(roles.includes('backend') ? { backend, topology, patterns } : {}), ...(roles.includes('frontend') ? { frontend } : {}) };
}

const o = (id: string, label: string, fits: string, tradeoff: string): Option => ({ id, label, fits, tradeoff });

/**
 * Where a change to an existing system goes: the only two topologies such a change can choose between. When a person has
 * decided about the service already, only that one is left, so nobody is asked the same thing twice.
 */
export function forExistingSystem(rec: FullRecommendation, decided?: 'existing' | 'microservices'): FullRecommendation {
  if (decided) {
    const both = forExistingSystem(rec);
    return { ...both, topology: { recommended: decided, rationale: 'A person decided this at the start, when the architect compared the request with the service catalogue.', options: both.topology.options.filter((o) => o.id === decided) } };
  }
  return {
    ...rec,
    topology: {
      recommended: 'existing',
      rationale: 'The change shares data and releases with the existing service. Nothing in it needs to be deployed or scaled on its own.',
      options: [
        o('existing', 'In the existing service', 'The change uses the same data and is released together with it', 'The existing service grows'),
        o('microservices', 'As a new microservice', 'It has to be released, scaled or isolated on its own', 'One more service to run, and calls between services'),
      ],
    },
  };
}

/** Fixture used by the simulated flow. In a live run the Architect agent's validated output takes its place. */
export function simulatedRecommendation(requirementsRevision: string): FullRecommendation {
  return {
    simulated: true,
    requirements_revision: requirementsRevision,
    missing_information: ['Expected peak load has not been stated.'],
    backend: {
      recommended: 'feature_based',
      rationale: 'Independent business features with straightforward Oracle transactions.',
      evidence: ['REQ-001'],
      dependency_rules: ['controller -> application service -> domain -> repository', 'features do not import each other\'s internals'],
      options: [
        o('layered', 'Layered', 'Small CRUD services with stable scope', 'Cross-feature coupling grows with the codebase'),
        o('feature_based', 'Feature-based', 'Enterprise CRUD with independently evolving features', 'Module boundaries need enforcing'),
        o('vertical_slice', 'Vertical Slice', 'Many independent workflows that change separately', 'Business rules can get duplicated between slices'),
        o('clean', 'Clean Architecture', 'Rich domain rules', 'More abstractions to justify and maintain'),
        o('hexagonal', 'Hexagonal', 'Several replaceable integrations', 'Extra interfaces and wiring'),
        o('custom_hybrid', 'Custom hybrid', 'Evidence justifies a combination', 'Boundaries must be written down explicitly'),
      ],
    },
    topology: {
      recommended: 'modular_monolith',
      rationale: 'Nothing in the requirements calls for independent deployment or scaling.',
      options: [
        o('modular_monolith', 'Modular monolith', 'One team, one release cadence', 'Modules scale together'),
        o('microservices', 'Microservices', 'Independent release, scaling or isolation is required', 'Distributed transactions and more operations work'),
        o('existing', 'Existing approved topology', 'An approved baseline already exists', 'Inherits its constraints'),
      ],
    },
    patterns: {
      recommended: [],
      options: [
        o('cqrs', 'CQRS', 'Strong read/write asymmetry', 'Two models to keep consistent; not justified for ordinary CRUD'),
        o('ddd', 'DDD', 'Complex domain with real aggregates', 'Modelling overhead'),
        o('transactional_outbox', 'Transactional outbox', 'Events must not be lost after a commit', 'A relay to run and monitor'),
        o('messaging', 'Messaging', 'Asynchronous integration is required', 'A broker to operate'),
        o('saga', 'Saga', 'A business process spans services', 'Compensation logic and harder debugging'),
        o('event_driven', 'Event-driven integration', 'Consumers react independently', 'Eventual consistency'),
      ],
    },
    frontend: {
      recommended: 'feature_based_spa',
      rationale: 'Forms and list/detail routes benefit from feature ownership and shared components.',
      evidence: ['REQ-001'],
      dependency_rules: ['routes compose features', 'features call the API only through the data-access layer'],
      options: [
        o('component_page', 'Component/page SPA', 'Few routes and little shared state', 'Feature logic scatters as it grows'),
        o('feature_based_spa', 'Feature-based SPA', 'Enterprise CRUD and workflows', 'Shared-code boundaries need enforcing'),
        o('feature_sliced', 'Feature-Sliced Design', 'Large SPA with reusable entities', 'Formal layers are heavy for a small app'),
        o('clean', 'Clean / Hexagonal', 'UI-independent business rules', 'Easy to over-abstract'),
        o('route_centric', 'Route-centric', 'Deep links and route data loading dominate', 'Shared features still need a home'),
        o('micro_frontends', 'Micro-frontends', 'Autonomous teams with separate releases', 'Large runtime, versioning and consistency cost'),
        o('custom_hybrid', 'Custom hybrid', 'Specific evidence justifies a combination', 'Ownership must be documented'),
      ],
    },
  };
}

const SelectionInput = z.strictObject({
  backend: z.strictObject({
    organization: z.enum(BACKEND_ORGANIZATIONS),
    topology: z.enum(TOPOLOGIES),
    optional_patterns: z.array(z.enum(OPTIONAL_PATTERNS)),
    database: z.literal('oracle', { error: 'Oracle Database is the only permitted application persistence' }).default('oracle'),
  }).optional(),
  frontend: z.strictObject({ organization: z.enum(FRONTEND_ORGANIZATIONS) }).optional(),
  rationale: z.string().trim().optional(),
});
export type Selection = z.output<typeof SelectionInput>;

export function validateSelection(input: unknown, rec: Recommendation): { ok: true; selection: Selection } | { ok: false; message: string } {
  const parsed = SelectionInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  const s = parsed.data;
  for (const part of ['backend', 'frontend'] as const) {
    if (rec[part] && !s[part]) return { ok: false, message: `${part}: choose an architecture for the ${part}` };
    if (!rec[part] && s[part]) return { ok: false, message: `${part}: this iteration builds no ${part}, so it has no architecture to choose` };
  }
  const { topology } = s.backend ?? {};
  if (topology && rec.topology && !rec.topology.options.some((option) => option.id === topology)) {
    return { ok: false, message: `backend.topology: choose one of ${rec.topology.options.map((option) => option.id).join(', ')}` };
  }
  const otherwise =
    s.backend?.organization !== rec.backend?.recommended ||
    s.frontend?.organization !== rec.frontend?.recommended ||
    [...(s.backend?.optional_patterns ?? [])].sort().join() !== [...(rec.patterns?.recommended ?? [])].sort().join();
  const deviates = otherwise || s.backend?.topology !== rec.topology?.recommended;
  // Keeping a change in the existing service is the owner's call, and never needs an argument against the agent.
  if (!otherwise && !s.rationale && s.backend?.topology === 'existing' && rec.topology?.recommended === 'microservices') {
    return { ok: true, selection: { ...s, rationale: 'The person who chose the architecture keeps the change in the existing service.' } };
  }
  if (deviates && !s.rationale) return { ok: false, message: 'a rationale is required when the selection differs from the recommendation' };
  return { ok: true, selection: s };
}
