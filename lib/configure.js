'use strict';

// `nova-spec config`: change novaspec/config.yml without editing YAML by hand.
//
// Two ways in, one way out:
//   - interactive: pick the sections to change, answer with the current values
//     as defaults;
//   - `--set key=value` (repeatable): for scripts.
// Either way the result goes through normalizeConfig + renderConfig, the change
// is shown as a diff, the previous file is backed up, and .mcp.json is brought
// in line with the new config.

const fs = require('fs');
const path = require('path');

const { loadConfig, normalizeConfig, renderConfig, resolveForge, FACTORY_DEFAULTS, MODEL_KEYS } = require('./config.js');
const { TRACKERS, TRACKER_KEYS, isGenericTracker } = require('./trackers.js');
const { writeAtomic } = require('./sync.js');

const SECTIONS = [
  { value: 'tracker', name: 'Work tracker  (where tickets come from)' },
  { value: 'branch', name: 'Base branch  (where work starts and PRs / MRs go)' },
  { value: 'forge', name: 'Forge  (GitHub / GitLab)' },
  { value: 'factory', name: '/nova-factory  (threads, fix rounds, plan size, auto-merge)' },
  { value: 'models', name: 'Models  (one per factory step)' },
];

const MODEL_STEPS = {
  default: 'every step without its own model',
  'nova-plan': 'planner — writes the spec and the plan',
  'nova-build': 'coder — implements and fixes',
  'nova-review': 'reviewer',
  'nova-wrap': 'merge request and merge gate',
};
const MODEL_CHOICES = ['opus', 'sonnet', 'haiku'];

const clone = (value) => JSON.parse(JSON.stringify(value));

function getPath(object, dotted) {
  return dotted.split('.').reduce((node, key) => (node === undefined || node === null ? undefined : node[key]), object);
}

function setPath(object, dotted, value) {
  const keys = dotted.split('.');
  let node = object;
  for (const key of keys.slice(0, -1)) {
    if (typeof node[key] !== 'object' || node[key] === null) node[key] = {};
    node = node[key];
  }
  node[keys[keys.length - 1]] = value;
}

// What `--set` may touch. Anything else is edited in the file.
const SETTABLE = [
  /^ticket_system$/,
  /^branch\.base$/,
  /^forge\.type$/,
  /^factory\.(max_parallel|max_threads|setup|fix_rounds|max_tasks|auto_merge)$/,
  /^models\.[a-z][a-z-]*$/,
  /^agents\.nova-jira\.(site|project|mcp_server)$/,
  /^agents\.nova-jira\.transitions\.(in_progress|on_pr)$/,
  /^agents\.nova-tracker\.(host|project|mcp_server)$/,
  /^agents\.nova-tracker\.states\.(in_progress|on_pr)$/,
  /^agents\.nova-gitlab\.(host|mcp_server)$/,
  /^agents\.nova-github\.mcp_server$/,
];

// ['factory.auto_merge=true', …] → [{ key, value }], or throws with a message for the user
function parseSets(pairs) {
  return pairs.map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) throw new Error(`--set needs key=value, got "${pair}"`);
    const key = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    if (!SETTABLE.some((pattern) => pattern.test(key))) {
      throw new Error(`"${key}" can't be set from the command line. Edit novaspec/config.yml for that key.`);
    }
    return { key: key === 'factory.max_threads' ? 'factory.max_parallel' : key, value };
  });
}

// Keys whose value is one of a list: normalizeConfig doesn't check all of them.
const ONE_OF = {
  ticket_system: () => [...TRACKER_KEYS, 'none'],
  'forge.type': () => ['auto', 'github', 'gitlab', 'none'],
  'factory.auto_merge': () => ['true', 'false'],
};

// Current config + changes → the new normalized config. Pure.
// A value normalizeConfig would silently replace by a default is an error here:
// somebody asked for it explicitly.
function applyChanges(current, changes) {
  for (const { key, value } of changes) {
    const allowed = ONE_OF[key] && ONE_OF[key]();
    if (allowed && !allowed.includes(String(value).trim())) {
      throw new Error(`"${value}" is not a valid value for ${key}. Use one of: ${allowed.join(', ')}.`);
    }
    if (key === 'branch.base' && !String(value).trim()) throw new Error('branch.base needs a branch name.');
  }
  const raw = clone(current);
  const trackerChange = changes.find((change) => change.key === 'ticket_system');
  if (trackerChange && trackerChange.value !== current.ticket_system) {
    // Another tracker: its server name and state names start from that tracker's defaults
    if (raw.agents) delete raw.agents['nova-tracker'];
  }
  for (const { key, value } of changes) {
    if (key.startsWith('factory.') && !raw.factory) raw.factory = { ...FACTORY_DEFAULTS };
    setPath(raw, key, value);
  }
  const next = normalizeConfig(raw);
  for (const { key, value } of changes) {
    const got = getPath(next, key);
    if (String(got) !== String(value).trim()) {
      throw new Error(`"${value}" is not a valid value for ${key}${got === undefined ? '' : ` (it would become "${got}")`}.`);
    }
  }
  return next;
}

// ------------------------------------------------------------ the questions

async function askTracker(current, ask) {
  const changes = [];
  const ticketSystem = await ask.select({
    message: 'Work tracker:',
    choices: [
      ...TRACKER_KEYS.map((key) => ({ name: TRACKERS[key].label, value: key })),
      { name: 'None  (paste the ticket, or describe the task)', value: 'none' },
    ],
    default: current.ticket_system,
  });
  changes.push({ key: 'ticket_system', value: ticketSystem });
  const same = ticketSystem === current.ticket_system;

  if (ticketSystem === 'jira') {
    const jira = current.agents['nova-jira'] || {};
    changes.push({ key: 'agents.nova-jira.site', value: await ask.input({ message: 'Jira site:', default: jira.site || 'your-workspace.atlassian.net' }) });
    changes.push({ key: 'agents.nova-jira.project', value: await ask.input({ message: 'Jira project key:', default: jira.project || 'PROJ' }) });
  } else if (isGenericTracker(ticketSystem)) {
    const tracker = TRACKERS[ticketSystem];
    const before = (same && current.agents['nova-tracker']) || {};
    if (tracker.needs) {
      changes.push({ key: 'agents.nova-tracker.host', value: await ask.input({ message: `${tracker.label} ${tracker.needs}:`, default: before.host || '' }) });
    }
    changes.push({
      key: 'agents.nova-tracker.project',
      value: await ask.input({ message: `${tracker.label} team, board or project (optional):`, default: before.project || '' }),
    });
  }
  return changes;
}

async function askBranch(current, ask) {
  const base = await ask.input({
    message: 'Base branch (work starts from it; PRs / MRs target it):',
    default: current.branch.base,
    validate: (value) => (value.trim() ? true : 'A branch name is needed'),
  });
  return [{ key: 'branch.base', value: base.trim() }];
}

async function askForge(current, ask) {
  const changes = [];
  const type = await ask.select({
    message: 'Forge:',
    choices: [
      { name: 'Auto-detect from git remote', value: 'auto' },
      { name: 'GitHub  (nova-github → GitHub MCP)', value: 'github' },
      { name: 'GitLab  (nova-gitlab → GitLab MCP)', value: 'gitlab' },
      { name: 'None / manual', value: 'none' },
    ],
    default: current.forge.type,
  });
  changes.push({ key: 'forge.type', value: type });
  if (type === 'gitlab') {
    changes.push({ key: 'agents.nova-gitlab.host', value: await ask.input({ message: 'GitLab URL:', default: current.agents['nova-gitlab'].host }) });
  }
  return changes;
}

async function askFactory(current, ask) {
  const factory = { ...FACTORY_DEFAULTS, ...(current.factory || {}) };
  const whole = (min) => (value) => (/^\d+$/.test(String(value).trim()) && Number(value) >= min ? true : `A whole number, ${min} or more`);
  const changes = [];
  changes.push({ key: 'factory.max_parallel', value: await ask.input({ message: 'Threads at once (tickets in flight):', default: String(factory.max_parallel), validate: whole(1) }) });
  changes.push({ key: 'factory.max_tasks', value: await ask.input({ message: 'Largest plan the factory takes (tasks):', default: String(factory.max_tasks), validate: whole(1) }) });
  changes.push({ key: 'factory.fix_rounds', value: await ask.input({ message: 'Fix rounds after a rejected review (0 = none):', default: String(factory.fix_rounds), validate: whole(0) }) });
  changes.push({ key: 'factory.setup', value: await ask.input({ message: 'Command to run in each new worktree (e.g. npm ci; empty = none):', default: factory.setup }) });
  const autoMerge = await ask.confirm({
    message: `Merge each PR / MR into "${current.branch.base}" automatically when review and checks pass? (No = a person merges)`,
    default: factory.auto_merge,
  });
  changes.push({ key: 'factory.auto_merge', value: String(autoMerge) });
  return changes.map(({ key, value }) => ({ key, value: String(value).trim() }));
}

async function askModels(current, ask) {
  const models = current.models || {};
  const changes = [];
  for (const key of MODEL_KEYS) {
    const now = models[key] || '';
    const choices = [
      { name: key === 'default' ? "The session's model" : 'Same as default', value: '' },
      ...MODEL_CHOICES.map((model) => ({ name: model, value: model })),
      ...(now && !MODEL_CHOICES.includes(now) ? [{ name: now, value: now }] : []),
      { name: 'Another…', value: '__other__' },
    ];
    let value = await ask.select({ message: `Model for ${key} (${MODEL_STEPS[key]}):`, choices, default: now });
    if (value === '__other__') value = (await ask.input({ message: `Model name for ${key}:`, default: now })).trim();
    changes.push({ key: `models.${key}`, value });
  }
  return changes;
}

const ASKERS = { tracker: askTracker, branch: askBranch, forge: askForge, factory: askFactory, models: askModels };

// Ask the chosen sections in order. Each one sees the answers of the previous
// ones (the auto-merge question names the base branch just chosen).
async function askSections(current, sections, ask) {
  let working = current;
  const all = [];
  for (const section of SECTIONS.map((s) => s.value).filter((value) => sections.includes(value))) {
    const changes = await ASKERS[section](working, ask);
    all.push(...changes);
    working = applyChanges(working, changes);
  }
  return all;
}

// ------------------------------------------------------------------ the command

async function runConfigure(args, cwd = process.cwd()) {
  const yes = args.includes('--yes') || args.includes('-y');
  const sets = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--set') sets.push(args[++i] || '');
    else if (args[i].startsWith('--set=')) sets.push(args[i].slice('--set='.length));
  }

  const novaspecDir = path.join(cwd, 'novaspec');
  const file = path.join(novaspecDir, 'config.yml');
  if (!fs.existsSync(novaspecDir)) {
    console.error('  ✗ nova-spec is not installed here. Run: npx nova-spec init');
    process.exit(1);
  }
  const loaded = loadConfig(cwd);
  if (loaded && loaded.__parseError) {
    console.error('  ✗ novaspec/config.yml has invalid YAML. Fix it and run this again; nothing was changed.');
    process.exit(1);
  }
  const original = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const current = normalizeConfig(loaded || {});

  let changes;
  try {
    if (sets.length) {
      changes = parseSets(sets);
    } else {
      if (!process.stdin.isTTY) {
        console.error('  ✗ `nova-spec config` asks questions, so it needs a terminal. In a script use --set key=value --yes.');
        process.exit(1);
      }
      const prompts = require('@inquirer/prompts');
      console.log('\n  nova-spec config — the current values are the defaults; Enter keeps them.\n');
      const sections = await prompts.checkbox({
        message: 'What do you want to change?',
        choices: SECTIONS.map((section) => ({ ...section, checked: section.value === 'factory' || section.value === 'models' })),
      });
      if (!sections.length) {
        console.log('  Nothing selected. Nothing was changed.\n');
        return;
      }
      changes = await askSections(current, sections, prompts);
    }
  } catch (err) {
    console.error(`  ✗ ${err.message}`);
    process.exit(1);
  }

  let next;
  try {
    next = applyChanges(current, changes);
  } catch (err) {
    console.error(`  ✗ ${err.message}`);
    process.exit(1);
  }
  const rendered = renderConfig(next);
  if (rendered === original) {
    console.log('\n  ✓ novaspec/config.yml already says that. Nothing to change.\n');
    return;
  }

  const { diffLines, backupConfig } = require('./migrate-config.js');
  const { maskSecretLine } = require('./share-config.js');
  console.log(original ? '\n  Changes to novaspec/config.yml:\n' : '\n  novaspec/config.yml will be created:\n');
  for (const { sign, line } of diffLines(original, rendered)) {
    if (line.trim()) console.log(`    ${sign} ${sign === '-' ? maskSecretLine(line) : line}`);
  }
  if (next.factory && next.factory.auto_merge && !(current.factory && current.factory.auto_merge)) {
    console.log(`\n  ⚠ auto_merge: /nova-factory will merge into "${next.branch.base}" without a person reading the code first.`);
  }

  if (!yes) {
    if (!process.stdin.isTTY) {
      console.log('\n  Not applied: run it in a terminal, or add --yes.\n');
      return;
    }
    const { confirm } = require('@inquirer/prompts');
    const ok = await confirm({ message: 'Write these changes?', default: true });
    if (!ok) {
      console.log('  Nothing was changed.\n');
      return;
    }
  }

  let backup = null;
  if (original) {
    try {
      backup = backupConfig(file, original);
    } catch (err) {
      console.error(`  ✗ Not written: the backup of the current file failed (${err.message}). Nothing was changed.`);
      process.exit(1);
    }
  }
  writeAtomic(file, rendered);
  console.log(`\n  ✓ novaspec/config.yml written.${backup ? ` Previous file saved to ${backup}` : ''}`);

  // The servers the new config needs
  const { buildMcpServers } = require('./mcp.js');
  const { configureMcp } = require('./installer.js');
  const home = process.env.HOME || process.env.USERPROFILE;
  const isGlobal = Boolean(home) && path.resolve(cwd) === path.resolve(home, '.claude');
  configureMcp(cwd, isGlobal ? 'global' : 'project', buildMcpServers(next, resolveForge(next, cwd)));
  console.log('');
}

module.exports = { runConfigure, applyChanges, parseSets, askSections, askFactory, askModels, SECTIONS };
