'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { writeAtomic } = require('./sync.js');

// Installs made before 1.1 gitignored novaspec/config.yml because it held API
// tokens. Every integration runs through MCP now, so the file holds none and
// the team can commit it. This removes the line nova-spec itself added, and
// only when the file really is clean.
const BLOCK_START = '# nova-spec (local)';
const BLOCK_END = '# /nova-spec';
const IGNORE_LINE = 'novaspec/config.yml';
const LEGACY_HEADER = '# This file is gitignored — do not push it to the repo.';
const SHARED_HEADER = '# Commit this file: the whole team shares it.';

const SECRET_KEY = /token|secret|passw(or)?d|api[_-]?key|credential|email/i;
// GitHub, GitLab, Atlassian and Slack token prefixes
const SECRET_VALUE = /^(ghp_|gho_|github_pat_|glpat-|ATATT|xox[abp]-)/;

// Dotted paths of every value that must not reach a shared repo.
function findSecrets(value, trail = []) {
  if (value === null || value === undefined) return [];
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => findSecrets(child, [...trail, key]));
  }
  const text = String(value).trim();
  if (!text) return [];
  const key = trail[trail.length - 1] || '';
  return SECRET_KEY.test(key) || SECRET_VALUE.test(text) ? [trail.join('.')] : [];
}

// A config line that is safe to print: the value of a secret-looking key is hidden.
function maskSecretLine(line) {
  const match = /^(\s*(?:-\s*)?)([\w.-]+)(\s*:\s*)(\S.*)$/.exec(line);
  if (!match) return line;
  const [, indent, key, colon, value] = match;
  const bare = value.replace(/^["']|["']$/g, '');
  return SECRET_KEY.test(key) || SECRET_VALUE.test(bare) ? `${indent}${key}${colon}••••` : line;
}

// → { status: 'shared' | 'secrets' | 'unchanged', secrets: [] }
function shareConfig(destDir) {
  const unchanged = { status: 'unchanged', secrets: [] };
  const gitignorePath = path.join(destDir, '.gitignore');
  const configPath = path.join(destDir, 'novaspec', 'config.yml');
  if (!fs.existsSync(gitignorePath) || !fs.existsSync(configPath)) return unchanged;

  const lines = fs.readFileSync(gitignorePath, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.trim() === BLOCK_START);
  if (start === -1) return unchanged;
  let end = lines.findIndex((line, i) => i > start && line.trim() === BLOCK_END);
  if (end === -1) end = lines.length;
  // A line the team wrote elsewhere in .gitignore is their decision: leave it.
  const target = lines.findIndex((line, i) => i > start && i < end && line.trim() === IGNORE_LINE);
  if (target === -1) return unchanged;

  const configText = fs.readFileSync(configPath, 'utf8');
  let parsed;
  try {
    parsed = yaml.load(configText) || {};
  } catch (_) {
    return unchanged; // can't read it, can't vouch for it
  }
  const secrets = findSecrets(parsed);
  if (secrets.length) return { status: 'secrets', secrets };

  lines.splice(target, 1);
  writeAtomic(gitignorePath, lines.join('\n'));
  if (configText.includes(LEGACY_HEADER)) {
    writeAtomic(configPath, configText.replace(LEGACY_HEADER, SHARED_HEADER));
  }
  return { status: 'shared', secrets: [] };
}

module.exports = { shareConfig, findSecrets, maskSecretLine };
