'use strict';

// Reads novaspec/config.yml and says what is wrong with it, in words a person
// can act on. It changes nothing. Used by `nova-spec config --check`, by `sync`
// and by the session-start hook, which passes the list to Claude.
//
// normalizeConfig always returns something usable: a typo in a key or a value
// silently becomes the default. That is what this looks for.

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { configPath, normalizeConfig, resolveForge, FACTORY_DEFAULTS } = require('./config.js');
const { TRACKERS, TRACKER_KEYS, isGenericTracker } = require('./trackers.js');

const FORGE_TYPES = ['auto', 'github', 'gitlab', 'none'];
const FACTORY_KEYS = [...Object.keys(FACTORY_DEFAULTS), 'max_threads'];
const FIX_ASK = 'npx nova-spec config';

// Edit distance, for "did you mean".
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function closest(word, candidates) {
  const best = candidates.map((c) => [distance(word, c), c]).sort((x, y) => x[0] - y[0])[0];
  return best && best[0] <= 3 ? best[1] : null;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

// → { installed, problems: [{ level: 'error' | 'warning', message, fix }] }
// error: nova-spec can't do what the file asks. warning: it works, but not as written.
function checkConfig(cwd = process.cwd()) {
  const problems = [];
  const add = (level, message, fix = FIX_ASK) => problems.push({ level, message, fix });
  const file = configPath(cwd);

  if (!fs.existsSync(path.join(cwd, 'novaspec'))) return { installed: false, problems };
  if (!fs.existsSync(file)) {
    add('error', 'novaspec/config.yml is missing, so every command runs on defaults (no work tracker, base branch "main").');
    return { installed: true, problems };
  }

  let raw;
  try {
    raw = yaml.load(fs.readFileSync(file, 'utf8')) || {};
  } catch (err) {
    const where = err.mark ? ` (line ${err.mark.line + 1})` : '';
    add('error', `novaspec/config.yml is not valid YAML${where}: ${err.reason || err.message}. Nothing in it is being read.`, 'fix the YAML by hand, then run: npx nova-spec config --check');
    return { installed: true, problems };
  }
  if (!isObject(raw)) {
    add('error', 'novaspec/config.yml does not hold a list of keys. Nothing in it is being read.');
    return { installed: true, problems };
  }

  // Old format and secrets
  const { planMigration } = require('./migrate-config.js');
  const plan = planMigration(file);
  if (plan.migrated !== plan.original) {
    add('warning', 'novaspec/config.yml uses the format from before the MCP agents.', 'npx nova-spec migrate');
  }
  if (plan.secrets.length) {
    add('warning', `novaspec/config.yml holds what looks like a secret (${plan.secrets.join(', ')}). nova-spec reads no tokens: every integration goes through an MCP server.`, 'remove those keys; then the file can be committed');
  }

  const cfg = normalizeConfig(raw);

  // Values that are one of a list
  if ('ticket_system' in raw && ![...TRACKER_KEYS, 'none'].includes(text(raw.ticket_system))) {
    const hint = closest(text(raw.ticket_system), TRACKER_KEYS);
    add('error', `ticket_system: "${text(raw.ticket_system)}" is not a tracker nova-spec knows${hint ? ` (did you mean "${hint}"?)` : ''}. Tickets can't be read.`, 'npx nova-spec mcp list, then npx nova-spec config');
  }
  const forgeType = isObject(raw.forge) ? raw.forge.type : undefined;
  if (forgeType !== undefined && !FORGE_TYPES.includes(text(forgeType))) {
    add('error', `forge.type: "${text(forgeType)}" is not one of ${FORGE_TYPES.join(', ')}. PRs / MRs can't be opened.`);
  }
  if (isObject(raw.branch) && 'base' in raw.branch && !text(raw.branch.base)) {
    add('error', 'branch.base is empty: nova-spec does not know where work starts from.');
  }

  // The tracker has what it needs
  if (cfg.ticket_system === 'jira') {
    const jira = cfg.agents['nova-jira'];
    const unset = [];
    if (!jira.site || jira.site === 'your-workspace.atlassian.net') unset.push('site');
    if (!jira.project || jira.project === 'PROJ') unset.push('project');
    if (unset.length) add('warning', `Jira is the work tracker but agents.nova-jira.${unset.join(' and ')} ${unset.length > 1 ? 'are' : 'is'} not set.`);
  } else if (isGenericTracker(cfg.ticket_system)) {
    const tracker = TRACKERS[cfg.ticket_system];
    if (tracker.needs && !cfg.agents['nova-tracker'].host) {
      add('error', `${tracker.label} is the work tracker but agents.nova-tracker.host is empty (it takes the ${tracker.needs}). Without it there is no MCP server to read tickets from.`);
    }
  }

  // factory: keys nobody reads, and values that fall back to the default
  if ('factory' in raw && raw.factory !== null) {
    if (!isObject(raw.factory)) {
      add('warning', 'factory: should hold keys (max_parallel, max_tasks, …). It is ignored as written.');
    } else {
      for (const key of Object.keys(raw.factory)) {
        if (!FACTORY_KEYS.includes(key)) {
          const hint = closest(key, FACTORY_KEYS);
          add('warning', `factory.${key} is not a key nova-spec reads${hint ? ` (did you mean "${hint}"?)` : ''}. It has no effect.`);
        }
      }
      const factory = cfg.factory || {};
      for (const key of ['max_parallel', 'fix_rounds', 'max_tasks']) {
        const written = key === 'max_parallel' ? raw.factory.max_parallel ?? raw.factory.max_threads : raw.factory[key];
        if (written !== undefined && written !== null && text(written) !== '' && text(written) !== String(factory[key])) {
          add('warning', `factory.${key}: "${text(written)}" is not a valid value, so the default ${factory[key]} is used.`);
        }
      }
      const autoMerge = raw.factory.auto_merge;
      if (autoMerge !== undefined && autoMerge !== null && !['true', 'false'].includes(text(autoMerge).toLowerCase())) {
        add('warning', `factory.auto_merge: "${text(autoMerge)}" is neither true nor false, so it is off.`);
      }
      if (factory.auto_merge && !resolveForge(cfg, cwd)) {
        add('warning', 'factory.auto_merge is on but no forge is configured or detected, so nothing can be merged.');
      }
    }
  }
  if ('models' in raw && raw.models !== null) {
    if (!isObject(raw.models)) {
      add('warning', 'models: should hold one key per step (default, nova-plan, …). It is ignored as written.');
    } else {
      for (const [key, value] of Object.entries(raw.models)) {
        if (value !== null && typeof value !== 'string') {
          add('warning', `models.${key} should be a model name in quotes. It is ignored as written.`);
        }
      }
    }
  }

  // The MCP servers the config needs are declared (project installs of Claude Code)
  const mcpFile = path.join(cwd, '.mcp.json');
  if (fs.existsSync(path.join(cwd, '.claude')) && !problems.some((p) => p.level === 'error')) {
    const { buildMcpServers } = require('./mcp.js');
    const needed = Object.keys(buildMcpServers(cfg, resolveForge(cfg, cwd)));
    let declared = null;
    try {
      declared = fs.existsSync(mcpFile) ? Object.keys(JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers || {}) : [];
    } catch (_) {
      add('warning', '.mcp.json is not valid JSON, so no MCP server is loaded from it.', 'fix the JSON, then run: npx nova-spec mcp');
    }
    const missing = declared ? needed.filter((name) => !declared.includes(name)) : [];
    if (missing.length) {
      add('warning', `.mcp.json has no "${missing.join('", "')}" server, which the configuration needs.`, 'npx nova-spec mcp, then /mcp in Claude Code');
    }
  }

  return { installed: true, problems };
}

// The list as lines for a terminal
function formatProblems(problems) {
  const lines = [];
  for (const { level, message, fix } of problems) {
    lines.push(`  ${level === 'error' ? '✗' : '⚠'} ${message}`);
    lines.push(`     → ${fix}`);
  }
  return lines;
}

// What the session-start hook hands to Claude Code: a one-line notice for the
// person and the full list for Claude. null when there is nothing to say.
function hookOutput(problems) {
  if (!problems.length) return null;
  const errors = problems.filter((p) => p.level === 'error').length;
  const first = problems[0];
  const more = problems.length > 1 ? ` (+${problems.length - 1} more)` : '';
  const list = problems.map((p) => `- [${p.level}] ${p.message} Fix: ${p.fix}`).join('\n');
  return {
    systemMessage: `nova-spec: novaspec/config.yml needs attention — ${first.message}${more} Run: npx nova-spec config --check`,
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        `nova-spec checked novaspec/config.yml at session start and found ${problems.length} problem${problems.length > 1 ? 's' : ''}` +
        `${errors ? ` (${errors} of them ${errors > 1 ? 'stop' : 'stops'} a command from working)` : ''}:\n${list}\n\n` +
        'Mention this to the user at the start of your first reply, in two or three lines: what is wrong and the command that fixes it. ' +
        '`npx nova-spec config` corrects the file by asking questions; `npx nova-spec config --check` prints this list. ' +
        'Do not edit novaspec/config.yml yourself unless the user asks you to.',
    },
  };
}

module.exports = { checkConfig, formatProblems, hookOutput };
