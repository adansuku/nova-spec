'use strict';

const fs = require('fs');
const path = require('path');
const { select, input, confirm } = require('@inquirer/prompts');
const {
  generateManifest,
  buildHookCommand,
  HOOK_MARKER,
  MANIFEST_FILE,
  writeAtomic,
} = require('./sync.js');
const { detectForge } = require('./forge.js');
const { loadConfig, normalizeConfig, renderConfig, resolveForge, AGENT_DEFAULTS } = require('./config.js');
const { buildMcpServers, writeMcpJson, claudeMcpAddCommands, MCP_FILE } = require('./mcp.js');
const { TRACKERS, TRACKER_KEYS, isGenericTracker } = require('./trackers.js');
const {
  CONTEXT_README,
  DECISIONS_README,
  ARCHIVED_README,
  GOTCHAS_README,
  SERVICES_README,
} = require('./context-templates.js');

const PACKAGE_ROOT = path.join(__dirname, '..');
const NOVASPEC_SRC = path.join(PACKAGE_ROOT, 'novaspec');
const AGENTS_SRC = path.join(PACKAGE_ROOT, 'AGENTS.md');
const CLAUDE_MD_SRC = path.join(PACKAGE_ROOT, 'CLAUDE.md');

async function init() {
  console.log('\n  nova-spec installer\n  ───────────────────\n');

  // Detect an existing installation in the current directory or globally.
  // Re-running `init` from scratch would clobber the user's customizations,
  // because the wizard path uses copyTree which doesn't hash-compare like
  // sync does. So we refuse and route to sync instead.
  const home = process.env.HOME || process.env.USERPROFILE;
  const existingHere = fs.existsSync(path.join(process.cwd(), 'novaspec', MANIFEST_FILE));
  const existingGlobal =
    home && fs.existsSync(path.join(home, '.claude', 'novaspec', MANIFEST_FILE));

  if (existingHere || existingGlobal) {
    const where = existingHere ? `here (${process.cwd()})` : `globally (${home}/.claude)`;
    console.log(`  ⚠ nova-spec is already installed ${where}.`);
    console.log('     Running init again would overwrite local customizations.');
    console.log();
    const ok = await confirm({
      message: 'Run `sync` instead (preserves your edits via hash-compare)?',
      default: true,
    });
    if (!ok) {
      console.log('  Cancelled. To reinstall from scratch, remove `novaspec/` manually first.');
      return;
    }
    const { sync } = require('./sync.js');
    await sync(existingHere ? process.cwd() : path.join(home, '.claude'));
    return;
  }

  const scope = await select({
    message: 'Where do you want to install nova-spec?',
    choices: [
      { name: 'This project only  (installs in current directory)', value: 'project' },
      { name: 'Global  (works in all your projects via ~/.claude)', value: 'global' },
      { name: 'Update existing installation', value: 'update' },
    ],
  });

  if (scope === 'global' && !home) {
    console.error('  ✗ HOME / USERPROFILE not set; cannot resolve global install path.');
    process.exit(1);
  }

  const destDir = scope === 'global' ? path.join(home, '.claude') : process.cwd();

  if (scope === 'update') {
    const { sync } = require('./sync.js');
    await sync(destDir);
    return;
  }

  const runtime = await select({
    message: 'Which AI runtime do you use?',
    choices: [
      { name: 'Claude Code', value: 'claude' },
      { name: 'OpenCode', value: 'opencode' },
      { name: 'Both', value: 'both' },
    ],
  });

  if (scope === 'global' && runtime !== 'claude') {
    console.warn('\n  ⚠ Global install currently only supports Claude Code.');
    console.warn('     For OpenCode, use a project install.\n');
  }

  // A clone of a repo that already shares its config.yml: nothing to ask.
  const teamConfig = scope === 'project' ? loadTeamConfig(destDir) : null;
  if (teamConfig) {
    console.log("\n  ✓ novaspec/config.yml is already in this repo — using the team's configuration.");
  }
  const { config, forge } = teamConfig
    ? { config: teamConfig, forge: resolveForge(teamConfig, destDir) }
    : await askConfig(scope, destDir);
  const servers = buildMcpServers(config, forge);
  const writeMcp = runtime !== 'opencode';

  console.log('\n  Summary:');
  console.log(`  → Scope:    ${scope === 'global' ? 'Global (' + destDir + ')' : 'Project (' + destDir + ')'}`);
  console.log(`  → Runtime:  ${runtime}`);
  const jira = config.agents['nova-jira'];
  const tracker = config.agents['nova-tracker'];
  const tickets =
    config.ticket_system === 'jira'
      ? `nova-jira → ${jira.site || '?'} / ${jira.project || '?'}`
      : tracker
        ? `nova-tracker → ${TRACKERS[config.ticket_system].label}${tracker.project ? ' / ' + tracker.project : ''}`
        : 'manual';
  console.log(`  → Tickets:  ${tickets}`);
  console.log(`  → Forge:    ${config.forge.type}${forge ? ' → nova-' + forge : ''}`);
  console.log(`  → MCP:      ${Object.keys(servers).join(', ') || 'none'}`);
  console.log(`  → Branch:   ${config.branch.base}`);
  console.log(`  → Config:   ${teamConfig ? 'novaspec/config.yml from the repo (left as is)' : 'new novaspec/config.yml'}\n`);

  const ok = await confirm({ message: 'Install with these settings?', default: true });
  if (!ok) {
    console.log('  Cancelled.');
    return;
  }

  installFiles(destDir, runtime, scope);
  writeConfig(destDir, config);
  if (writeMcp) configureMcp(destDir, scope, servers);

  // Manifest reflects what we just shipped from the package.
  const manifest = generateManifest(PACKAGE_ROOT);
  writeAtomic(
    path.join(destDir, 'novaspec', MANIFEST_FILE),
    JSON.stringify(manifest, null, 2) + '\n',
  );

  console.log('\n  ✓ nova-spec installed!');
  console.log('  Change the configuration any time (tracker, base branch, factory, models): npx nova-spec config\n');
  if (scope === 'project' && !teamConfig) {
    console.log('  Commit novaspec/config.yml (and .mcp.json): they hold no secrets and the team shares them.\n');
  }
  console.log('  Next step: open Claude Code or OpenCode in this directory and run:');
  console.log('    /nova-start TICKET-123\n');
}

// The team's committed config, normalized — or null when there is none to reuse.
function loadTeamConfig(destDir) {
  const raw = loadConfig(destDir);
  if (!raw) return null;
  if (raw.__parseError) {
    console.warn(`  ⚠ novaspec/config.yml has invalid YAML (${raw.__parseError}). Fix it and run init again.`);
    return null;
  }
  return normalizeConfig(raw);
}

async function askConfig(scope, destDir) {
  const ticketSystem = await select({
    message: 'Ticket system:',
    choices: [
      ...TRACKER_KEYS.map((key) => ({ name: TRACKERS[key].label, value: key })),
      { name: 'None  (paste tickets manually)', value: 'none' },
    ],
  });

  const jiraAgent = await collectJiraAgent(ticketSystem === 'jira');
  const trackerAgent = await collectTrackerAgent(ticketSystem);

  const baseBranch = await input({ message: 'Base branch:', default: 'main' });

  const detectedForge = scope === 'project' ? detectForge(destDir) : null;
  const forgeType = await select({
    message: detectedForge ? `Forge (detected: ${detectedForge}):` : 'Forge:',
    choices: [
      { name: 'Auto-detect from git remote', value: 'auto' },
      { name: 'GitHub  (nova-github → GitHub MCP)', value: 'github' },
      { name: 'GitLab  (nova-gitlab → GitLab MCP)', value: 'gitlab' },
      { name: 'None / manual', value: 'none' },
    ],
    default: detectedForge || 'auto',
  });
  const forge = forgeType === 'auto' ? detectedForge : forgeType === 'none' ? null : forgeType;

  const gitlabHost =
    forge === 'gitlab'
      ? await input({ message: 'GitLab URL:', default: AGENT_DEFAULTS['nova-gitlab'].host })
      : AGENT_DEFAULTS['nova-gitlab'].host;

  const config = normalizeConfig({
    branch: { base: baseBranch },
    forge: { type: forgeType },
    ticket_system: ticketSystem,
    agents: { 'nova-jira': jiraAgent, 'nova-gitlab': { host: gitlabHost }, 'nova-tracker': trackerAgent },
  });
  return { config, forge };
}

async function collectJiraAgent(useJira) {
  if (!useJira) return {};
  const site = await input({
    message: 'Jira site:',
    default: 'your-workspace.atlassian.net',
  });
  const project = await input({ message: 'Jira project key:', default: 'PROJ' });
  // Transitions keep their defaults ("In Progress" / "Code Review"). nova-jira
  // matches by name or id, and asks + persists the right one on first use.
  return { site, project };
}

// Trackers other than Jira share one agent. Most need nothing; two need the
// team's site to build the server URL. States keep their defaults: nova-tracker
// asks and persists the right one on first use.
async function collectTrackerAgent(ticketSystem) {
  if (!isGenericTracker(ticketSystem)) return {};
  const tracker = TRACKERS[ticketSystem];
  const host = tracker.needs ? await input({ message: `${tracker.label} ${tracker.needs}:` }) : '';
  const project = await input({ message: `${tracker.label} team, board or project (optional):`, default: '' });
  return { host, project };
}

// Project install → merge servers into ./.mcp.json (committed, no secrets).
// Global install → .mcp.json doesn't apply; print the user-scope commands.
function configureMcp(destDir, scope, servers) {
  if (!Object.keys(servers).length) return;
  if (scope === 'global') {
    console.log('\n  Add the MCP servers at user scope:');
    for (const cmd of claudeMcpAddCommands(servers)) console.log(`    ${cmd}`);
  } else {
    try {
      const { added, kept } = writeMcpJson(destDir, servers);
      if (added.length) console.log(`\n  ✓ ${MCP_FILE}: added ${added.join(', ')}`);
      if (kept.length) console.log(`  = ${MCP_FILE}: kept existing ${kept.join(', ')}`);
    } catch (err) {
      console.warn(`  ⚠ ${err.message}`);
      return;
    }
  }
  console.log('  Then open Claude Code and run /mcp to authenticate each server.');
  if (servers.github) {
    console.log('  GitHub MCP reads GITHUB_PERSONAL_ACCESS_TOKEN from your environment.');
  }
}

function installFiles(destDir, runtime, scope) {
  const destNovaspec = path.join(destDir, 'novaspec');

  // Backup config.yml in case copyTree ever changes
  const destConfigPath = path.join(destNovaspec, 'config.yml');
  const configBackup = fs.existsSync(destConfigPath)
    ? fs.readFileSync(destConfigPath, 'utf8')
    : null;

  copyTree(NOVASPEC_SRC, destNovaspec, { exclude: ['config.yml', MANIFEST_FILE] });

  if (configBackup) fs.writeFileSync(destConfigPath, configBackup);

  // Framework files at top level
  if (fs.existsSync(AGENTS_SRC)) fs.copyFileSync(AGENTS_SRC, path.join(destDir, 'AGENTS.md'));
  if (fs.existsSync(CLAUDE_MD_SRC) && !fs.existsSync(path.join(destDir, 'CLAUDE.md'))) {
    fs.copyFileSync(CLAUDE_MD_SRC, path.join(destDir, 'CLAUDE.md'));
  }

  if (scope === 'project') {
    scaffoldContext(destDir);
  }

  if (runtime === 'claude' || runtime === 'both') {
    const linkDir = scope === 'global' ? destDir : path.join(destDir, '.claude');
    createSymlinks(linkDir, destNovaspec);
    writeClaudeSettings(linkDir);
  }
  if (runtime === 'opencode' || runtime === 'both') {
    if (scope === 'global') {
      console.warn('  ⚠ Skipping OpenCode global setup (use project install instead).');
    } else {
      const linkDir = path.join(destDir, '.opencode');
      createSymlinks(linkDir, destNovaspec);
      writeOpenCodeSettings(linkDir);
    }
  }

  ensureGitignore(destDir);
}

function scaffoldContext(destDir) {
  for (const dir of [
    'context/decisions/archived',
    'context/gotchas',
    'context/services',
    'context/changes/active',
    'context/changes/archive',
  ]) {
    fs.mkdirSync(path.join(destDir, dir), { recursive: true });
  }
  const gitkeep = path.join(destDir, 'context/changes/active/.gitkeep');
  if (!fs.existsSync(gitkeep)) fs.writeFileSync(gitkeep, '');

  const notes = path.join(destDir, 'notes.md');
  if (!fs.existsSync(notes)) fs.writeFileSync(notes, '');

  // Top-level scaffolding files explaining their purpose
  writeIfMissing(path.join(destDir, 'context/stack.md'), STACK_TEMPLATE);
  writeIfMissing(path.join(destDir, 'context/conventions.md'), CONVENTIONS_TEMPLATE);

  scaffoldContextReadmes(destDir);
}

// Idempotent: only writes files that are missing. Safe to call repeatedly
// from sync.js so existing installs pick up new READMEs at the next
// auto-sync without overwriting anything the team has edited.
function scaffoldContextReadmes(destDir) {
  // Ensure parent dirs exist (sync might run before a full init)
  for (const dir of ['context', 'context/decisions', 'context/decisions/archived', 'context/gotchas', 'context/services']) {
    fs.mkdirSync(path.join(destDir, dir), { recursive: true });
  }

  writeIfMissing(path.join(destDir, 'context/README.md'), CONTEXT_README);
  writeIfMissing(path.join(destDir, 'context/decisions/README.md'), DECISIONS_README);
  writeIfMissing(path.join(destDir, 'context/decisions/archived/README.md'), ARCHIVED_README);
  writeIfMissing(path.join(destDir, 'context/gotchas/README.md'), GOTCHAS_README);
  writeIfMissing(path.join(destDir, 'context/services/README.md'), SERVICES_README);
}

function writeIfMissing(filePath, content) {
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, content);
}

const STACK_TEMPLATE = `<!--
  context/stack.md — describe the technology stack of this project.

  Loaded by nova-spec at the start of every ticket so the agent knows what
  language, frameworks, and key dependencies you use. Keep it short and factual:
  versions matter, philosophy doesn't.

  Edit freely. Update it whenever you upgrade a major dependency.
-->

# Stack

## Language & runtime
- e.g. Node.js 20.x  /  Ruby 3.3  /  Python 3.12

## Framework
- e.g. Next.js 14 (App Router)  /  Rails 7.1  /  FastAPI 0.110

## Key dependencies
- e.g. PostgreSQL 16, Redis 7, Sidekiq 7
- e.g. tailwindcss, prisma, vitest

## Infrastructure
- e.g. AWS (ECS, RDS), GitHub Actions, Cloudflare Workers
`;

const CONVENTIONS_TEMPLATE = `<!--
  context/conventions.md — house rules and patterns for this codebase.

  Loaded by nova-spec at the start of every ticket so the agent writes code
  that matches your team's style without you having to repeat yourself. List
  things that are NOT obvious from reading the code.

  Edit freely. One line per rule is fine.
-->

# Conventions

## Code style
- e.g. 2-space indent, single quotes, trailing commas
- e.g. functional components only; no class components
- e.g. no default exports

## Patterns we follow
- e.g. service layer for all DB access; controllers stay thin
- e.g. errors as values, not thrown (Result/Either)
- e.g. one component per file

## Patterns we avoid
- e.g. no global mutable state
- e.g. no \`any\` in TypeScript
- e.g. no inline styles

## Tests
- e.g. characterization tests before refactoring
- e.g. one assertion per test
- e.g. fixtures in \`__fixtures__/\`, not inline
`;

function createSymlinks(linkDir, novaspecDir) {
  fs.mkdirSync(linkDir, { recursive: true });
  for (const name of ['commands', 'skills', 'agents']) {
    const link = path.join(linkDir, name);
    const target = path.relative(linkDir, path.join(novaspecDir, name));
    fs.rmSync(link, { recursive: true, force: true });
    const symlinkType = process.platform === 'win32' ? 'junction' : null;
    try {
      if (symlinkType) {
        fs.symlinkSync(target, link, symlinkType);
      } else {
        fs.symlinkSync(target, link);
      }
    } catch (err) {
      if (err.code === 'EPERM' && process.platform === 'win32') {
        console.warn(`  ⚠ Could not symlink ${name} (Windows needs Developer Mode).`);
        console.warn(`     Falling back to copy. Re-run sync to refresh.`);
        copyTree(path.join(novaspecDir, name), link);
      } else {
        throw err;
      }
    }
  }
}

function copyTree(src, dest, { exclude = [] } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (exclude.includes(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    if (entry.name === 'node_modules') continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, destPath, { exclude });
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function writeClaudeSettings(claudeDir) {
  const settingsPath = path.join(claudeDir, 'settings.local.json');
  const novaHook = { type: 'command', command: buildHookCommand(), timeout: 30 };

  let settings = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    } catch (err) {
      console.warn(`  ⚠ Could not parse ${settingsPath}: ${err.message}`);
      console.warn('     Skipping hook setup. Fix the JSON and run /nova-sync.');
      return;
    }
  }

  settings.hooks = settings.hooks || {};
  settings.hooks.SessionStart = settings.hooks.SessionStart || [];

  const alreadyHasNovaHook = settings.hooks.SessionStart.some((g) =>
    (g.hooks || []).some((h) => h?.command?.includes(HOOK_MARKER)),
  );

  if (!alreadyHasNovaHook) {
    settings.hooks.SessionStart.push({ hooks: [novaHook] });
  }

  writeAtomic(settingsPath, JSON.stringify(settings, null, 2) + '\n');
}

function writeOpenCodeSettings(opencodeDir) {
  const settingsPath = path.join(opencodeDir, 'settings.local.json');
  if (fs.existsSync(settingsPath)) return;
  writeAtomic(
    settingsPath,
    JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        permission: { skill: { '*': 'allow' } },
      },
      null,
      2,
    ) + '\n',
  );
}

function writeConfig(destDir, config) {
  const configPath = path.join(destDir, 'novaspec', 'config.yml');
  if (fs.existsSync(configPath)) return;
  writeAtomic(configPath, renderConfig(config));
}

function ensureGitignore(destDir) {
  const gitignorePath = path.join(destDir, '.gitignore');
  const marker = '# nova-spec (local)';

  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, 'utf8');
    if (content.includes(marker)) return;
  }

  // Project-install gitignore: only the personal bits. Templates, commands,
  // skills, agents — and config.yml, which holds no secrets since every
  // integration runs through MCP — are committed so the team shares them.
  const lines = [
    '',
    marker,
    `novaspec/${MANIFEST_FILE}`,
    '.env',
    'notes.md',
    '.claude/settings.local.json',
    '.opencode/settings.local.json',
    '.opencode/node_modules/',
    '.nova-factory/',
    '.DS_Store',
    '# /nova-spec',
    '',
  ];

  fs.appendFileSync(gitignorePath, lines.join('\n'));
}

module.exports = { init, scaffoldContextReadmes, configureMcp, ensureGitignore, loadTeamConfig };
