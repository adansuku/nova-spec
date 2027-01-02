'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const { init } = require('./installer.js');
const { sync } = require('./sync.js');
const { loadConfig, normalizeConfig, resolveForge } = require('./config.js');

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const USAGE = 'Usage: nova-spec [init|sync|board [--demo] [--port=N]|trace <event> [ticket] [--step s] [--result r] [--note text] [--link url] [--title text]|config [--check] [--set key=value ...] [--yes]|migrate [--dry-run] [--yes]|mcp [list]|forge <detect|term>|source <path>]';

async function run() {
  const command = process.argv[2];

  switch (command) {
    case 'init':
    case undefined:
      await init();
      break;
    case 'sync':
      if (process.argv.includes('--hook')) await runSyncHook();
      else await sync();
      break;
    case 'migrate':
      await runMigrate(process.argv.slice(3));
      break;
    case 'board':
      await require('../extras/board/server.js').runBoard(process.argv.slice(3));
      break;
    case 'trace':
      runTrace(process.argv.slice(3));
      break;
    case 'config':
    case 'configure':
      if (process.argv.includes('--check')) runConfigCheck();
      else await require('./configure.js').runConfigure(process.argv.slice(3));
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

// `trace`: one line in the factory's trail (.nova-factory/trace.jsonl).
// /nova-factory calls it at every step; the board reads it. A bad call is
// reported and exits 2, but the factory is told never to stop over it.
function runTrace(args) {
  const { appendEvent, EVENTS } = require('./trace.js');
  const [event, ...rest] = args;
  if (!event || event === '--help') {
    console.log('Usage: nova-spec trace <event> [ticket] [--step s] [--result r] [--note text] [--link url] [--title text]\n');
    for (const [name, what] of Object.entries(EVENTS)) console.log(`  ${name.padEnd(10)} ${what}`);
    process.exit(event ? 0 : 2);
  }
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const m = /^--(step|result|note|link|title)(?:=(.*))?$/.exec(arg);
    if (m) flags[m[1]] = m[2] !== undefined ? m[2] : rest[++i];
    else positional.push(arg);
  }
  try {
    if (event === 'run') appendEvent(process.cwd(), { event, items: positional, note: flags.note });
    else appendEvent(process.cwd(), { event, ticket: positional[0], ...flags });
  } catch (err) {
    console.error(`  ✗ trace: ${err.message}`);
    process.exit(2);
  }
}

// `sync --hook`: what the session-start hook runs. Claude Code reads the hook's
// stdout, so the sync report goes to ~/.nova-spec.log and stdout carries only
// a JSON object when novaspec/config.yml has a problem worth mentioning:
// `systemMessage` is shown to the person, `additionalContext` goes to Claude.
// It never fails: a broken sync must not get in the way of opening a session.
async function runSyncHook() {
  const cwd = process.cwd();
  const logFile = path.join(os.homedir(), '.nova-spec.log');
  const toLog = (...args) => {
    try {
      fs.appendFileSync(logFile, util.format(...args) + '\n');
    } catch (_) {
      // nowhere to log: carry on
    }
  };
  const real = { log: console.log, warn: console.warn, error: console.error, exit: process.exit };
  console.log = console.warn = console.error = toLog;
  // sync() exits when nova-spec isn't installed here: that is not an error for a hook
  process.exit = (code) => {
    throw Object.assign(new Error('exit'), { exitCode: code });
  };
  try {
    await sync(cwd);
  } catch (err) {
    if (err.exitCode === undefined) toLog(err.stack || err.message);
  } finally {
    Object.assign(console, { log: real.log, warn: real.warn, error: real.error });
    process.exit = real.exit;
  }
  try {
    const { checkConfig, hookOutput } = require('./check-config.js');
    const output = hookOutput(checkConfig(cwd).problems);
    if (output) process.stdout.write(JSON.stringify(output) + '\n');
  } catch (err) {
    toLog(err.stack || err.message);
  }
}

// `config --check`: say what is wrong with novaspec/config.yml. Changes nothing.
function runConfigCheck() {
  const { checkConfig, formatProblems } = require('./check-config.js');
  const { installed, problems } = checkConfig(process.cwd());
  if (!installed) {
    console.error('  ✗ nova-spec is not installed here. Run: npx nova-spec init');
    process.exit(1);
  }
  if (!problems.length) {
    console.log('\n  ✓ novaspec/config.yml is fine.\n');
    return;
  }
  console.log('\n  novaspec/config.yml needs attention:\n');
  for (const line of formatProblems(problems)) console.log(line);
  console.log('');
  if (problems.some((p) => p.level === 'error')) process.exit(1);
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
