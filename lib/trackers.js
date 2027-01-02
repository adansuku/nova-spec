'use strict';

// Where the team organises its work. nova-spec reads tickets from any of these,
// always through the tool's own MCP server: no REST, no CLI, no API token.
//
//  agent   skill that talks to the server: Jira has its own (nova-jira, it knows
//          transitions and JQL); every other tracker shares nova-tracker.
//  server  default name of the server in .mcp.json.
//  url     remote MCP endpoint. A function when it depends on the team's site.
//  needs   what `agents.nova-tracker.host` must hold for that function.
//  forge   the tracker lives in the forge: it reuses that agent's server.
//  item / status   what a ticket and its state are called there.
const TRACKERS = {
  jira: {
    label: 'Jira',
    agent: 'nova-jira',
    server: 'atlassian',
    url: 'https://mcp.atlassian.com/v2/mcp',
    item: 'issue',
    status: 'workflow transition',
  },
  linear: {
    label: 'Linear',
    agent: 'nova-tracker',
    server: 'linear',
    url: 'https://mcp.linear.app/mcp',
    item: 'issue',
    status: 'workflow state',
  },
  trello: {
    label: 'Trello',
    agent: 'nova-tracker',
    server: 'trello',
    url: 'https://mcp.trello.com/v1',
    item: 'card',
    status: 'list',
  },
  github: {
    label: 'GitHub Issues',
    agent: 'nova-tracker',
    forge: 'nova-github',
    item: 'issue',
    status: 'label',
  },
  gitlab: {
    label: 'GitLab issues',
    agent: 'nova-tracker',
    forge: 'nova-gitlab',
    item: 'issue',
    status: 'label',
  },
  asana: {
    label: 'Asana',
    agent: 'nova-tracker',
    server: 'asana',
    url: 'https://mcp.asana.com/v2/mcp',
    item: 'task',
    status: 'section',
  },
  clickup: {
    label: 'ClickUp',
    agent: 'nova-tracker',
    server: 'clickup',
    url: 'https://mcp.clickup.com/mcp',
    item: 'task',
    status: 'status',
  },
  monday: {
    label: 'monday.com',
    agent: 'nova-tracker',
    server: 'monday',
    url: 'https://mcp.monday.com/mcp',
    item: 'item',
    status: 'status column',
  },
  'azure-devops': {
    label: 'Azure DevOps Boards',
    agent: 'nova-tracker',
    server: 'azure-devops',
    needs: 'organization name',
    urlHint: 'https://mcp.dev.azure.com/<organization>',
    url: (host) => `https://mcp.dev.azure.com/${encodeURIComponent(host)}`,
    item: 'work item',
    status: 'state',
  },
  youtrack: {
    label: 'YouTrack',
    agent: 'nova-tracker',
    server: 'youtrack',
    needs: 'site URL, e.g. https://acme.youtrack.cloud',
    urlHint: '<your YouTrack site>/mcp',
    url: (host) => `${String(host).replace(/\/+$/, '')}/mcp`,
    item: 'issue',
    status: 'State field',
  },
};

const TRACKER_KEYS = Object.keys(TRACKERS);

// The trackers that go through the shared nova-tracker agent.
function isGenericTracker(ticketSystem) {
  const tracker = TRACKERS[ticketSystem];
  return Boolean(tracker && tracker.agent === 'nova-tracker');
}

// Endpoint shown to people: the literal URL, or its shape when it needs the site.
function trackerUrlHint(key) {
  const tracker = TRACKERS[key];
  if (tracker.forge) return `same server as ${tracker.forge}`;
  return tracker.urlHint || tracker.url;
}

module.exports = { TRACKERS, TRACKER_KEYS, isGenericTracker, trackerUrlHint };
