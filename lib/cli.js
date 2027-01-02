'use strict';

const fs = require('fs');
const path = require('path');
const { init } = require('./installer.js');
const { sync } = require('./sync.js');
const { loadConfig, normalizeConfig, resolveForge } = require('./config.js');

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const USAGE = 'Usage: nova-spec [init|sync|config [--set key=value ...] [--yes]|migrate [--dry-run] [--yes]|mcp [list]|forge <detect|term>|source <path>]';

async function run() {
  const command = process.argv[2];

  switch (command) {
    case 'init':
    case undefined:
      await init();
      break;
    case 'sync':
      await sync();
      break;
    case 'migrate':
      await runMigrate(process.argv.slice(3));
      break;
    case 'config':
    case 'configure':
      await require('./configure.js').runConfigure(process.argv.slice(3));
      break;
    case 'mcp':
      if (process.argv[3] === 'list') runMcpList();
      else runMcp();
      break;
    case 'forge':
      runForge(process.argv.slice(3));
      break;
    case 'source':
      runSource(process.argv.slice(3));
      break;
    default:
      console.error(`Unknown command: ${command}`);
      console.error(USAGE);
      process.exit(1);
  }
}

function runSource(args) {
  const [relPath] = args;
  if (!relPath) {
    console.error('Usage: nova-spec source <relative-path>');
    process.exit(2);
  }

  // Resolve and CONTAIN within PACKAGE_ROOT. Rejects ../ traversal so prompt
  // injection through $ARGUMENTS can't read arbitrary files via /nova-diff.
  const abs = path.resolve(PACKAGE_ROOT, relPath);
  const rootWithSep = PACKAGE_ROOT + path.sep;
  if (abs !== PACKAGE_ROOT && !abs.startsWith(rootWithSep)) {
    console.error(`✗ Path escapes the nova-spec package: ${relPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(abs)) {
    console.error(`✗ ${relPath} is not part of the nova-spec package.`);
    process.exit(1);
  }
  console.log(abs);
}

// Bring an install's configuration up to date, in the open: show what changes,
// keep a copy of the old file, then do what `sync` does silently (rewrite
// config.yml, add the MCP servers, stop gitignoring the file when it is clean).
async function runMigrate(args) {
  const dryRun = args.includes('--dry-run');
  const yes = args.includes('--yes') || args.includes('-y');
  const cwd = process.cwd();
  const file = path.join(cwd, 'novaspec', 'config.yml');
  const { planMigration, migrateConfig, diffLines } = require('./migrate-config.js');
  const { shareConfig, maskSecretLine } = require('./share-config.js');

  const plan = planMigration(file);
  if (!plan.exists) {
    console.error('  ✗ novaspec/config.yml not found. Run: npx nova-spec init');
    process.exit(1);
  }
  if (plan.error) {
    console.error('  ✗ novaspec/config.yml has invalid YAML. Fix it and run this again; nothing was changed.');
    process.exit(1);
  }

  const pending = plan.migrated !== plan.original;
  if (!pending) {
    console.log('\n  ✓ novaspec/config.yml already uses the current format.');
  } else {
    console.log('\n  novaspec/config.yml uses an older format. Migrating it means:\n');
    for (const change of plan.changes) console.log(`    • ${change}`);
    console.log('\n  Line by line (secret values hidden):\n');
    for (const { sign, line } of diffLines(plan.original, plan.migrated)) {
      if (line.trim()) console.log(`    ${sign} ${sign === '-' ? maskSecretLine(line) : line}`);
    }
  }

  if (dryRun) {
    console.log('\n  Dry run: nothing was changed.');
    if (pending) console.log('  Applying it also adds the MCP servers to .mcp.json and, if no secret is left,\n  stops gitignoring config.yml. Run: npx nova-spec migrate\n');
    else console.log('');
    return;
  }

  if (pending && !yes) {
    if (!process.stdin.isTTY) {
      console.log('\n  Not applied: run it in a terminal, or add --yes.\n');
      return;
    }
    const { confirm } = require('@inquirer/prompts');
    const ok = await confirm({ message: 'Apply these changes? (the current file is backed up first)', default: true });
    if (!ok) {
      console.log('  Nothing was changed.\n');
      return;
    }
  }

  if (pending) {
    const result = migrateConfig(file);
    if (result.error) {
      console.error(`  ✗ Not migrated: the backup could not be written (${result.detail}). Nothing was changed.`);
      process.exit(1);
    }
    console.log(`\n  ✓ config.yml migrated. Previous file saved to ${result.backup}`);
  }

  // MCP servers for the (now current) config
  const { buildMcpServers } = require('./mcp.js');
  const { configureMcp } = require('./installer.js');
  const cfg = normalizeConfig(loadConfig(cwd) || {});
  const home = process.env.HOME || process.env.USERPROFILE;
  const isGlobal = Boolean(home) && path.resolve(cwd) === path.resolve(home, '.claude');
  configureMcp(cwd, isGlobal ? 'global' : 'project', buildMcpServers(cfg, resolveForge(cfg, cwd)));

  const share = shareConfig(cwd);
  if (share.status === 'shared') {
    console.log('\n  ✓ novaspec/config.yml is no longer gitignored: it holds no secrets.');
    console.log('     Read it once, then commit .gitignore, novaspec/config.yml and .mcp.json.');
  } else if (share.status === 'secrets') {
    console.log(`\n  ⚠ novaspec/config.yml stays gitignored: it still holds what looks like a secret (${share.secrets.join(', ')}).`);
    console.log('     Remove it and run this again to share the file with the team.');
  }
  console.log('');
}

// (Re)generate .mcp.json from novaspec/config.yml. Existing servers are kept.
function runMcp() {
  const raw = loadConfig();
  if (!raw) {
    console.error('  ✗ novaspec/config.yml not found. Run: npx nova-spec init');
    process.exit(1);
  }
  if (raw.__parseError) {
    console.error(`  ✗ novaspec/config.yml has invalid YAML: ${raw.__parseError}`);
    process.exit(1);
  }
  const { buildMcpServers, writeMcpJson, MCP_FILE } = require('./mcp.js');
  const cfg = normalizeConfig(raw);
  const servers = buildMcpServers(cfg, resolveForge(cfg));
  if (!Object.keys(servers).length) {
    const { TRACKERS } = require('./trackers.js');
    const tracker = TRACKERS[cfg.ticket_system];
    if (tracker && tracker.needs) {
      console.log(`  ${tracker.label} needs its ${tracker.needs} in agents.nova-tracker.host. Nothing to write.`);
    } else {
      console.log('  No agents active (ticket_system: none and no forge). Nothing to write.');
    }
    return;
  }
  try {
    const { added, kept } = writeMcpJson(process.cwd(), servers);
    for (const name of added) console.log(`  + ${name} added to ${MCP_FILE}`);
    for (const name of kept) console.log(`  = ${name} already in ${MCP_FILE} (left untouched)`);
    console.log('\n  Open Claude Code and run /mcp to authenticate each server.\n');
  } catch (err) {
    console.error(`  ✗ ${err.message}`);
    process.exit(1);
  }
}

// Every work tracker nova-spec can read tickets from, and the MCP server behind it.
function runMcpList() {
  const { TRACKERS, TRACKER_KEYS, trackerUrlHint } = require('./trackers.js');
  const raw = loadConfig();
  const current = raw && !raw.__parseError ? normalizeConfig(raw).ticket_system : null;
  console.log('\n  Work trackers (set `ticket_system` in novaspec/config.yml, then: npx nova-spec mcp)\n');
  for (const key of TRACKER_KEYS) {
    const tracker = TRACKERS[key];
    const mark = key === current ? '→' : ' ';
    console.log(`  ${mark} ${key.padEnd(13)} ${tracker.label.padEnd(20)} ${tracker.agent.padEnd(13)} ${trackerUrlHint(key)}`);
  }
  console.log(`  ${current === 'none' ? '→' : ' '} ${'none'.padEnd(13)} ${'no tracker'.padEnd(20)} ${''.padEnd(13)} paste the ticket, or describe the task`);
  console.log('\n  Forges: github (nova-github), gitlab (nova-gitlab) — set `forge.type`.\n');
}

function runForge(args) {
  const { detectForge, reviewTerm } = require('./forge.js');
  const [subcmd] = args;

  if (subcmd === 'detect') {
    const f = detectForge();
    if (f) {
      console.log(f);
    } else {
      console.error('✗ No git remote `origin` or unsupported forge.');
      process.exit(1);
    }
    return;
  }

  if (subcmd === 'term') {
    const { type } = readForgeConfig();
    console.log(reviewTerm(type === 'auto' ? detectForge() : type));
    return;
  }

  console.error('Usage: nova-spec forge <detect|term>');
  process.exit(2);
}

function readForgeConfig() {
  const cfg = loadConfig();
  if (!cfg || cfg.__parseError) return { type: 'auto' };
  return { type: (cfg.forge && cfg.forge.type) || 'auto' };
}

module.exports = { run, loadConfig, readForgeConfig };
