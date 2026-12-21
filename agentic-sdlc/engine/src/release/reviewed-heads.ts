/** The commit a person reviewed in each repository, as the verification report records it. */
export function parseReviewedHeads(report: string): Partial<Record<'backend' | 'frontend', string>> {
  const section = /^## Commits\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(report)?.[1] ?? '';
  const heads: Partial<Record<'backend' | 'frontend', string>> = {};
  for (const match of section.matchAll(/^- (backend|frontend): `([0-9a-f]{40,64})`$/gm)) {
    const role = match[1] as 'backend' | 'frontend';
    heads[role] = match[2] ?? '';
  }
  return heads;
}
