/**
 * A repository can contain files that Claude Code loads by name: instructions, skills, settings, MCP servers.
 * Before an agent is started in a checkout they are renamed, so the agent can read them and nothing obeys them (AC-30).
 */
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const LOADED_BY_AGENTS = new Set(['.claude', '.mcp.json', 'claude.md', 'claude.local.md']);
const SUFFIX = '.from-repository';

/** Renames them throughout `root`. The returned function puts back whatever is still there under its hidden name. */
export function hideAgentFiles(root: string): () => void {
  const hidden: { from: string; to: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      let path = join(dir, entry.name);
      if (LOADED_BY_AGENTS.has(entry.name.toLowerCase())) {
        const to = `${path}${SUFFIX}`;
        if (existsSync(to)) throw new Error(`the repository contains both ${entry.name} and ${entry.name}${SUFFIX}, so no agent was started on it`);
        renameSync(path, to);
        hidden.push({ from: path, to });
        path = to;
      }
      if (entry.isDirectory()) walk(path);
    }
  };
  walk(root);
  return () => {
    // Innermost first: a hidden file inside a hidden directory is restored before its parent moves.
    for (const { from, to } of hidden.reverse()) if (existsSync(to)) renameSync(to, from);
    hidden.length = 0;
  };
}
