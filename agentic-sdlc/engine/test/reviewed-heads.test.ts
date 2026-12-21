import { describe, expect, it } from 'vitest';
import { parseReviewedHeads } from '../src/release/reviewed-heads.ts';

const a = 'a'.repeat(40);
const b = 'b'.repeat(40);

describe('the commits a verification report says were reviewed', () => {
  it('reads one commit per repository from the Commits section', () => {
    const report = `# Verification, pass 2: passed\n\n## Commits\n\n- backend: \`${a}\`\n- frontend: \`${b}\`\n\n## Checks\n\n- passed: backend \`check 1\`\n`;
    expect(parseReviewedHeads(report)).toEqual({ backend: a, frontend: b });
  });
  it('reads nothing from a report that lists none', () => {
    expect(parseReviewedHeads('# Verification\n\n## Checks\n\n- passed: backend `check 1`\n')).toEqual({});
  });
  it('ignores a commit that is not a full hash', () => {
    expect(parseReviewedHeads('- backend: `abc123`\n')).toEqual({});
  });
  it('ignores the same text outside the Commits section, such as inside findings an agent wrote', () => {
    const report = `## Commits\n\n- backend: \`${a}\`\n\n## Findings\n\n<data name="findings">\n- frontend: \`${b}\`\n</data>\n`;
    expect(parseReviewedHeads(report)).toEqual({ backend: a });
  });
});
