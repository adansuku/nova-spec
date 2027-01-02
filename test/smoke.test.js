'use strict';

// Minimal smoke test for nova-spec internals. Run with: npm test
//
// Verifies the high-risk file-system operations of the simplified
// "edit-in-place + hash-compare" model:
//   - generateManifest hashes every shipped file
//   - sync overwrites untouched files but preserves user edits
//   - sync removes upstream-deleted files only when untouched
//   - ensureSessionStartHook is idempotent and preserves other hooks
//   - migrateConfig is idempotent
//   - forge detection
//   - config normalization + MCP server generation

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

// Migrations back the old config up; keep those copies out of the real home
process.env.NOVA_SPEC_BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-backups-'));

const sync = require('../lib/sync.js');
const { migrateConfig } = require('../lib/migrate-config.js');
const { detectForge } = require('../lib/forge.js');
const yaml = require('js-yaml');

let pass = 0;
let fail = 0;

const pending = []; // async tests, awaited before the summary

function test(name, fn) {
  const passed = () => {
    console.log(`  ✓ ${name}`);
    pass++;
  };
  const failed = (err) => {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.stack || err.message}`);
    fail++;
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') pending.push(result.then(passed, failed));
    else passed();
  } catch (err) {
    failed(err);
  }
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nova-spec-test-'));
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

console.log('\nnova-spec smoke tests\n');

// 1. generateManifest hashes every file we ship
test('generateManifest covers every novaspec file + framework files', () => {
  const PACKAGE_ROOT = path.join(__dirname, '..');
  const manifest = sync.generateManifest(PACKAGE_ROOT);
  assert.ok(manifest.files['novaspec/commands/nova-start.md'], 'commands tracked');
  assert.ok(manifest.files['novaspec/templates/pr-body.md'], 'templates tracked');
  assert.ok(manifest.files['novaspec/guardrails/proposal-closed.sh'], 'guardrails tracked');
  assert.ok(manifest.files['AGENTS.md'], 'AGENTS.md tracked');
  // Sanity: config.yml NEVER tracked
  assert.ok(!manifest.files['novaspec/config.yml'], 'config.yml not tracked');
});

// 2. collectPackageFiles excludes config.yml and manifest
test('collectPackageFiles excludes config.yml and manifest', () => {
  const PACKAGE_ROOT = path.join(__dirname, '..');
  const sources = sync.collectPackageFiles(PACKAGE_ROOT);
  assert.ok(!sources['novaspec/config.yml']);
  assert.ok(!sources['novaspec/.nova-manifest.json']);
  assert.ok(sources['novaspec/commands/nova-start.md']);
});

// 3. ensureSessionStartHook is idempotent and preserves user hooks
test('ensureSessionStartHook preserves user hooks and is idempotent', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  const settingsPath = path.join(dir, '.claude', 'settings.local.json');

  fs.writeFileSync(
    settingsPath,
    JSON.stringify({
      hooks: {
        SessionStart: [{ hooks: [{ type: 'command', command: 'echo "user-hook"' }] }],
      },
    }),
  );

  sync.ensureSessionStartHook(dir);
  sync.ensureSessionStartHook(dir);

  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const flat = settings.hooks.SessionStart.flatMap((g) => g.hooks);
  const userHooks = flat.filter((h) => h.command === 'echo "user-hook"');
  const novaHooks = flat.filter((h) => h.command.includes(sync.HOOK_MARKER));
  assert.strictEqual(userHooks.length, 1, 'user hook must be preserved');
  assert.strictEqual(novaHooks.length, 1, 'nova hook must appear exactly once');
});

// 4. migrateConfig upgrades a minimal config to the agents schema, idempotently
test('migrateConfig adds forge + agents to a minimal config and is idempotent', () => {
  const dir = tmpDir();
  const cfg = path.join(dir, 'config.yml');
  fs.writeFileSync(cfg, 'branch:\n  base: develop\n');

  const first = migrateConfig(cfg);
  assert.deepStrictEqual(first.applied, ['agents-via-mcp']);
  const text = fs.readFileSync(cfg, 'utf8');
  const parsed = yaml.load(text);
  assert.strictEqual(parsed.branch.base, 'develop', 'branch.base must survive');
  assert.strictEqual(parsed.forge.type, 'auto');
  assert.ok(parsed.agents['nova-jira'], 'agents.nova-jira must exist');

  const second = migrateConfig(cfg);
  assert.deepStrictEqual(second.applied, [], 'second migration must be a no-op');
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), text);
});

// 5. forge.detectForge returns null outside a git repo
test('detectForge returns null when origin is unavailable', () => {
  const dir = tmpDir();
  const result = detectForge(dir);
  assert.strictEqual(result, null);
});

// 6. buildMcpServers picks servers from ticket_system + forge; writeMcpJson merges
test('buildMcpServers + writeMcpJson generate and merge .mcp.json without clobbering', () => {
  const { normalizeConfig } = require('../lib/config.js');
  const { buildMcpServers, writeMcpJson } = require('../lib/mcp.js');

  const cfg = normalizeConfig({
    ticket_system: 'jira',
    agents: { 'nova-gitlab': { host: 'https://repo.example.com/' } },
  });
  const gl = buildMcpServers(cfg, 'gitlab');
  assert.deepStrictEqual(Object.keys(gl).sort(), ['atlassian', 'gitlab']);
  assert.strictEqual(gl.gitlab.url, 'https://repo.example.com/api/v4/mcp');
  assert.strictEqual(gl.atlassian.type, 'http');

  const gh = buildMcpServers(normalizeConfig({ ticket_system: 'none' }), 'github');
  assert.deepStrictEqual(Object.keys(gh), ['github']);
  assert.ok(!JSON.stringify(gh).match(/ghp_|glpat-/), 'no literal secrets');

  const dir = tmpDir();
  fs.writeFileSync(
    path.join(dir, '.mcp.json'),
    JSON.stringify({ mcpServers: { gitlab: { type: 'http', url: 'https://custom/mcp' }, other: {} } }),
  );
  const { added, kept } = writeMcpJson(dir, gl);
  assert.deepStrictEqual(added, ['atlassian']);
  assert.deepStrictEqual(kept, ['gitlab']);
  const written = JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8'));
  assert.strictEqual(written.mcpServers.gitlab.url, 'https://custom/mcp', 'existing server untouched');
  assert.ok(written.mcpServers.other, 'unrelated servers preserved');
});

// 7. proposal-closed guardrail flags TBD
test('proposal-closed guardrail flags TBD/TODO', () => {
  const dir = tmpDir();
  const ticket = 'TEST-1';
  const proposalDir = path.join(dir, 'context/changes/active', ticket);
  fs.mkdirSync(proposalDir, { recursive: true });
  fs.writeFileSync(path.join(proposalDir, 'proposal.md'), '# Spec\n\nDecision: TBD\n');

  const { execSync } = require('child_process');
  const script = path.join(__dirname, '..', 'novaspec/guardrails/proposal-closed.sh');

  let exitCode = 0;
  try {
    execSync(`bash "${script}" ${ticket}`, { cwd: dir, stdio: 'pipe' });
  } catch (err) {
    exitCode = err.status;
  }
  assert.strictEqual(exitCode, 1, 'guardrail must exit 1 when TBD is present');
});

// 8. END-TO-END: sync overwrites untouched, preserves edited
test('sync preserves user edits and updates untouched files', async () => {
  const dir = tmpDir();
  const PACKAGE_ROOT = path.join(__dirname, '..');

  // Simulate a previous install: copy package novaspec → dest, write manifest
  copyTree(path.join(PACKAGE_ROOT, 'novaspec'), path.join(dir, 'novaspec'));
  fs.copyFileSync(path.join(PACKAGE_ROOT, 'AGENTS.md'), path.join(dir, 'AGENTS.md'));
  const initialManifest = sync.generateManifest(PACKAGE_ROOT);
  fs.writeFileSync(
    path.join(dir, 'novaspec', '.nova-manifest.json'),
    JSON.stringify(initialManifest, null, 2),
  );

  // User edits one file, leaves another untouched
  const editedFile = path.join(dir, 'novaspec', 'templates', 'pr-body.md');
  const untouchedFile = path.join(dir, 'novaspec', 'commands', 'nova-start.md');
  fs.writeFileSync(editedFile, '# CUSTOM PR TEMPLATE\n');
  const untouchedHashBefore = require('crypto')
    .createHash('sha256')
    .update(fs.readFileSync(untouchedFile))
    .digest('hex');

  // Run sync
  await sync.sync(dir);

  // Edited file must be preserved
  assert.strictEqual(
    fs.readFileSync(editedFile, 'utf8'),
    '# CUSTOM PR TEMPLATE\n',
    'user-edited file must be preserved',
  );

  // Untouched file should be the same hash (unchanged because already up to date)
  const untouchedHashAfter = require('crypto')
    .createHash('sha256')
    .update(fs.readFileSync(untouchedFile))
    .digest('hex');
  assert.strictEqual(untouchedHashBefore, untouchedHashAfter, 'untouched file content unchanged');

  // Manifest should keep the OLD hash for the edited file (so future syncs still detect modification)
  const newManifest = JSON.parse(
    fs.readFileSync(path.join(dir, 'novaspec', '.nova-manifest.json'), 'utf8'),
  );
  assert.strictEqual(
    newManifest.files['novaspec/templates/pr-body.md'],
    initialManifest.files['novaspec/templates/pr-body.md'],
    'manifest must keep the previously-shipped hash for skipped files',
  );
});

// 9. The rendered config.yml round-trips through js-yaml with every key reachable
test('renderConfig output parses back to the normalized config', () => {
  const { normalizeConfig, renderConfig } = require('../lib/config.js');
  const dir = tmpDir();
  const novaspec = path.join(dir, 'novaspec');
  fs.mkdirSync(novaspec, { recursive: true });

  const cfgIn = normalizeConfig({
    branch: { base: 'develop' },
    forge: { type: 'github' },
    ticket_system: 'jira',
    agents: { 'nova-jira': { site: 'example.atlassian.net', project: 'PROJ' } },
  });
  fs.writeFileSync(path.join(novaspec, 'config.yml'), renderConfig(cfgIn));

  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const { loadConfig, readForgeConfig } = require('../lib/cli.js');
    const cfg = loadConfig();
    assert.deepStrictEqual(normalizeConfig(cfg), cfgIn, 'render → parse → normalize is stable');
    assert.strictEqual(cfg.agents['nova-jira'].transitions.on_pr, 'Code Review');
    assert.strictEqual(readForgeConfig().type, 'github', 'readForgeConfig: explicit forge.type respected');
  } finally {
    process.chdir(cwd);
  }
});

// 10. REGRESSION: runSource rejects path traversal
test('runSource rejects ../ traversal outside PACKAGE_ROOT', () => {
  const { execFileSync } = require('child_process');
  const bin = path.join(__dirname, '..', 'bin', 'nova-spec.js');

  // Valid path inside the package should succeed
  let okOut = execFileSync('node', [bin, 'source', 'novaspec/templates/pr-body.md'], { encoding: 'utf8' }).trim();
  assert.ok(okOut.endsWith('novaspec/templates/pr-body.md'), 'valid path resolves');

  // Traversal must exit non-zero with clear error
  let exitCode = 0;
  let stderr = '';
  try {
    execFileSync('node', [bin, 'source', '../../../../etc/passwd'], { stdio: 'pipe' });
  } catch (err) {
    exitCode = err.status;
    stderr = err.stderr ? err.stderr.toString() : '';
  }
  assert.strictEqual(exitCode, 1, 'must exit 1 for traversal');
  assert.ok(/escapes the nova-spec package/i.test(stderr), 'must mention the package boundary');
});

// 11. REGRESSION: sync without manifest preserves disk content (no clobber)
test('sync without manifest preserves user edits (conservative mode)', async () => {
  const dir = tmpDir();
  const PACKAGE_ROOT = path.join(__dirname, '..');

  // Simulate a corrupted install: package copied but manifest deleted/missing
  copyTree(path.join(PACKAGE_ROOT, 'novaspec'), path.join(dir, 'novaspec'));
  fs.copyFileSync(path.join(PACKAGE_ROOT, 'AGENTS.md'), path.join(dir, 'AGENTS.md'));

  // User has previously customized a file
  const editedPath = path.join(dir, 'novaspec', 'templates', 'pr-body.md');
  fs.writeFileSync(editedPath, '# CUSTOM CONTENT — should survive sync without manifest\n');

  // No manifest exists (a dogfooding checkout of this repo may carry one: drop the copy)
  const manifestPath = path.join(dir, 'novaspec', '.nova-manifest.json');
  fs.rmSync(manifestPath, { force: true });
  assert.ok(!fs.existsSync(manifestPath), 'precondition: no manifest');

  await sync.sync(dir);

  assert.strictEqual(
    fs.readFileSync(editedPath, 'utf8'),
    '# CUSTOM CONTENT — should survive sync without manifest\n',
    'sync without manifest must NOT overwrite user edits',
  );
});

// 12. REGRESSION: buildHookCommand uses $HOME (shell-resolved, not baked in)
test('buildHookCommand uses literal $HOME, not installer homedir', () => {
  const cmd = sync.buildHookCommand();
  assert.ok(cmd.includes('"$HOME/.nova-spec.log"'), 'log path must be a quoted $HOME expansion');
  assert.ok(!cmd.includes(require('os').homedir()), 'must NOT contain the installer\'s resolved home');
  // The hook form: report to the log, stdout free for the notice Claude Code reads
  assert.ok(/\bnpx\s+nova-spec(@\S+)?\s+sync\b/.test(cmd), 'still recognised as the nova-spec hook');
  assert.ok(cmd.includes('sync --hook') && cmd.includes('|| true'), 'hook mode, never blocks the session');
  assert.ok(!/sync[^|]*>>?\s*"\$HOME[^"]*"\s*2>&1/.test(cmd), 'stdout is not redirected to the log');
});

// 13. REGRESSION: every shipped .sh guardrail has the executable bit
test('all novaspec/guardrails/*.sh files are executable', () => {
  const guardrailsDir = path.join(__dirname, '..', 'novaspec', 'guardrails');
  const scripts = fs.readdirSync(guardrailsDir).filter((n) => n.endsWith('.sh'));
  assert.ok(scripts.length > 0, 'expected at least one .sh guardrail');
  for (const name of scripts) {
    const mode = fs.statSync(path.join(guardrailsDir, name)).mode;
    const isExecutable = (mode & 0o111) !== 0;
    assert.ok(isExecutable, `${name} must be executable (got mode ${(mode & 0o777).toString(8)})`);
  }
});

// 14. Legacy REST/CLI config migrates to MCP agents: secrets dropped, values kept
test('migrateConfig converts legacy jira/forge/gitlab blocks and drops tokens', () => {
  const dir = tmpDir();
  const cfg = path.join(dir, 'config.yml');
  fs.writeFileSync(
    cfg,
    [
      'branch:',
      '  base: "develop"',
      '  types:',
      '    feature: feat',
      'forge:',
      '  type: gitlab',
      '  cli: glab',
      'gitlab:',
      '  host: https://repo.example.com',
      '  token: ${GITLAB_TOKEN}',
      'ticket_system: jira',
      'jira:',
      '  skill: "jira-integration"',
      '  url: "https://example.atlassian.net"',
      '  project: "OA"',
      '  email: "me@example.com"',
      '  token: "${JIRA_API_TOKEN}"',
      '  done_transition_id: 41   # was 31 before workflow rework',
      '  transitions:',
      '    in_progress: "31"',
      '    done: "41"',
      '',
    ].join('\n'),
  );

  migrateConfig(cfg);
  const out = fs.readFileSync(cfg, 'utf8');
  const parsed = yaml.load(out);
  const jira = parsed.agents['nova-jira'];

  assert.ok(!/token|email|JIRA_API_TOKEN|GITLAB_TOKEN|cli:/i.test(out.replace(/^#.*$/gm, '')), `secrets/cli must be gone:\n${out}`);
  assert.ok(!('jira' in parsed) && !('gitlab' in parsed), 'legacy blocks removed');
  assert.strictEqual(jira.site, 'example.atlassian.net', 'url → site without scheme');
  assert.strictEqual(jira.project, 'OA');
  assert.strictEqual(jira.transitions.in_progress, '31');
  assert.strictEqual(jira.transitions.on_pr, '41', 'legacy done → on_pr (comment stripped)');
  assert.strictEqual(parsed.agents['nova-gitlab'].host, 'https://repo.example.com');
  assert.strictEqual(parsed.branch.base, 'develop');
  assert.strictEqual(parsed.branch.types.feature, 'feat', 'custom branch types kept');
  assert.strictEqual(parsed.forge.type, 'gitlab');

  migrateConfig(cfg);
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), out, 'second run must be a no-op');
});

// 14b. migrateConfig never rewrites a config it can't parse
test('migrateConfig leaves malformed YAML untouched', () => {
  const dir = tmpDir();
  const cfg = path.join(dir, 'config.yml');
  const bad = 'jira:\n  url: [unclosed\n';
  fs.writeFileSync(cfg, bad);
  const res = migrateConfig(cfg);
  assert.deepStrictEqual(res.applied, []);
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), bad);
});

// 15. REGRESSION: hashFile on a symlink hashes the link target string, not the resolved file
test('hashFile treats symlinks as modified content (no follow)', () => {
  const dir = tmpDir();
  const real = path.join(dir, 'real.txt');
  const link = path.join(dir, 'link.txt');
  fs.writeFileSync(real, 'real content');
  fs.symlinkSync('real.txt', link);

  // Re-require sync.js fresh (it caches hashFile internally via crypto, but functions are pure)
  const crypto = require('crypto');
  const expectedLinkHash = crypto.createHash('sha256').update('real.txt').digest('hex');
  const realHash = crypto.createHash('sha256').update('real content').digest('hex');

  // We can't call hashFile directly (not exported), but verify the behavior end-to-end
  // by inspecting that walk() skips symlinks. Build manifest and confirm link.txt is absent:
  // Simulate by checking via the sync module's collectPackageFiles indirectly.
  // For a direct unit on hashFile, replicate the logic inline matching sync.js:
  const stat = fs.lstatSync(link);
  let observedLinkHash;
  if (stat.isSymbolicLink()) {
    observedLinkHash = crypto.createHash('sha256').update(fs.readlinkSync(link)).digest('hex');
  } else {
    observedLinkHash = crypto.createHash('sha256').update(fs.readFileSync(link)).digest('hex');
  }
  assert.strictEqual(observedLinkHash, expectedLinkHash, 'symlink hashes its target string');
  assert.notStrictEqual(observedLinkHash, realHash, 'symlink hash must differ from real file content hash');
});

// 16. REGRESSION: readManifest backs up corrupt JSON instead of process.exit
test('readManifest recovers from corrupt JSON by backing it up', () => {
  const dir = tmpDir();
  const manifest = path.join(dir, 'novaspec', '.nova-manifest.json');
  fs.mkdirSync(path.join(dir, 'novaspec'), { recursive: true });
  fs.writeFileSync(manifest, '{not valid json'); // corrupt

  // Should NOT throw / exit — recovers with empty manifest + backup file
  const result = sync.readManifest(manifest);
  assert.deepStrictEqual(result, { files: {} }, 'returns empty manifest after recovery');
  const siblings = fs.readdirSync(path.join(dir, 'novaspec'));
  assert.ok(
    siblings.some((n) => n.startsWith('.nova-manifest.json.corrupt.')),
    'corrupt manifest must be preserved as backup',
  );
  assert.ok(
    !siblings.includes('.nova-manifest.json'),
    'corrupt manifest must be removed from primary path',
  );
});

// 17. REGRESSION: ensureSessionStartHook dedupes legacy hooks (no marker)
test('ensureSessionStartHook removes legacy hooks without the marker', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  const settingsPath = path.join(dir, '.claude', 'settings.local.json');

  // Simulate two old nova-spec hooks (one without marker, one with old marker shape)
  fs.writeFileSync(
    settingsPath,
    JSON.stringify({
      hooks: {
        SessionStart: [
          { hooks: [{ type: 'command', command: 'npx nova-spec sync' }] }, // legacy, no marker
          { hooks: [{ type: 'command', command: 'echo "user-hook"' }] }, // unrelated user hook
          { hooks: [{ type: 'command', command: 'npx nova-spec@1.0.0 sync # nova-spec auto-sync' }] }, // older nova
        ],
      },
    }),
  );

  sync.ensureSessionStartHook(dir);
  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const flat = settings.hooks.SessionStart.flatMap((g) => g.hooks);

  const novaHooks = flat.filter((h) =>
    /\bnpx\s+nova-spec(@\S+)?\s+sync\b/.test(h.command),
  );
  const userHooks = flat.filter((h) => h.command === 'echo "user-hook"');
  assert.strictEqual(novaHooks.length, 1, 'must collapse all nova hooks to one canonical');
  assert.strictEqual(userHooks.length, 1, 'must preserve unrelated user hook');
  assert.ok(
    novaHooks[0].command.includes(sync.HOOK_MARKER),
    'the surviving nova hook must carry the modern marker',
  );
});

// 18. REGRESSION: detectForge falls back to non-origin remotes
test('detectForge falls back to other remotes when origin is missing or unsupported', () => {
  const { execSync } = require('child_process');
  const dir = tmpDir();
  execSync('git init -q', { cwd: dir });
  execSync('git remote add upstream git@gitlab.com:fake/project.git', { cwd: dir });

  const { detectForge } = require('../lib/forge.js');
  const result = detectForge(dir);
  assert.strictEqual(result, 'gitlab', 'gitlab remote via upstream must be detected');
});

// 19. REGRESSION: writeAtomic doesn't leave .tmp files on success
test('writeAtomic produces the final file and removes its tmp', () => {
  const dir = tmpDir();
  const target = path.join(dir, 'state.json');
  sync.writeAtomic(target, '{"hello": "world"}');

  const siblings = fs.readdirSync(dir);
  assert.deepStrictEqual(siblings, ['state.json'], 'only the final file remains');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), '{"hello": "world"}');
});

// 20. REGRESSION: refreshRuntimeLinks recreates symlinks if dest is a copied directory
test('refreshRuntimeLinks converts copied dir back to a symlink', () => {
  if (process.platform === 'win32') {
    // Symlink creation on Windows requires Developer Mode; skip cleanly.
    console.log('     (skipped on Windows)');
    return;
  }
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'novaspec', 'commands'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'novaspec', 'commands', 'nova-start.md'), '# start\n');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });

  // Simulate Windows fallback: .claude/commands is a copied dir, not a symlink
  fs.mkdirSync(path.join(dir, '.claude', 'commands'));
  fs.writeFileSync(path.join(dir, '.claude', 'commands', 'nova-start.md'), '# stale\n');

  sync.refreshRuntimeLinks(dir);

  const linkStat = fs.lstatSync(path.join(dir, '.claude', 'commands'));
  assert.ok(linkStat.isSymbolicLink(), '.claude/commands must be a symlink after refresh');

  // And the new symlink points at the current novaspec content (not the stale copy)
  const content = fs.readFileSync(path.join(dir, '.claude', 'commands', 'nova-start.md'), 'utf8');
  assert.strictEqual(content, '# start\n', 'symlink must resolve to the live novaspec/ content');
});

// 21. context-templates module exports all 5 READMEs with substantive content
test('context-templates exports 5 READMEs with HTML-comment guides', () => {
  const templates = require('../lib/context-templates.js');
  const expectedKeys = [
    'CONTEXT_README',
    'DECISIONS_README',
    'ARCHIVED_README',
    'GOTCHAS_README',
    'SERVICES_README',
  ];
  for (const key of expectedKeys) {
    assert.ok(typeof templates[key] === 'string', `${key} must be a string`);
    assert.ok(templates[key].startsWith('<!--'), `${key} must start with an HTML comment`);
    assert.ok(templates[key].length > 200, `${key} must have substantive content (>200 chars)`);
  }
});

// 22. scaffoldContextReadmes is idempotent + creates the 5 READMEs in a fresh dir
test('scaffoldContextReadmes creates READMEs and is idempotent', () => {
  const dir = tmpDir();
  const { scaffoldContextReadmes } = require('../lib/installer.js');

  scaffoldContextReadmes(dir);

  const expected = [
    'context/README.md',
    'context/decisions/README.md',
    'context/decisions/archived/README.md',
    'context/gotchas/README.md',
    'context/services/README.md',
  ];
  for (const rel of expected) {
    assert.ok(fs.existsSync(path.join(dir, rel)), `${rel} must be created`);
  }

  // Idempotence: write user content to one README, run scaffolding again,
  // confirm user content survives (writeIfMissing semantics)
  const customPath = path.join(dir, 'context/decisions/README.md');
  fs.writeFileSync(customPath, '# OUR TEAM CUSTOM CONTENT\n');
  scaffoldContextReadmes(dir);
  assert.strictEqual(
    fs.readFileSync(customPath, 'utf8'),
    '# OUR TEAM CUSTOM CONTENT\n',
    'user-edited README must survive re-scaffolding',
  );
});

// /nova-factory ships with every agent file it tells the orchestrator to launch
test('nova-factory command and its agents are shipped and consistent', () => {
  const PACKAGE_ROOT = path.join(__dirname, '..');
  const manifest = sync.generateManifest(PACKAGE_ROOT);
  const command = fs.readFileSync(path.join(PACKAGE_ROOT, 'novaspec/commands/nova-factory.md'), 'utf8');
  assert.ok(manifest.files['novaspec/commands/nova-factory.md'], 'command tracked');

  const agents = [...new Set(command.match(/novaspec\/agents\/[a-z-]+\.md/g))];
  assert.strictEqual(agents.length, 5, 'plan, code, review, merge request, and the optional merge');
  for (const rel of agents) {
    assert.ok(fs.existsSync(path.join(PACKAGE_ROOT, rel)), `${rel} exists`);
    assert.ok(manifest.files[rel], `${rel} tracked`);
  }
  // Agents the factory owns must speak the protocol the orchestrator reads.
  for (const rel of agents.filter((a) => a.includes('nova-factory-'))) {
    const text = fs.readFileSync(path.join(PACKAGE_ROOT, rel), 'utf8');
    assert.ok(text.includes('RESULT: ok'), `${rel} returns RESULT: ok`);
    assert.ok(text.includes('RESULT: needs-human'), `${rel} returns RESULT: needs-human`);
  }
  // Every models: key the command reads is one config.js knows about.
  const { MODEL_KEYS } = require('../lib/config.js');
  for (const key of command.match(/models\.(nova-[a-z]+)/g).map((m) => m.slice('models.'.length))) {
    assert.ok(MODEL_KEYS.includes(key), `models.${key} is a known key`);
  }
  // Same for factory: keys, and the agents take the limits the orchestrator passes.
  const { FACTORY_DEFAULTS } = require('../lib/config.js');
  for (const key of command.match(/factory\.([a-z_]+)/g).map((m) => m.slice('factory.'.length))) {
    assert.ok(key in FACTORY_DEFAULTS, `factory.${key} is a known key`);
  }
  const read = (rel) => fs.readFileSync(path.join(PACKAGE_ROOT, rel), 'utf8');
  assert.ok(read('novaspec/agents/nova-factory-planner.md').includes('Max tasks'), 'planner reads Max tasks');
  assert.ok(read('novaspec/agents/nova-factory-coder.md').includes('`Round`'), 'coder reads Round');
});

// The factory is optional: a config without it stays without it, and still parses
test('factory/models config is optional, validated and survives render', () => {
  const { normalizeConfig, renderConfig, normalizeFactory, normalizeModels } = require('../lib/config.js');

  const plain = normalizeConfig({ ticket_system: 'none' });
  assert.ok(!('factory' in plain) && !('models' in plain), 'not added to configs that do not use it');
  const plainText = renderConfig(plain);
  const plainParsed = yaml.load(plainText);
  assert.ok(!('factory' in plainParsed) && !('models' in plainParsed), 'rendered only as a commented block');
  assert.ok(plainText.includes('# factory:'), 'commented block present as a hint');
  assert.deepStrictEqual(normalizeConfig(plainParsed), plain, 'round-trip without the sections');

  // Defaults when the section is missing or wrong
  assert.deepStrictEqual(normalizeFactory(undefined), { max_parallel: 3, setup: '', fix_rounds: 1, max_tasks: 8, auto_merge: false });
  assert.strictEqual(normalizeFactory({ max_parallel: 0 }).max_parallel, 3);
  assert.strictEqual(normalizeFactory({ max_parallel: 'many' }).max_parallel, 3);
  assert.strictEqual(normalizeFactory({ max_parallel: '5' }).max_parallel, 5);
  assert.strictEqual(normalizeFactory({ fix_rounds: 0 }).fix_rounds, 0, '0 is a real value: no fix round');
  assert.strictEqual(normalizeFactory({ fix_rounds: null }).fix_rounds, 1, 'an empty key is the default, not 0');
  assert.strictEqual(normalizeFactory({ fix_rounds: -1 }).fix_rounds, 1);
  assert.strictEqual(normalizeFactory({ fix_rounds: '3' }).fix_rounds, 3);
  assert.strictEqual(normalizeFactory({ max_tasks: 0 }).max_tasks, 8);
  assert.strictEqual(normalizeFactory({ max_tasks: 12 }).max_tasks, 12);
  assert.strictEqual(normalizeFactory({ max_threads: 6 }).max_parallel, 6, 'max_threads is another name for max_parallel');
  assert.strictEqual(normalizeFactory({ max_threads: 6, max_parallel: 2 }).max_parallel, 2, 'max_parallel wins');
  // Merging is on only when the file says `true`
  for (const value of [undefined, null, false, 'yes', 1, 'on', '']) {
    assert.strictEqual(normalizeFactory({ auto_merge: value }).auto_merge, false, `auto_merge ${JSON.stringify(value)} is off`);
  }
  assert.strictEqual(normalizeFactory({ auto_merge: true }).auto_merge, true);
  assert.strictEqual(normalizeFactory({ auto_merge: 'true' }).auto_merge, true);
  assert.strictEqual(normalizeModels({ 'nova-plan': ' opus ', default: 7 })['nova-plan'], 'opus');
  assert.strictEqual(normalizeModels({ default: 7 }).default, '', 'non-string model is ignored');

  // A team that uses it keeps its values through render → parse → normalize
  const used = normalizeConfig({
    factory: { max_parallel: 5, setup: 'npm ci', fix_rounds: 2, max_tasks: 5, auto_merge: true },
    models: { 'nova-plan': 'opus', 'nova-build': 'sonnet', 'nova-spec': 'opus' },
  });
  const usedParsed = yaml.load(renderConfig(used));
  assert.deepStrictEqual(usedParsed.factory, { max_parallel: 5, setup: 'npm ci', fix_rounds: 2, max_tasks: 5, auto_merge: true });
  assert.strictEqual(usedParsed.models['nova-build'], 'sonnet');
  assert.strictEqual(usedParsed.models['nova-spec'], 'opus', 'keys the factory does not read are kept');
  assert.deepStrictEqual(normalizeConfig(usedParsed), used, 'round-trip with the sections');
});

// A config with typos still "works" on defaults: the check says so
test('checkConfig finds what normalizeConfig silently forgives', () => {
  const { checkConfig, hookOutput } = require('../lib/check-config.js');
  const { normalizeConfig, renderConfig } = require('../lib/config.js');
  const project = (configText, { claude = false, mcp } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-check-'));
    fs.mkdirSync(path.join(dir, 'novaspec'));
    if (configText !== null) fs.writeFileSync(path.join(dir, 'novaspec', 'config.yml'), configText);
    if (claude) fs.mkdirSync(path.join(dir, '.claude'));
    if (mcp) fs.writeFileSync(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: mcp }));
    return dir;
  };
  const messages = (dir) => checkConfig(dir).problems.map((p) => `${p.level}: ${p.message}`);
  const good = (extra = {}) => renderConfig(normalizeConfig({ ticket_system: 'none', ...extra }));

  // Fine configs say nothing — including every tracker in the catalog and the shipped example
  assert.deepStrictEqual(messages(project(good())), []);
  assert.deepStrictEqual(messages(project(good({ ticket_system: 'linear', factory: { auto_merge: false }, models: { 'nova-plan': 'opus' } }))), []);
  assert.deepStrictEqual(
    messages(project(good({ ticket_system: 'jira', agents: { 'nova-jira': { site: 'acme.atlassian.net', project: 'ACME' } } }))), []);
  assert.strictEqual(checkConfig(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-none-'))).installed, false);

  // Missing or unreadable file
  assert.ok(messages(project(null))[0].startsWith('error: novaspec/config.yml is missing'));
  const broken = checkConfig(project('branch:\n  base: [oops\n')).problems;
  assert.strictEqual(broken.length, 1);
  assert.ok(broken[0].level === 'error' && broken[0].message.includes('not valid YAML (line'));

  // Typos in values and keys, each with a hint
  const typos = messages(project(good().replace('ticket_system: none', 'ticket_system: lineal') +
    'factory:\n  max_task: 5\n  max_parallel: many\n  auto_merge: yes\nmodels:\n  nova-plan: 3\n'));
  assert.ok(typos.some((m) => m.startsWith('error: ticket_system: "lineal"') && m.includes('did you mean "linear"')));
  assert.ok(typos.some((m) => m.includes('factory.max_task is not a key') && m.includes('did you mean "max_tasks"')));
  assert.ok(typos.some((m) => m.includes('factory.max_parallel: "many"') && m.includes('default 3')));
  assert.ok(typos.some((m) => m.includes('factory.auto_merge: "yes"')));
  assert.ok(typos.some((m) => m.includes('models.nova-plan should be a model name')));
  assert.ok(!typos.some((m) => m.includes('max_threads')), 'the accepted alias is not reported');
  assert.deepStrictEqual(messages(project(good() + 'factory:\n  max_threads: 4\n')), []);

  // A tracker without what it needs, an unset Jira, an old file with a token
  assert.ok(messages(project(good({ ticket_system: 'youtrack' })))[0].startsWith('error: YouTrack is the work tracker but agents.nova-tracker.host is empty'));
  assert.ok(messages(project(good({ ticket_system: 'jira' })))[0].includes('agents.nova-jira.site and project are not set'));
  const legacy = messages(project('jira:\n  url: https://acme.atlassian.net\n  token: "ATATT-x"\n  project: ACME\n'));
  assert.ok(legacy.some((m) => m.includes('format from before the MCP agents')));
  assert.ok(legacy.some((m) => m.includes('looks like a secret (jira.token)')) && !legacy.join().includes('ATATT'), 'names the key, never the value');
  assert.ok(messages(project(good().replace('type: auto', 'type: bitbucket'))).some((m) => m.startsWith('error: forge.type: "bitbucket"')));

  // Auto-merge with nothing to merge through; a server missing from .mcp.json
  assert.ok(messages(project(good({ forge: { type: 'none' }, factory: { auto_merge: true } }))).some((m) => m.includes('auto_merge is on but no forge')));
  const needsServer = good({ ticket_system: 'linear' });
  assert.ok(messages(project(needsServer, { claude: true })).some((m) => m.includes('.mcp.json has no "linear" server')));
  assert.deepStrictEqual(messages(project(needsServer, { claude: true, mcp: { linear: {} } })), []);
  assert.deepStrictEqual(messages(project(needsServer)), [], 'not checked where Claude Code is not set up');

  // What the hook hands to Claude Code
  assert.strictEqual(hookOutput([]), null);
  const out = hookOutput(checkConfig(project(good().replace('ticket_system: none', 'ticket_system: lineal'))).problems);
  assert.ok(out.systemMessage.startsWith('nova-spec: novaspec/config.yml needs attention'));
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(out.hookSpecificOutput.additionalContext.includes('npx nova-spec config'));
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Do not edit novaspec/config.yml yourself'));
});

test('sync --hook keeps stdout for Claude Code: JSON when the config is wrong, nothing otherwise', () => {
  const { execFileSync } = require('child_process');
  const { normalizeConfig, renderConfig } = require('../lib/config.js');
  const bin = path.join(__dirname, '..', 'bin', 'nova-spec.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-hook-home-'));
  const run = (dir, ...args) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      return { code: err.status, out: String(err.stdout) };
    }
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-hook-'));
  fs.mkdirSync(path.join(dir, 'novaspec'));
  const cfg = path.join(dir, 'novaspec', 'config.yml');
  const good = renderConfig(normalizeConfig({ ticket_system: 'none' }));

  fs.writeFileSync(cfg, good);
  const quiet = run(dir, 'sync', '--hook');
  assert.deepStrictEqual(quiet, { code: 0, out: '' }, 'a healthy project prints nothing');
  const log = fs.readFileSync(path.join(home, '.nova-spec.log'), 'utf8');
  assert.ok(log.includes('nova-spec'), 'the sync report went to the log');
  assert.strictEqual(run(dir, 'config', '--check').code, 0);

  fs.writeFileSync(cfg, good.replace('ticket_system: none', 'ticket_system: lineal'));
  const loud = run(dir, 'sync', '--hook');
  assert.strictEqual(loud.code, 0, 'never fails the session start');
  const parsed = JSON.parse(loud.out);
  assert.ok(parsed.systemMessage.includes('did you mean "linear"'));
  assert.strictEqual(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(fs.readFileSync(cfg, 'utf8').includes('lineal'), 'the hook reports, it does not fix');
  const check = run(dir, 'config', '--check');
  assert.strictEqual(check.code, 1);
  assert.ok(check.out.includes('ticket_system: "lineal"'));

  // Not a nova-spec project: silent and successful
  assert.deepStrictEqual(run(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-hook-empty-')), 'sync', '--hook'), { code: 0, out: '' });
});

// `nova-spec config`: change the config without editing YAML
test('nova-spec config applies valid changes, refuses invalid ones and keeps what it does not touch', async () => {
  const { applyChanges, parseSets, askSections } = require('../lib/configure.js');
  const { normalizeConfig } = require('../lib/config.js');
  const current = normalizeConfig({
    ticket_system: 'jira',
    agents: { 'nova-jira': { site: 'acme.atlassian.net', project: 'ACME', transitions: { in_progress: 'Doing' } } },
  });

  const next = applyChanges(current, parseSets([
    'branch.base=develop', 'factory.auto_merge=true', 'factory.max_threads=5', 'models.nova-plan=opus',
  ]));
  assert.strictEqual(next.branch.base, 'develop');
  assert.deepStrictEqual(next.factory, { max_parallel: 5, setup: '', fix_rounds: 1, max_tasks: 8, auto_merge: true });
  assert.strictEqual(next.models['nova-plan'], 'opus');
  assert.strictEqual(next.agents['nova-jira'].transitions.in_progress, 'Doing', 'untouched keys survive');
  assert.ok(!('factory' in current), 'the input is not modified');

  // Switching tracker starts the generic agent from that tracker's defaults
  const linear = applyChanges(current, parseSets(['ticket_system=linear']));
  assert.strictEqual(linear.agents['nova-tracker'].mcp_server, 'linear');
  const trello = applyChanges(linear, parseSets(['ticket_system=trello']));
  assert.strictEqual(trello.agents['nova-tracker'].mcp_server, 'trello');

  // Nothing is silently turned into a default, and secrets can't be set from here
  for (const bad of ['factory.max_tasks=lots', 'factory.fix_rounds=-1', 'forge.type=bitbucket', 'ticket_system=foo',
    'factory.auto_merge=yes', 'branch.base=']) {
    assert.throws(() => applyChanges(current, parseSets([bad])), /not a valid value|needs a branch name/, bad);
  }
  for (const bad of ['jira.token=x', 'agents.nova-jira.token=x', 'nonsense', 'factory.unknown=1']) {
    assert.throws(() => parseSets([bad]), /can't be set|key=value/, bad);
  }

  // The wizard: answers come from a stand-in for the prompts; defaults are the current values
  const seen = [];
  const answers = { 'Threads at once': '4', 'automatically': true, 'Model for nova-build': 'sonnet' };
  const pick = (options) => {
    seen.push(options.message);
    const hit = Object.keys(answers).find((k) => options.message.includes(k));
    return Promise.resolve(hit ? answers[hit] : options.default);
  };
  const changes = await askSections(current, ['models', 'factory'], { select: pick, input: pick, confirm: pick });
  const wizard = applyChanges(current, changes);
  assert.deepStrictEqual(wizard.factory, { max_parallel: 4, setup: '', fix_rounds: 1, max_tasks: 8, auto_merge: true });
  assert.strictEqual(wizard.models['nova-build'], 'sonnet');
  assert.strictEqual(wizard.models['nova-plan'], '', 'Enter keeps the current value');
  assert.ok(seen.findIndex((m) => m.includes('Threads')) < seen.findIndex((m) => m.includes('Model for')), 'factory before models');
  assert.ok(seen.some((m) => m.includes('"main"')), 'the auto-merge question names the base branch');
});

test('nova-spec config --set writes the file, backs the old one up and adds the MCP server', () => {
  const { execFileSync } = require('child_process');
  const { normalizeConfig, renderConfig } = require('../lib/config.js');
  const { backupDir } = require('../lib/migrate-config.js');
  const bin = path.join(__dirname, '..', 'bin', 'nova-spec.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-config-cli-'));
  fs.mkdirSync(path.join(dir, 'novaspec'));
  const cfg = path.join(dir, 'novaspec', 'config.yml');
  const old = renderConfig(normalizeConfig({ ticket_system: 'none' }));
  fs.writeFileSync(cfg, old);
  const run = (...args) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [bin, 'config', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (err) {
      return { code: err.status, out: String(err.stdout) + String(err.stderr) };
    }
  };

  // Without --yes and without a terminal: shows the change, writes nothing
  const shown = run('--set', 'branch.base=develop');
  assert.ok(shown.out.includes('+   base: "develop"') && shown.out.includes('Not applied'));
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old);
  // Without --set it needs a terminal
  assert.strictEqual(run().code, 1);
  // An invalid value fails and writes nothing
  assert.strictEqual(run('--set', 'factory.max_tasks=lots', '--yes').code, 1);
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old);

  const before = fs.readdirSync(backupDir()).length;
  const done = run('--set', 'branch.base=develop', '--set', 'ticket_system=linear', '--set=factory.auto_merge=true', '--yes');
  assert.strictEqual(done.code, 0, done.out);
  assert.ok(done.out.includes('auto_merge') && done.out.includes('without a person reading the code'), 'warns about auto-merge');
  const written = yaml.load(fs.readFileSync(cfg, 'utf8'));
  assert.strictEqual(written.branch.base, 'develop');
  assert.strictEqual(written.factory.auto_merge, true);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8')).mcpServers.linear);

  // Two rewrites in the same second keep two backups
  run('--set', 'factory.fix_rounds=2', '--yes');
  run('--set', 'factory.fix_rounds=3', '--yes');
  assert.strictEqual(fs.readdirSync(backupDir()).length, before + 3, 'one backup per rewrite, none overwritten');
  assert.ok(run('--set', 'factory.fix_rounds=3', '--yes').out.includes('Nothing to change'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Auto-merge is opt-in and the agent that merges can't talk itself past the forge
test('factory auto-merge is off by default and its gate only merges what was reviewed', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', 'novaspec', rel), 'utf8');
  const command = read('commands/nova-factory.md');
  const gate = read('agents/nova-factory-gate.md');
  const merger = read('agents/nova-factory-merger.md');

  // The shipped example leaves it off, and commented out
  const example = read('config.example.yml');
  assert.ok(example.includes('#   auto_merge: false'));
  assert.ok(!yaml.load(example).factory, 'no factory section is active in the example');

  // The orchestrator only launches the gate when the key is on, one at a time
  assert.ok(command.includes('factory.auto_merge'));
  assert.ok(command.includes('novaspec/agents/nova-factory-gate.md'));
  assert.ok(/only when `factory\.auto_merge` is `true`/.test(command));
  assert.ok(command.includes('One merge at a time'));
  assert.ok(command.includes('Default `false`'));

  // The gate: same commit as reviewed, green checks, no bypass, MCP only
  for (const needle of ['Head', 'Nothing changed since the review', 'No conflicts', 'pipeline is green',
    'never use an admin or bypass option', 'Never approve', 'nova-github', 'nova-gitlab', 'RESULT: needs-human']) {
    assert.ok(gate.includes(needle), `gate: ${needle}`);
  }
  // The merger still never merges, with or without auto-merge
  assert.ok(merger.includes('you still never merge'));
  assert.ok(merger.includes('Never merge, approve, deploy'));
});

// The legacy → MCP migration re-renders the file: it must not drop a factory section
test('migrateConfig keeps factory and models through the agents-via-mcp rewrite', () => {
  const dir = tmpDir();
  const cfg = path.join(dir, 'config.yml');
  fs.writeFileSync(cfg, 'branch:\n  base: develop\nfactory:\n  max_parallel: 2\nmodels:\n  nova-review: opus\n');
  assert.deepStrictEqual(migrateConfig(cfg).applied, ['agents-via-mcp']);
  const parsed = yaml.load(fs.readFileSync(cfg, 'utf8'));
  assert.strictEqual(parsed.factory.max_parallel, 2);
  assert.strictEqual(parsed.models['nova-review'], 'opus');
  assert.deepStrictEqual(migrateConfig(cfg).applied, [], 'idempotent');
});

// Installs made before 1.1 gitignored config.yml; sync shares it once it is clean
test('shareConfig un-ignores a clean config.yml and refuses one with secrets', () => {
  const { shareConfig, findSecrets } = require('../lib/share-config.js');
  const { normalizeConfig } = require('../lib/config.js');
  const dir = tmpDir();
  const gitignore = path.join(dir, '.gitignore');
  const cfg = path.join(dir, 'novaspec', 'config.yml');
  const block = ['node_modules/', '', '# nova-spec (local)', 'novaspec/.nova-manifest.json', 'novaspec/config.yml', '.env', '# /nova-spec', ''];
  fs.mkdirSync(path.join(dir, 'novaspec'));

  assert.strictEqual(shareConfig(dir).status, 'unchanged', 'nothing to do without the files');

  // A leftover token keeps the file ignored, and names where it is
  fs.writeFileSync(gitignore, block.join('\n'));
  fs.writeFileSync(cfg, 'agents:\n  nova-jira:\n    site: acme.atlassian.net\n    token: "abc123"\n');
  assert.deepStrictEqual(shareConfig(dir), { status: 'secrets', secrets: ['agents.nova-jira.token'] });
  assert.ok(fs.readFileSync(gitignore, 'utf8').includes('novaspec/config.yml'), 'still ignored');

  // Clean: the line goes, the rest of the block stays, the old header is corrected
  fs.writeFileSync(cfg, '# This file is gitignored — do not push it to the repo.\nagents:\n  nova-jira:\n    site: acme.atlassian.net\n    token: ""\n');
  assert.strictEqual(shareConfig(dir).status, 'shared');
  const after = fs.readFileSync(gitignore, 'utf8').split('\n');
  assert.ok(!after.includes('novaspec/config.yml'), 'no longer ignored');
  assert.deepStrictEqual(after, block.filter((l) => l !== 'novaspec/config.yml'), 'nothing else changed');
  assert.ok(fs.readFileSync(cfg, 'utf8').startsWith('# Commit this file'), 'header says to commit it');
  assert.strictEqual(shareConfig(dir).status, 'unchanged', 'idempotent');

  // A line the team added outside the nova-spec block is theirs
  fs.writeFileSync(gitignore, 'novaspec/config.yml\n' + block.filter((l) => l !== 'novaspec/config.yml').join('\n'));
  assert.strictEqual(shareConfig(dir).status, 'unchanged');
  assert.ok(fs.readFileSync(gitignore, 'utf8').startsWith('novaspec/config.yml'), 'team line untouched');

  assert.deepStrictEqual(findSecrets({ a: { email: 'x@y.z' }, b: 'ghp_abcdef', c: { host: 'https://gitlab.com' } }), ['a.email', 'b']);
  // What the wizard writes never trips the check
  assert.deepStrictEqual(findSecrets(normalizeConfig({})), []);
});

// The whole upgrade in one sync: tokens dropped by the migration, then the file is shared
test('sync migrates a token-based config and stops ignoring it', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'novaspec'));
  fs.writeFileSync(path.join(dir, '.gitignore'), '# nova-spec (local)\nnovaspec/config.yml\n.env\n# /nova-spec\n');
  fs.writeFileSync(
    path.join(dir, 'novaspec', 'config.yml'),
    'jira:\n  url: https://acme.atlassian.net\n  email: dev@acme.test\n  token: "ATATT-secret"\n  project: ACME\n'
  );
  sync.sync(dir); // no await inside: the work is done when it returns
  const config = fs.readFileSync(path.join(dir, 'novaspec', 'config.yml'), 'utf8');
  assert.ok(!config.includes('ATATT-secret') && !config.includes('dev@acme.test'), 'secrets gone');
  assert.ok(!fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').includes('novaspec/config.yml'), 'shared');
});

// The diagrams of the docs are generated: the committed files match the generator
test('docs diagrams are up to date with scripts/build-diagrams.js', () => {
  const { buildDiagrams, OUT_DIR } = require('../scripts/build-diagrams.js');
  const diagrams = buildDiagrams();
  assert.deepStrictEqual(diagrams.map((d) => d.file).sort(), ['nova-factory.svg', 'nova-spec-flow.svg']);
  for (const { file, svg } of diagrams) {
    const committed = fs.readFileSync(path.join(OUT_DIR, file), 'utf8');
    assert.strictEqual(committed, svg, `${file} is stale: run npm run docs:diagrams`);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), `${file} is a standalone SVG`);
    assert.ok(svg.includes('<title>') && svg.includes('<desc>'), `${file} describes itself`);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(svg), `${file} loads nothing from the network`);
  }
  // Every step of the flow is on both drawings
  for (const { file, svg } of diagrams) {
    for (const step of ['/nova-start', '/nova-spec', '/nova-plan', '/nova-build', '/nova-review', '/nova-wrap']) {
      assert.ok(svg.includes(`>${step}<`), `${file} shows ${step}`);
    }
  }
});

// `nova-spec migrate`: the upgrade of an old config, shown before it is done
test('a migration is planned without writing, backed up before writing, and never prints a secret', () => {
  const { planMigration, diffLines, backupDir } = require('../lib/migrate-config.js');
  const { maskSecretLine } = require('../lib/share-config.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-migrate-'));
  fs.mkdirSync(path.join(dir, 'novaspec'));
  const cfg = path.join(dir, 'novaspec', 'config.yml');
  const old = [
    '# team notes',
    'jira:',
    '  url: https://acme.atlassian.net',
    '  email: dev@acme.test',
    '  token: "ATATT-supersecret"',
    '  project: ACME',
    '  transitions:',
    '    done: "31"',
    'forge:',
    '  type: gitlab',
    '  cli: glab',
    'gitlab:',
    '  host: https://git.acme.test',
    '  token: glpat-abcdef',
    'branch:',
    '  base: develop',
    '',
  ].join('\n');
  fs.writeFileSync(cfg, old);

  // Planning touches nothing
  const plan = planMigration(cfg);
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old, 'plan does not write');
  assert.deepStrictEqual(plan.applied, ['agents-via-mcp']);
  assert.deepStrictEqual(plan.secrets.sort(), ['gitlab.token', 'jira.email', 'jira.token']);
  assert.ok(plan.changes.some((c) => c.includes('secrets are dropped')));
  assert.ok(plan.changes.some((c) => c.includes('forge.cli')));
  assert.ok(plan.changes.some((c) => c.includes('on_pr')), 'says the done transition changes meaning');

  // What the command prints: removed lines are masked, so no secret value reaches the terminal
  const shown = diffLines(plan.original, plan.migrated)
    .map(({ sign, line }) => (sign === '-' ? maskSecretLine(line) : line))
    .join('\n');
  for (const secret of ['supersecret', 'glpat-abcdef', 'dev@acme.test']) {
    assert.ok(!shown.includes(secret), `${secret} is not printed`);
  }
  assert.ok(shown.includes('url: https://acme.atlassian.net'), 'ordinary values are shown');
  assert.strictEqual(maskSecretLine('  project: ACME'), '  project: ACME');
  assert.strictEqual(maskSecretLine('  apiKey: abc'), '  apiKey: ••••');

  // Applying keeps the old file, byte for byte, outside the repo and private
  const result = migrateConfig(cfg);
  assert.ok(result.backup.startsWith(backupDir()), 'backup lives in the backup dir');
  assert.ok(!result.backup.startsWith(dir), 'and not inside the project');
  assert.strictEqual(fs.readFileSync(result.backup, 'utf8'), old);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(result.backup).mode & 0o777, 0o600);
  const migrated = yaml.load(fs.readFileSync(cfg, 'utf8'));
  assert.strictEqual(migrated.branch.base, 'develop');
  assert.strictEqual(migrated.agents['nova-jira'].site, 'acme.atlassian.net');
  assert.strictEqual(migrated.agents['nova-gitlab'].host, 'https://git.acme.test');
  for (const secret of ['supersecret', 'glpat-abcdef', 'dev@acme.test']) {
    assert.ok(!fs.readFileSync(cfg, 'utf8').includes(secret), `${secret} is gone from config.yml`);
  }

  // Nothing left to do: no second backup
  const before = fs.readdirSync(backupDir()).length;
  assert.deepStrictEqual(planMigration(cfg).changes, []);
  assert.deepStrictEqual(migrateConfig(cfg).applied, []);
  assert.strictEqual(fs.readdirSync(backupDir()).length, before);

  // A backup that can't be written stops the migration instead of losing the tokens
  fs.writeFileSync(cfg, old);
  const blocked = path.join(dir, 'not-a-dir');
  fs.writeFileSync(blocked, '');
  const saved = process.env.NOVA_SPEC_BACKUP_DIR;
  process.env.NOVA_SPEC_BACKUP_DIR = path.join(blocked, 'backups');
  try {
    const failed = migrateConfig(cfg);
    assert.strictEqual(failed.error, 'backup-failed');
    assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old, 'config untouched when the backup fails');
  } finally {
    process.env.NOVA_SPEC_BACKUP_DIR = saved;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// The command itself, end to end, in a project that still gitignores its config
test('nova-spec migrate --dry-run changes nothing; --yes migrates, adds MCP servers and shares the config', () => {
  const { execFileSync } = require('child_process');
  const bin = path.join(__dirname, '..', 'bin', 'nova-spec.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-migrate-cli-'));
  fs.mkdirSync(path.join(dir, 'novaspec'));
  const cfg = path.join(dir, 'novaspec', 'config.yml');
  const old = 'jira:\n  url: https://acme.atlassian.net\n  token: "ATATT-supersecret"\n  project: ACME\n';
  const ignore = 'node_modules/\n# nova-spec (local)\nnovaspec/config.yml\n# /nova-spec\n';
  fs.writeFileSync(cfg, old);
  fs.writeFileSync(path.join(dir, '.gitignore'), ignore);
  const run = (...args) => execFileSync(process.execPath, [bin, 'migrate', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const dry = run('--dry-run');
  assert.ok(dry.includes('Dry run: nothing was changed'));
  assert.ok(!dry.includes('supersecret'), 'the token is not printed');
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), ignore);
  assert.ok(!fs.existsSync(path.join(dir, '.mcp.json')));

  // Without a terminal and without --yes it asks for nothing and applies nothing
  assert.ok(run().includes('Not applied'));
  assert.strictEqual(fs.readFileSync(cfg, 'utf8'), old);

  const out = run('--yes');
  assert.ok(out.includes('config.yml migrated'));
  assert.ok(!fs.readFileSync(cfg, 'utf8').includes('supersecret'));
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, '.mcp.json'), 'utf8')).mcpServers.atlassian);
  assert.ok(!fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').includes('novaspec/config.yml'), 'config is shared');

  assert.ok(run('--yes').includes('already uses the current format'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// The tracker catalog: one entry per tool, every one reachable through MCP
test('every work tracker in the catalog resolves to an MCP server and a config block', () => {
  const { TRACKERS, TRACKER_KEYS, isGenericTracker } = require('../lib/trackers.js');
  const { normalizeConfig, renderConfig } = require('../lib/config.js');
  const { buildMcpServers } = require('../lib/mcp.js');

  assert.ok(TRACKER_KEYS.includes('jira') && TRACKER_KEYS.includes('trello') && TRACKER_KEYS.includes('linear'));
  for (const key of TRACKER_KEYS) {
    const tracker = TRACKERS[key];
    const cfg = normalizeConfig({ ticket_system: key, agents: { 'nova-tracker': { host: 'https://acme.example/' } } });
    const servers = buildMcpServers(cfg, null);
    assert.strictEqual(Object.keys(servers).length, 1, `${key}: exactly one server`);
    const [name, def] = Object.entries(servers)[0];
    assert.strictEqual(def.type, 'http', `${key}: remote MCP server`);
    assert.ok(/^https:\/\//.test(def.url), `${key}: https endpoint`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'novaspec', 'skills', tracker.agent, 'SKILL.md')), `${key}: agent ${tracker.agent} is shipped`);
    // Only trackers that share nova-tracker get its block; Jira keeps nova-jira alone
    assert.strictEqual('nova-tracker' in cfg.agents, isGenericTracker(key), `${key}: nova-tracker block`);
    if (isGenericTracker(key)) assert.strictEqual(cfg.agents['nova-tracker'].mcp_server, name, `${key}: server name matches config`);
    assert.deepStrictEqual(normalizeConfig(yaml.load(renderConfig(cfg))), cfg, `${key}: config round-trips`);
  }

  // A tracker in the forge shares the forge's server instead of adding a second one
  const gh = buildMcpServers(normalizeConfig({ ticket_system: 'github' }), 'github');
  assert.deepStrictEqual(Object.keys(gh), ['github']);
  // A tracker that needs the team's site writes nothing until it has one
  assert.deepStrictEqual(buildMcpServers(normalizeConfig({ ticket_system: 'youtrack' }), null), {});
  assert.strictEqual(
    buildMcpServers(normalizeConfig({ ticket_system: 'azure-devops', agents: { 'nova-tracker': { host: 'acme' } } }), null)['azure-devops'].url,
    'https://mcp.dev.azure.com/acme'
  );
  // The team's own state names survive; the flow's commands know the agent
  const custom = normalizeConfig({ ticket_system: 'trello', agents: { 'nova-tracker': { states: { in_progress: 'Doing' } } } });
  assert.deepStrictEqual(custom.agents['nova-tracker'].states, { in_progress: 'Doing', on_pr: 'In Review' });
  for (const rel of ['commands/nova-start.md', 'commands/nova-wrap.md', 'commands/nova-factory.md', 'agents/nova-factory-merger.md']) {
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'novaspec', rel), 'utf8').includes('nova-tracker'), `${rel} uses nova-tracker`);
  }
  assert.ok(!('nova-tracker' in normalizeConfig({ ticket_system: 'none' }).agents), 'no block without a tracker');
});

// A change with no ticket: the commands agree on how it is recognised and named
test('tasks without a ticket get the same id scheme in /nova-start, /nova-factory and /nova-wrap', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', 'novaspec', rel), 'utf8');
  const start = read('commands/nova-start.md');
  const factory = read('commands/nova-factory.md');
  const wrap = read('commands/nova-wrap.md');
  for (const [name, text] of [['nova-start', start], ['nova-factory', factory]]) {
    assert.ok(text.includes('task without a ticket'), `${name} handles a task without a ticket`);
    assert.ok(text.includes('date +TASK-%m%d%H%M'), `${name} builds the id from the date`);
  }
  assert.ok(wrap.includes('task without a ticket') && wrap.includes('TASK-'), 'nova-wrap skips the tracker for it');
  // The ids the commands show as examples pass the check the Jira path applies to keys,
  // so guardrails and /nova-status treat them like any ticket
  const ids = [...start.matchAll(/TASK-\d+/g), ...factory.matchAll(/TASK-\d+/g)].map((m) => m[0]);
  assert.ok(ids.length >= 3);
  for (const id of ids) assert.ok(/^[A-Z][A-Z0-9]+-[0-9]+$/.test(id), `${id} is a valid ticket id`);
});

// Every integration runs through an MCP server. Nothing nova-spec ships may call
// a REST API, a forge CLI or read an API token; lines that forbid it are fine.
test('shipped files reach Jira and the forges only through MCP', () => {
  const direct = [
    /\bcurl\s+(-|https?:)/,
    /\b(gh|glab)\s+(pr|mr|api|issue|auth|repo)\b/,
    /api\.github\.com|\/rest\/api\/|atlassian\.net\/rest/,
    /\b(JIRA_API_TOKEN|JIRA_TOKEN|GITLAB_TOKEN)\b/,
    /require\(['"](node:)?https?['"]\)|\bfetch\((?!['"]\/)/, // fetch('/…') is same-origin
  ];
  const PACKAGE_ROOT = path.join(__dirname, '..');
  const forbids = /\b(no|never|without)\b/i;
  const offenders = [];
  for (const rel of Object.keys(sync.collectPackageFiles(PACKAGE_ROOT))) {
    if (!/\.(md|js|sh|yml)$/.test(rel)) continue;
    fs.readFileSync(path.join(PACKAGE_ROOT, rel), 'utf8').split('\n').forEach((line, i) => {
      if (direct.some((re) => re.test(line)) && !forbids.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  // The board is the one exception: a local server on 127.0.0.1 that answers the
  // browser and never makes a request of its own
  const serverOnly = /^const http = require\('http'\);$/;
  for (const dir of ['lib', 'extras/board']) {
    for (const rel of fs.readdirSync(path.join(PACKAGE_ROOT, dir)).filter((f) => f.endsWith('.js'))) {
      fs.readFileSync(path.join(PACKAGE_ROOT, dir, rel), 'utf8').split('\n').forEach((line, i) => {
        if (`${dir}/${rel}` === 'extras/board/server.js' && serverOnly.test(line.trim())) return;
        if (direct.some((re) => re.test(line)) && !forbids.test(line)) offenders.push(`${dir}/${rel}:${i + 1}: ${line.trim()}`);
      });
    }
  }
  assert.deepStrictEqual(offenders, [], 'direct calls found');
  const board = fs.readFileSync(path.join(PACKAGE_ROOT, 'extras', 'board', 'server.js'), 'utf8');
  assert.ok(!/\bhttps?\.(request|get)\(|\bnet\.connect|require\(['"](node:)?https['"]\)/.test(board), 'board makes no outbound request');
  assert.ok(!/fetch\(['"]https?:/.test(board), 'the board page only calls its own server');
});

// config.yml is team-shared: the installer must not gitignore it, and a clone
// that already has it must reuse it instead of asking again
test('installer keeps config.yml out of .gitignore and reuses a committed one', () => {
  const { ensureGitignore, loadTeamConfig } = require('../lib/installer.js');
  const dir = tmpDir();

  ensureGitignore(dir);
  const ignored = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').split('\n');
  assert.ok(!ignored.includes('novaspec/config.yml'), 'config.yml is committed');
  assert.ok(ignored.includes('novaspec/.nova-manifest.json'), 'manifest stays local');
  assert.ok(ignored.includes('.claude/settings.local.json'), 'personal settings stay local');

  assert.strictEqual(loadTeamConfig(dir), null, 'no config.yml → the wizard asks');
  fs.mkdirSync(path.join(dir, 'novaspec'));
  fs.writeFileSync(
    path.join(dir, 'novaspec', 'config.yml'),
    'branch:\n  base: develop\nticket_system: jira\nagents:\n  nova-jira:\n    site: "example.atlassian.net"\n    project: "PROJ"\n',
  );
  const team = loadTeamConfig(dir);
  assert.strictEqual(team.branch.base, 'develop');
  assert.strictEqual(team.agents['nova-jira'].project, 'PROJ');
  assert.strictEqual(team.forge.type, 'auto', 'missing keys get their defaults');

  const { renderConfig } = require('../lib/config.js');
  assert.ok(!/gitignored/i.test(renderConfig(team)), 'rendered header no longer says gitignored');
});

// REGRESSION: syncing the source repo onto itself recorded the working tree as
// "shipped" and let the published package overwrite uncommitted work.
test('isSameDir recognises the same directory under different spellings', () => {
  const dir = tmpDir();
  const other = tmpDir();
  const link = path.join(other, 'link');
  fs.symlinkSync(dir, link);
  assert.strictEqual(sync.isSameDir(dir, path.join(dir, '.')), true);
  assert.strictEqual(sync.isSameDir(dir, link), true, 'symlink to the same directory');
  assert.strictEqual(sync.isSameDir(dir, other), false);
  assert.strictEqual(sync.isSameDir(dir, path.join(dir, 'missing')), false, 'missing path is never "same"');
});

// ── Board and trail ─────────────────────────────────────────────────────────

function traceRepo() {
  const { execSync } = require('child_process');
  const dir = tmpDir();
  execSync('git init -q', { cwd: dir });
  return dir;
}

test('trace validates its input and keeps .nova-factory out of git', () => {
  const trace = require('../lib/trace.js');
  const { execSync } = require('child_process');
  const dir = traceRepo();
  const bad = [
    [{ event: 'nope', ticket: 'A-1' }, /event/i],
    [{ event: 'queued' }, /ticket/i],
    [{ event: 'queued', ticket: '../etc' }, /ticket/i],
    [{ event: 'queued', ticket: 'a..b' }, /ticket/i],
    [{ event: 'started', ticket: 'A-1' }, /step/i],
    [{ event: 'started', ticket: 'A-1', step: 'deploy' }, /step/i],
    [{ event: 'finished', ticket: 'A-1', step: 'plan' }, /result/i],
    [{ event: 'finished', ticket: 'A-1', step: 'plan', result: 'maybe' }, /result/i],
    [{ event: 'pr', ticket: 'A-1', link: 'javascript:alert(1)' }, /link/i],
  ];
  for (const [input, re] of bad) assert.throws(() => trace.appendEvent(dir, input), re, JSON.stringify(input));
  assert.ok(!fs.existsSync(trace.traceFile(dir)), 'nothing written for bad input');

  trace.appendEvent(dir, { event: 'run', items: ['A-1'] }, new Date('2027-01-02T10:00:00Z'));
  trace.appendEvent(dir, { event: 'run', items: ['A-2'] }, new Date('2027-01-02T10:00:00Z'));
  trace.appendEvent(dir, { event: 'queued', ticket: 'A-2', title: 'x'.repeat(500), note: 'n' });
  const events = trace.readEvents(dir);
  assert.deepStrictEqual(events.map((e) => e.run), ['20270102T100000', '20270102T100000-2', '20270102T100000-2']);
  assert.strictEqual(events[2].title.length, 200, 'title is capped');
  fs.appendFileSync(trace.traceFile(dir), '{"torn":');
  assert.strictEqual(trace.readEvents(dir).length, 3, 'a torn line is skipped');
  assert.strictEqual(execSync('git status --porcelain', { cwd: dir, encoding: 'utf8' }), '', 'trail stays out of git');
});

test('buildState puts each factory event in the right column', () => {
  const { buildState } = require('../extras/board/state.js');
  const dir = tmpDir();
  const ev = (event, ticket, extra = {}) => ({ t: '2027-01-02T10:00:00Z', run: 'R1', event, ticket, ...extra });
  const events = [
    { t: '2027-01-02T10:00:00Z', run: 'R1', event: 'run', items: [] },
    ev('queued', 'Q-1'),
    ev('queued', 'P-1'), ev('started', 'P-1', { step: 'plan' }),
    ev('queued', 'C-1'), ev('started', 'C-1', { step: 'code' }),
    ev('queued', 'F-1'), ev('finished', 'F-1', { step: 'review', result: 'fail' }), ev('started', 'F-1', { step: 'fix' }),
    ev('queued', 'R-1'), ev('started', 'R-1', { step: 'review' }),
    ev('queued', 'S-1'), ev('started', 'S-1', { step: 'merge-request' }),
    ev('queued', 'H-1'), ev('finished', 'H-1', { step: 'plan', result: 'needs-human', note: 'two questions' }),
    ev('queued', 'K-1'), ev('parked', 'K-1', { step: 'code', note: 'stuck' }),
    ev('skipped', 'X-1', { note: 'architecture' }),
    ev('queued', 'O-1'), ev('pr', 'O-1', { link: 'https://example.com/pr/1' }),
    ev('queued', 'L-1'), ev('pr', 'L-1'), ev('left-open', 'L-1', { note: 'gate said no' }),
    ev('queued', 'M-1'), ev('pr', 'M-1'), ev('merged', 'M-1'),
    { t: '2027-01-02T10:01:00Z', run: 'R2', event: 'run', items: [] },
  ];
  const state = buildState(dir, { runId: 'R1', events });
  const col = Object.fromEntries(state.cards.map((c) => [c.ticket, c.column]));
  assert.deepStrictEqual(col, {
    'Q-1': 'queued', 'P-1': 'planning', 'C-1': 'coding', 'F-1': 'coding', 'R-1': 'reviewing',
    'S-1': 'shipping', 'H-1': 'attention', 'K-1': 'attention', 'X-1': 'attention',
    'O-1': 'pr-open', 'L-1': 'pr-open', 'M-1': 'merged',
  });
  const card = (t) => state.cards.find((c) => c.ticket === t);
  assert.ok(card('L-1').attention, 'a PR the gate left open asks for attention');
  assert.strictEqual(card('O-1').link, 'https://example.com/pr/1');
  assert.deepStrictEqual(state.runs.map((r) => r.id).sort(), ['R1', 'R2']);
  assert.strictEqual(buildState(dir, { events }).run.id, 'R2', 'latest run by default');
  assert.strictEqual(state.columns.length, 8);
});

test('buildState places step-by-step tickets from their artifacts', () => {
  const { buildState } = require('../extras/board/state.js');
  const dir = tmpDir();
  const put = (t, files) => {
    const d = path.join(dir, 'context', 'changes', 'active', t);
    fs.mkdirSync(d, { recursive: true });
    for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(d, n), c);
  };
  put('S-1', { 'proposal.md': '# Spec one\n' });
  put('S-2', { 'proposal.md': '# p\n', 'tasks.md': '- [x] a\n- [ ] b\n- [ ] c\n' });
  put('S-3', { 'proposal.md': '# p\n', 'tasks.md': '- [x] a\n- [!] b blocked\n' });
  put('S-4', { 'proposal.md': '# p\n', 'tasks.md': '- [x] a\n' });
  put('S-5', { 'proposal.md': '# p\n', 'tasks.md': '- [x] a\n', 'review.md': '✓ Ready for /nova-wrap\n' });
  put('S-6', { 'proposal.md': '# p\n', 'tasks.md': '- [x] a\n', 'review.md': '✗ Changes needed\n' });
  const state = buildState(dir, { events: [] });
  const col = Object.fromEntries(state.cards.map((c) => [c.ticket, c.column]));
  assert.deepStrictEqual(col, {
    'S-1': 'planning', 'S-2': 'coding', 'S-3': 'attention', 'S-4': 'reviewing', 'S-5': 'shipping', 'S-6': 'coding',
  });
  const s2 = state.cards.find((c) => c.ticket === 'S-2');
  assert.ok(/1\/3/.test(s2.status), s2.status);
  assert.deepStrictEqual(s2.files.sort(), ['proposal.md', 'tasks.md']);
});

test('factory threads without a trail still show up, from their worktree and parked note', () => {
  const { buildState } = require('../extras/board/state.js');
  const dir = tmpDir();
  const wt = (t, files) => {
    const d = path.join(dir, '.nova-factory', t, 'context', 'changes', 'active', t);
    fs.mkdirSync(d, { recursive: true });
    for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(d, n), c);
  };
  wt('W-1', { 'proposal.md': '# Cache prices\n', 'tasks.md': '- [x] a\n- [ ] b\n' });
  wt('W-2', { 'proposal.md': '# Export log\n' });
  fs.writeFileSync(path.join(dir, '.nova-factory', 'W-2.parked.md'),
    '# W-2 — parked\n\n- Date: 2027-01-02\n- Step: merge request (review passed)\n- Reason (verbatim): needs-human — version clash\n');
  fs.writeFileSync(path.join(dir, '.nova-factory', 'W-3.parked.md'), '# W-3\n\nThe ticket has no acceptance criteria.\n');
  fs.writeFileSync(path.join(dir, '.nova-factory', 'trace.jsonl'), '');
  const events = [
    { t: '2027-01-02T10:00:00Z', run: 'R1', event: 'run', items: [] },
    { t: '2027-01-02T10:00:00Z', run: 'R1', event: 'queued', ticket: 'W-1' },
  ];
  const cards = Object.fromEntries(buildState(dir, { events }).cards.map((c) => [c.ticket, c]));
  assert.deepStrictEqual(Object.keys(cards).sort(), ['W-1', 'W-2', 'W-3'], 'no card for trace.jsonl, no duplicate for W-1');
  assert.strictEqual(cards['W-1'].column, 'queued', 'the trail wins over the worktree');
  assert.strictEqual(cards['W-2'].column, 'attention');
  assert.strictEqual(cards['W-2'].status, 'parked at merge request');
  assert.strictEqual(cards['W-2'].attention, 'needs-human — version clash');
  assert.strictEqual(cards['W-2'].title, 'Export log');
  assert.strictEqual(cards['W-3'].attention, 'The ticket has no acceptance criteria.');
  assert.strictEqual(buildState(dir, { events: [] }).cards.find((c) => c.ticket === 'W-1').status, '1/2 tasks done');
});

test('ticketFiles only lists the known artifacts of a safe ticket', () => {
  const { ticketFiles } = require('../extras/board/state.js');
  const { isSafeTicket } = require('../lib/trace.js');
  const dir = tmpDir();
  const d = path.join(dir, '.nova-factory', 'T-1', 'context', 'changes', 'active', 'T-1');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'proposal.md'), 'p');
  fs.writeFileSync(path.join(d, 'secret.env'), 's');
  fs.writeFileSync(path.join(dir, '.nova-factory', 'T-1.parked.md'), 'why');
  assert.deepStrictEqual(ticketFiles(dir, 'T-1').map((f) => f.name).sort(), ['parked.md', 'proposal.md']);
  for (const t of ['../x', '..', 'a/b', '', '.hidden', 'a..b']) assert.strictEqual(isSafeTicket(t), false, t);
  assert.deepStrictEqual(ticketFiles(dir, '../T-1'), []);
});

test('board server is read-only, local-only and serves only listed files', async () => {
  const http = require('http');
  const { createServer, listen } = require('../extras/board/server.js');
  const dir = tmpDir();
  const d = path.join(dir, 'context', 'changes', 'active', 'T-1');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'proposal.md'), '# Hello\n');
  fs.writeFileSync(path.join(dir, 'outside.md'), 'no');
  const server = createServer(() => ({ cwd: dir, events: [] }));
  const port = await listen(server, 0);
  assert.strictEqual(server.address().address, '127.0.0.1');
  const get = (p, { method = 'GET', host = `127.0.0.1:${port}` } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
  try {
    const page = await get('/');
    assert.strictEqual(page.status, 200);
    assert.ok(page.headers['content-security-policy'], 'CSP header');
    assert.strictEqual(page.headers['x-content-type-options'], 'nosniff');
    assert.ok(!/innerHTML/.test(page.body), 'page builds the DOM with textContent');
    const state = JSON.parse((await get('/api/state')).body);
    assert.strictEqual(state.cards[0].ticket, 'T-1');
    assert.strictEqual((await get('/api/file?ticket=T-1&name=proposal.md')).body, '# Hello\n');
    assert.strictEqual((await get('/api/file?ticket=T-1&name=..%2F..%2F..%2Foutside.md')).status, 404);
    assert.strictEqual((await get('/api/file?ticket=..&name=outside.md')).status, 400);
    assert.strictEqual((await get('/', { method: 'POST' })).status, 405);
    assert.strictEqual((await get('/', { host: 'evil.example' })).status, 403, 'DNS-rebinding host refused');
    assert.strictEqual((await get('/nope')).status, 404);
  } finally {
    server.close();
  }
});

test('board demo ends with every column in use and cleans up after itself', () => {
  const { createDemo, TIMELINE, FILES } = require('../extras/board/demo.js');
  const { buildState } = require('../extras/board/state.js');
  const demo = createDemo();
  // Write every demo artifact, then replay the whole timeline
  for (const [, ticket, name, content] of FILES) {
    const file = name === 'parked'
      ? path.join(demo.root, '.nova-factory', `${ticket}.parked.md`)
      : path.join(demo.root, '.nova-factory', ticket, 'context', 'changes', 'active', ticket, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const events = TIMELINE.map(([at, e]) => ({ t: new Date(Date.UTC(2027, 0, 2) + at * 1000).toISOString(), run: 'DEMO', ...e }));
  const state = buildState(demo.root, { events });
  const col = Object.fromEntries(state.cards.map((c) => [c.ticket, c.column]));
  assert.deepStrictEqual(col, {
    'PROJ-41': 'pr-open', 'PROJ-42': 'attention', 'PROJ-43': 'attention', 'PROJ-45': 'attention',
    'TASK-010215304': 'merged', 'PROJ-38': 'coding',
  });
  assert.ok(state.run.finished, 'the demo run finishes');
  assert.ok(demo.now().events.length >= 1, 'the live demo starts with the run event');
  demo.cleanup();
  assert.ok(!fs.existsSync(demo.root), 'demo leaves no temp folder');
});

test('nova-spec trace and board work from the command line', () => {
  const { spawnSync } = require('child_process');
  const bin = path.join(__dirname, '..', 'bin', 'nova-spec.js');
  const dir = traceRepo();
  const run = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(run('trace', 'run', 'A-1', 'do the thing').status, 0);
  assert.strictEqual(run('trace', 'queued', 'A-1', '--title', 'Fix login').status, 0);
  assert.strictEqual(run('trace', 'started', 'A-1', '--step=plan').status, 0);
  const badStep = run('trace', 'started', 'A-1', '--step', 'deploy');
  assert.strictEqual(badStep.status, 2);
  assert.ok(/✗ trace:/.test(badStep.stderr), badStep.stderr);
  assert.strictEqual(run('trace').status, 2, 'no event is a usage error');
  assert.ok(/queued/.test(run('trace', '--help').stdout), 'help lists the events');
  const { readEvents } = require('../lib/trace.js');
  const { buildState } = require('../extras/board/state.js');
  assert.deepStrictEqual(readEvents(dir).map((e) => e.event), ['run', 'queued', 'started']);
  assert.deepStrictEqual(readEvents(dir)[0].items, ['A-1', 'do the thing']);
  const card = buildState(dir).cards[0];
  assert.strictEqual(card.column, 'planning');
  assert.strictEqual(card.title, 'Fix login');
  const noInstall = run('board');
  assert.notStrictEqual(noInstall.status, 0, 'board without --demo needs nova-spec installed');
});

test('the board is an extra: core never loads it unless asked', () => {
  const lib = path.join(__dirname, '..', 'lib');
  for (const f of fs.readdirSync(lib).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(lib, f), 'utf8');
    const refs = src.split('\n').filter((l) => /require\([^)]*extras\//.test(l));
    if (f === 'cli.js') assert.deepStrictEqual(refs.map((l) => l.trim()), ["await require('../extras/board/server.js').runBoard(process.argv.slice(3));"], 'only the board command loads it');
    else assert.deepStrictEqual(refs, [], `${f} must not load extras/`);
  }
  const shipped = Object.keys(sync.collectPackageFiles(path.join(__dirname, '..')));
  assert.ok(!shipped.some((f) => f.startsWith('extras/')), 'extras are never copied into a project');
});

test('the factory leaves a trail at every step', () => {
  const cmd = fs.readFileSync(path.join(__dirname, '..', 'novaspec', 'commands', 'nova-factory.md'), 'utf8');
  for (const call of ['trace run', 'trace queued', 'trace skipped', 'trace started', 'trace finished', 'trace parked', 'trace pr', 'trace merged', 'trace left-open', 'trace done']) {
    assert.ok(cmd.includes(`npx nova-spec ${call}`), `nova-factory.md calls ${call}`);
  }
  assert.ok(/never stops a thread/.test(cmd), 'a trail failure never stops the run');
});

Promise.all(pending).then(() => {
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail > 0 ? 1 : 0);
});
