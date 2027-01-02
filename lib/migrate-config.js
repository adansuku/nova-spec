'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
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

// What a migration would do, without writing anything.
// → { exists, error, original, migrated, applied, changes, secrets }
function planMigration(configPath) {
  const plan = { exists: false, error: null, original: '', migrated: '', applied: [], changes: [], secrets: [] };
  if (!fs.existsSync(configPath)) return plan;
  plan.exists = true;
  plan.original = fs.readFileSync(configPath, 'utf8');
  plan.migrated = plan.original;

  let parsed;
  try {
    parsed = yaml.load(plan.original) || {};
  } catch (_) {
    // Malformed YAML: never rewrite what we can't read. The CLI reports it.
    plan.error = 'invalid-yaml';
    return plan;
  }

  const { findSecrets } = require('./share-config.js');
  plan.secrets = findSecrets(parsed);
  plan.changes = describeChanges(parsed, plan.secrets);

  for (const migration of MIGRATIONS) {
    if (migration.detect(parsed, plan.migrated)) {
      plan.migrated = migration.apply(parsed);
      parsed = yaml.load(plan.migrated) || {};
      plan.applied.push(migration.name);
    }
  }
  if (!plan.applied.length) plan.changes = [];
  return plan;
}

// The changes in words a person can check against their old file.
function describeChanges(parsed, secrets) {
  const changes = [];
  const jira = parsed.jira || {};
  if ('jira' in parsed) {
    changes.push('`jira:` becomes `agents.nova-jira` (url → site; project and transitions kept)');
    if (jira.done_transition_id || (jira.transitions && jira.transitions.done)) {
      changes.push('the Jira "done" transition becomes `transitions.on_pr`: nova-spec moves the ticket when the PR/MR opens, not to Done');
    }
  }
  if ('gitlab' in parsed) changes.push('`gitlab:` becomes `agents.nova-gitlab` (host kept)');
  if ('github' in parsed) changes.push('`github:` becomes `agents.nova-github`');
  if (parsed.forge && 'cli' in parsed.forge) changes.push('`forge.cli` is removed: pull/merge requests go through MCP, not gh / glab');
  if (!parsed.agents) changes.push('an `agents:` block is added, one entry per MCP agent');
  if (secrets.length) changes.push(`secrets are dropped: ${secrets.join(', ')}`);
  changes.push('comments and key order are rewritten to the standard layout');
  return changes;
}

// The previous file, kept outside the repo because it may hold tokens.
function backupDir() {
  return process.env.NOVA_SPEC_BACKUP_DIR || path.join(os.homedir(), '.nova-spec-backups');
}

function backupConfig(configPath, content) {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const project = path.basename(path.dirname(path.dirname(path.resolve(configPath)))) || 'project';
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  // Never overwrite an earlier copy: two rewrites in the same second get -2, -3…
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${project}-config-${stamp}${n > 1 ? `-${n}` : ''}.yml`);
    try {
      fs.writeFileSync(file, content, { mode: 0o600, flag: 'wx' });
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST' || n >= 50) throw err;
    }
  }
}

// Apply the plan. The previous file is backed up first; a backup that can't be
// written stops the migration, because the rewrite drops secrets for good.
function migrateConfig(configPath) {
  const plan = planMigration(configPath);
  if (!plan.exists) return { applied: [] };
  if (plan.error) return { applied: [], error: plan.error };
  if (plan.migrated === plan.original) return { applied: plan.applied };

  let backup;
  try {
    backup = backupConfig(configPath, plan.original);
  } catch (err) {
    return { applied: [], error: 'backup-failed', detail: err.message };
  }
  writeAtomic(configPath, plan.migrated);
  return { applied: plan.applied, backup, changes: plan.changes, secrets: plan.secrets };
}

// Minimal line diff (LCS). Config files are a few dozen lines.
function diffLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const lcs = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ sign: '-', line: a[i++] });
    } else {
      out.push({ sign: '+', line: b[j++] });
    }
  }
  while (i < a.length) out.push({ sign: '-', line: a[i++] });
  while (j < b.length) out.push({ sign: '+', line: b[j++] });
  return out;
}

module.exports = { migrateConfig, planMigration, diffLines, backupDir, backupConfig, MIGRATIONS };
