'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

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

  return {
    branch,
    forge: { type: forgeType },
    ticket_system: ticketSystem,
    agents: { 'nova-jira': jira, 'nova-github': github, 'nova-gitlab': gitlab },
  };
}

// Render the canonical, commented config.yml. Input must be normalized.
function renderConfig(cfg) {
  const q = (s) => JSON.stringify(str(s));
  const { branch, forge, ticket_system: ticketSystem, agents } = cfg;
  const jira = agents['nova-jira'];
  const github = agents['nova-github'];
  const gitlab = agents['nova-gitlab'];

  const lines = [
    '# nova-spec — project configuration',
    '# This file is gitignored — do not push it to the repo.',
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
    `ticket_system: ${ticketSystem}    # jira | none  → jira uses nova-jira`,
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
  ];
  return lines.join('\n') + '\n';
}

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
  configPath,
  loadConfig,
  normalizeConfig,
  renderConfig,
  resolveForge,
};
