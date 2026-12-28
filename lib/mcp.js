'use strict';

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./sync.js');

const MCP_FILE = '.mcp.json';

// Official remote MCP servers. All are HTTP; none stores a secret on disk.
//  - Atlassian: OAuth via `/mcp` in Claude Code.
//  - GitLab:    built-in server of GitLab ≥ 18.x, OAuth via `/mcp`.
//  - GitHub:    Claude Code has no OAuth for it yet, so it reads a PAT from the
//               environment at runtime (`${VAR}` is expanded by Claude Code).
function serverDefinition(agent, settings = {}) {
  if (agent === 'nova-jira') {
    return { type: 'http', url: 'https://mcp.atlassian.com/v2/mcp' };
  }
  if (agent === 'nova-gitlab') {
    const host = String(settings.host || 'https://gitlab.com').replace(/\/+$/, '');
    return { type: 'http', url: `${host}/api/v4/mcp` };
  }
  if (agent === 'nova-github') {
    return {
      type: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}' },
    };
  }
  throw new Error(`Unknown agent: ${agent}`);
}

// Which agents are active for a normalized config + resolved forge.
function activeAgents(cfg, forge) {
  const out = [];
  if (cfg.ticket_system === 'jira') out.push('nova-jira');
  if (forge === 'github') out.push('nova-github');
  if (forge === 'gitlab') out.push('nova-gitlab');
  return out;
}

// { serverName: definition } for every active agent.
function buildMcpServers(cfg, forge) {
  const servers = {};
  for (const agent of activeAgents(cfg, forge)) {
    const settings = cfg.agents[agent] || {};
    servers[settings.mcp_server] = serverDefinition(agent, settings);
  }
  return servers;
}

// Merge servers into <destDir>/.mcp.json. Servers that already exist are left
// untouched (the team may have customized them). Returns { added, kept }.
function writeMcpJson(destDir, servers) {
  const file = path.join(destDir, MCP_FILE);
  let current = { mcpServers: {} };
  if (fs.existsSync(file)) {
    try {
      current = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`${MCP_FILE} is not valid JSON (${err.message}). Fix it and retry.`);
    }
    current.mcpServers = current.mcpServers || {};
  }

  const added = [];
  const kept = [];
  for (const [name, def] of Object.entries(servers)) {
    if (current.mcpServers[name]) {
      kept.push(name);
    } else {
      current.mcpServers[name] = def;
      added.push(name);
    }
  }
  if (added.length) writeAtomic(file, JSON.stringify(current, null, 2) + '\n');
  return { added, kept };
}

// For global installs (~/.claude) .mcp.json doesn't apply: print the
// equivalent `claude mcp add` commands for user scope.
function claudeMcpAddCommands(servers) {
  return Object.entries(servers).map(([name, def]) => {
    const headers = Object.entries(def.headers || {})
      .map(([k, v]) => ` --header "${k}: ${v.replace(/\$\{(\w+)\}/g, '$$$1')}"`)
      .join('');
    return `claude mcp add --scope user --transport ${def.type} ${name} ${def.url}${headers}`;
  });
}

module.exports = {
  MCP_FILE,
  serverDefinition,
  activeAgents,
  buildMcpServers,
  writeMcpJson,
  claudeMcpAddCommands,
};
