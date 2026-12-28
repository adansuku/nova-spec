'use strict';

const fs = require('fs');
const yaml = require('js-yaml');
const { writeAtomic } = require('./sync.js');
const { normalizeConfig, renderConfig } = require('./config.js');

// Each migration is { name, detect(parsed, text), apply(parsed) → text }.
// Detection is structural (presence/absence of keys), so any older config —
// with or without the pre-1.1 text migrations applied — converges to the
// current schema. Idempotent: the output never matches `detect` again.
const LEGACY_KEYS = ['jira', 'gitlab', 'github'];

const MIGRATIONS = [
  {
    // 1.1: integrations moved from REST/CLI (tokens, gh/glab) to MCP agents.
    // Legacy `jira:` / `gitlab:` / `github:` blocks and `forge.cli` become the
    // `agents:` block. Secrets (jira.token, email, *.token) are dropped.
    name: 'agents-via-mcp',
    detect: (parsed) =>
      !parsed.agents ||
      LEGACY_KEYS.some((k) => k in parsed) ||
      Boolean(parsed.forge && 'cli' in parsed.forge),
    apply: (parsed) => renderConfig(normalizeConfig(parsed)),
  },
];

function migrateConfig(configPath) {
  if (!fs.existsSync(configPath)) return { applied: [] };

  const original = fs.readFileSync(configPath, 'utf8');
  let parsed;
  try {
    parsed = yaml.load(original) || {};
  } catch (_) {
    // Malformed YAML: never rewrite what we can't read. The CLI reports it.
    return { applied: [], error: 'invalid-yaml' };
  }

  let current = original;
  const applied = [];
  for (const migration of MIGRATIONS) {
    if (migration.detect(parsed, current)) {
      current = migration.apply(parsed);
      parsed = yaml.load(current) || {};
      applied.push(migration.name);
    }
  }

  if (current !== original) writeAtomic(configPath, current);
  return { applied };
}

module.exports = { migrateConfig, MIGRATIONS };
