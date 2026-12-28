'use strict';

const { execSync } = require('child_process');

// Only local git inspection lives here. PR/MR operations go through the
// nova-github / nova-gitlab agents (MCP), never through gh/glab or REST.

function classifyRemote(remote) {
  if (!remote) return null;
  if (/github\.com[:/]/i.test(remote)) return 'github';
  if (/gitlab[.-][\w.-]+[:/]|gitlab\.com[:/]/i.test(remote)) return 'gitlab';
  if (/bitbucket\.org[:/]/i.test(remote)) return 'bitbucket';
  return null;
}

function detectForge(cwd = process.cwd()) {
  // Try `origin` first (the common case).
  try {
    const remote = execSync('git remote get-url origin', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    const hit = classifyRemote(remote);
    if (hit) return hit;
  } catch (_) {
    // fall through to multi-remote scan
  }

  // Fallback: walk every remote URL. Useful for fork workflows where the
  // primary remote is named `upstream` or `gh` instead of `origin`.
  try {
    const lines = execSync('git remote -v', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .split('\n');
    for (const line of lines) {
      const m = line.match(/^\S+\s+(\S+)\s+\((fetch|push)\)$/);
      if (!m) continue;
      const hit = classifyRemote(m[1]);
      if (hit) return hit;
    }
  } catch (_) {
    /* not a git repo or git not available */
  }

  return null;
}

function reviewTerm(forge) {
  // GitHub uses "PR" / "Pull Request"; GitLab uses "MR" / "Merge Request".
  if (forge === 'gitlab') return 'MR';
  return 'PR';
}

module.exports = { classifyRemote, detectForge, reviewTerm };
