'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { TRACKERS, TRACKER_KEYS, isGenericTracker } = require('./trackers.js');

// Agents are thin skills (novaspec/skills/<name>/SKILL.md) whose only job is
// to call the tools of one MCP server. No API tokens live in config.yml:
// authentication belongs to the MCP server (OAuth or the client's env).
const AGENT_DEFAULTS = {
  'nova-jira': {
    mcp_server: 'atlassian',
    site: '',
    project: '',
    transitions: { in_progress: 'In Progress', on_pr: 'Code Review' },
  },
  'nova-github': { mcp_server: 'github' },
  'nova-gitlab': { mcp_server: 'gitlab', host: 'https://gitlab.com' },
  // Every work tracker except Jira (lib/trackers.js). Only present in a config
  // whose ticket_system is one of them; mcp_server defaults to the tracker's.
  'nova-tracker': {
    mcp_server: '',
    host: '',
    project: '',
    states: { in_progress: 'In Progress', on_pr: 'In Review' },
  },
};

const BRANCH_DEFAULTS = {
  pattern: '{type}/{ticket}-{slug}',
  types: {
    bugfix: 'bugfix',
    hotfix: 'hotfix',
    feature: 'feature',
    documentation: 'docs',
    refactor: 'refactor',
    chore: 'chore',
    architecture: 'arch',
  },
  ticket_case: 'upper',
  base: 'main',
};

// /nova-factory is optional: both sections may be absent from config.yml, and
// the command then runs on these defaults. They are only carried through
// normalize/render when the team actually wrote them.
const FACTORY_DEFAULTS = { max_parallel: 3, setup: '', fix_rounds: 1, max_tasks: 8, auto_merge: false };
// models: key read by each /nova-factory step (planner, coder, reviewer, merger).
const MODEL_KEYS = ['default', 'nova-plan', 'nova-build', 'nova-review', 'nova-wrap'];

function configPath(cwd = process.cwd()) {
  return path.join(cwd, 'novaspec', 'config.yml');
}

// Parse novaspec/config.yml into a plain JS object. Returns null if missing,
// { __parseError } if the YAML is malformed (callers must not crash).
function loadConfig(cwd = process.cwd()) {
  const p = configPath(cwd);
  if (!fs.existsSync(p)) return null;
  try {
    return yaml.load(fs.readFileSync(p, 'utf8')) || {};
  } catch (err) {
    return { __parseError: err.message };
  }
}

const stripScheme = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const str = (v) => (v === undefined || v === null ? '' : String(v));

// Accepts either the current schema or any legacy one (jira: url/email/token,
// forge.cli, gitlab/github token blocks) and returns the current schema.
// Secrets from legacy configs are dropped on purpose.
function normalizeConfig(raw = {}) {
  const branch = { ...BRANCH_DEFAULTS, ...(raw.branch || {}) };
  branch.types = { ...BRANCH_DEFAULTS.types, ...((raw.branch || {}).types || {}) };

  const forgeType = (raw.forge && raw.forge.type) || 'auto';
  const legacyJira = raw.jira || {};
  const ticketSystem =
    raw.ticket_system || (legacyJira.url || legacyJira.skill ? 'jira' : 'none');

  const agentsIn = raw.agents || {};
  const jiraIn = agentsIn['nova-jira'] || {};
  const legacyTransitions = legacyJira.transitions || {};
  const transitionsIn = jiraIn.transitions || {};

  const jira = {
    mcp_server: jiraIn.mcp_server || AGENT_DEFAULTS['nova-jira'].mcp_server,
    site: stripScheme(jiraIn.site || legacyJira.url),
    project: str(jiraIn.project || legacyJira.project),
    transitions: {
      in_progress: str(
        transitionsIn.in_progress ||
          legacyTransitions.in_progress ||
          AGENT_DEFAULTS['nova-jira'].transitions.in_progress,
      ),
      on_pr: str(
        transitionsIn.on_pr ||
          legacyTransitions.on_pr ||
          legacyTransitions.done ||
          legacyJira.done_transition_id ||
          AGENT_DEFAULTS['nova-jira'].transitions.on_pr,
      ),
    },
  };

  const githubIn = agentsIn['nova-github'] || {};
  const gitlabIn = agentsIn['nova-gitlab'] || {};
  const github = { mcp_server: githubIn.mcp_server || AGENT_DEFAULTS['nova-github'].mcp_server };
  const gitlab = {
    mcp_server: gitlabIn.mcp_server || AGENT_DEFAULTS['nova-gitlab'].mcp_server,
    host: (gitlabIn.host || (raw.gitlab && raw.gitlab.host) || AGENT_DEFAULTS['nova-gitlab'].host).replace(/\/+$/, ''),
  };

  const out = {
    branch,
    forge: { type: forgeType },
    ticket_system: ticketSystem,
    agents: { 'nova-jira': jira, 'nova-github': github, 'nova-gitlab': gitlab },
  };
  if (isGenericTracker(ticketSystem)) {
    out.agents['nova-tracker'] = normalizeTracker(ticketSystem, agentsIn['nova-tracker'], out.agents);
  }
  if (raw.factory) out.factory = normalizeFactory(raw.factory);
  if (raw.models) out.models = normalizeModels(raw.models);
  return out;
}

// A tracker that lives in the forge shares that agent's MCP server, so its name
// is not a separate setting.
function normalizeTracker(ticketSystem, trackerIn = {}, agents) {
  const tracker = TRACKERS[ticketSystem];
  const defaults = AGENT_DEFAULTS['nova-tracker'];
  const statesIn = (trackerIn && trackerIn.states) || {};
  const input = trackerIn || {};
  return {
    mcp_server: tracker.forge ? agents[tracker.forge].mcp_server : str(input.mcp_server).trim() || tracker.server,
    host: str(input.host).trim(),
    project: str(input.project).trim(),
    states: {
      in_progress: str(statesIn.in_progress || defaults.states.in_progress),
      on_pr: str(statesIn.on_pr || defaults.states.on_pr),
    },
  };
}

// Always returns usable values: anything missing or invalid falls back to the default.
function normalizeFactory(factoryIn = {}) {
  // An integer at or above `min`, else the default. A missing or empty key
  // is the default too: `Number(null)` and `Number('')` are 0, which would
  // otherwise read as "zero fix rounds".
  const int = (key, min, value = factoryIn[key]) => {
    const n = value === null || value === undefined || value === '' ? NaN : Number(value);
    return Number.isInteger(n) && n >= min ? n : FACTORY_DEFAULTS[key];
  };
  // Merging is only ever on when the file says so in so many words
  const autoMerge = factoryIn.auto_merge;
  return {
    // `max_threads` is read as another name for max_parallel
    max_parallel: int('max_parallel', 1, factoryIn.max_parallel ?? factoryIn.max_threads),
    setup: str(factoryIn.setup).trim(),
    fix_rounds: int('fix_rounds', 0),
    max_tasks: int('max_tasks', 1),
    auto_merge: autoMerge === true || str(autoMerge).trim().toLowerCase() === 'true',
  };
}

// "" means "the model of the session". Keys the factory doesn't read are kept
// as the team wrote them.
function normalizeModels(modelsIn = {}) {
  const models = {};
  for (const key of MODEL_KEYS) models[key] = '';
  for (const [key, value] of Object.entries(modelsIn || {})) {
    models[key] = typeof value === 'string' ? value.trim() : '';
  }
  return models;
}

// Render the canonical, commented config.yml. Input must be normalized.
function renderConfig(cfg) {
  const q = (s) => JSON.stringify(str(s));
  const { branch, forge, ticket_system: ticketSystem, agents } = cfg;
  const jira = agents['nova-jira'];
  const github = agents['nova-github'];
  const gitlab = agents['nova-gitlab'];
  const tracker = agents['nova-tracker'];
  const trackerInfo = TRACKERS[ticketSystem];

  const lines = [
    '# nova-spec — project configuration',
    '# Commit this file: the whole team shares it.',
    '# No API tokens here: every integration runs through an MCP server (see .mcp.json).',
    '',
    'branch:',
    `  pattern: ${q(branch.pattern)}`,
    '  types:',
    ...Object.entries(branch.types).map(([k, v]) => `    ${k}: ${v}`),
    `  ticket_case: ${branch.ticket_case}    # upper | lower`,
    `  base: ${q(branch.base)}`,
    '',
    'forge:',
    `  type: ${forge.type}    # auto | github | gitlab | none  → picks nova-github / nova-gitlab`,
    '',
    `ticket_system: ${ticketSystem}    # ${TRACKER_KEYS.join(' | ')} | none`,
    '# jira uses nova-jira; every other tracker uses nova-tracker. List them: npx nova-spec mcp list',
    '',
    '# Agents = skills in novaspec/skills/<name>/ that only call their MCP server.',
    '# mcp_server must match a server name in .mcp.json (regenerate it with: npx nova-spec mcp).',
    'agents:',
    '  nova-jira:',
    `    mcp_server: ${q(jira.mcp_server)}`,
    `    site: ${q(jira.site)}    # site host, used as cloudId by the Atlassian MCP tools`,
    `    project: ${q(jira.project)}`,
    '    transitions:              # transition name or id',
    `      in_progress: ${q(jira.transitions.in_progress)}    # /nova-start`,
    `      on_pr: ${q(jira.transitions.on_pr)}    # /nova-wrap, when the PR/MR is opened`,
    '  nova-github:',
    `    mcp_server: ${q(github.mcp_server)}`,
    '  nova-gitlab:',
    `    mcp_server: ${q(gitlab.mcp_server)}`,
    `    host: ${q(gitlab.host)}`,
    ...(tracker
      ? [
          `  nova-tracker:              # ${trackerInfo.label}`,
          `    mcp_server: ${q(tracker.mcp_server)}`,
          `    host: ${q(tracker.host)}    # ${trackerInfo.needs || 'not used by this tracker'}`,
          `    project: ${q(tracker.project)}    # team, board or project to look in (optional)`,
          `    states:                  # name of the ${trackerInfo.status}`,
          `      in_progress: ${q(tracker.states.in_progress)}    # /nova-start`,
          `      on_pr: ${q(tracker.states.on_pr)}    # /nova-wrap, when the PR/MR is opened`,
        ]
      : []),
    '',
    ...renderFactorySections(cfg),
  ];
  return lines.join('\n') + '\n';
}

// The factory is optional, so a config that doesn't use it gets the two
// sections as a commented block: nothing to maintain, easy to switch on.
function renderFactorySections(cfg) {
  const q = (s) => JSON.stringify(str(s));
  const active = Boolean(cfg.factory || cfg.models);
  const factory = normalizeFactory(cfg.factory);
  const models = normalizeModels(cfg.models);
  const body = [
    'factory:',
    `  max_parallel: ${factory.max_parallel}    # threads (tickets) in flight at once`,
    `  setup: ${q(factory.setup)}    # run once in each new worktree, e.g. "npm ci"`,
    `  fix_rounds: ${factory.fix_rounds}    # coder retries after a failed review; 0 = park at the first one`,
    `  max_tasks: ${factory.max_tasks}    # a plan with more tasks than this goes to a person`,
    `  auto_merge: ${factory.auto_merge}    # true = merge the PR / MR into branch.base once review and checks pass`,
    'models:    # model per factory step: opus | sonnet | haiku — "" = the session\'s model',
    ...Object.entries(models).map(([key, value]) => `  ${key}: ${q(value)}${MODEL_HINTS[key] || ''}`),
  ];
  return [
    '# /nova-factory (optional) — several tickets at once, one git worktree per ticket.',
    active
      ? '# The interactive flow (/nova-start …) does not read these sections.'
      : '# Works without this block; uncomment it to change the defaults.',
    ...(active ? body : body.map((line) => `# ${line}`)),
  ];
}

const MODEL_HINTS = {
  default: '    # steps without their own model',
  'nova-plan': '    # planner',
  'nova-build': '    # coder',
  'nova-review': '    # reviewer',
  'nova-wrap': '    # merge request',
};

// Resolve which forge agent applies: explicit forge.type, else the git remote.
function resolveForge(cfg, cwd = process.cwd()) {
  const type = cfg && cfg.forge && cfg.forge.type;
  if (type && type !== 'auto') return type === 'none' ? null : type;
  const { detectForge } = require('./forge.js');
  return detectForge(cwd);
}

module.exports = {
  AGENT_DEFAULTS,
  BRANCH_DEFAULTS,
  FACTORY_DEFAULTS,
  MODEL_KEYS,
  normalizeFactory,
  normalizeModels,
  configPath,
  loadConfig,
  normalizeConfig,
  renderConfig,
  resolveForge,
};
