'use strict';

// `nova-spec board --demo`: a made-up factory run that plays out in about a
// minute and a half and then starts again, so the board can be judged before
// running the factory for real. Its artifacts live in a temp folder that is
// removed on exit.

const fs = require('fs');
const os = require('os');
const path = require('path');

const LOOP = 110; // seconds

const TITLES = {
  'PROJ-41': 'Add retry with backoff to the uploader',
  'PROJ-42': 'Let admins export the audit log',
  'PROJ-43': 'Cache the pricing table for 10 minutes',
  'PROJ-45': 'Move sessions from cookies to a token service',
  'TASK-010215304': "Rename the uploader's timeout option to timeout_ms",
};

// [seconds, event]
const TIMELINE = [
  [0, { event: 'run', items: Object.keys(TITLES) }],
  [1, { event: 'skipped', ticket: 'PROJ-45', title: TITLES['PROJ-45'], note: 'architecture ticket — needs a documented decision; run /nova-start by hand' }],
  [2, { event: 'started', ticket: 'PROJ-41', step: 'plan', title: TITLES['PROJ-41'] }],
  [2, { event: 'started', ticket: 'PROJ-42', step: 'plan', title: TITLES['PROJ-42'] }],
  [2, { event: 'started', ticket: 'PROJ-43', step: 'plan', title: TITLES['PROJ-43'] }],
  [2, { event: 'queued', ticket: 'TASK-010215304', title: TITLES['TASK-010215304'] }],
  [10, { event: 'finished', ticket: 'PROJ-42', step: 'plan', result: 'needs-human', note: '2 open questions: which roles count as admin; CSV or JSON' }],
  [10, { event: 'parked', ticket: 'PROJ-42', step: 'plan', note: '2 open questions: which roles count as admin; CSV or JSON' }],
  [10, { event: 'started', ticket: 'TASK-010215304', step: 'plan' }],
  [12, { event: 'finished', ticket: 'PROJ-41', step: 'plan', result: 'ok', note: '4 tasks' }],
  [12, { event: 'started', ticket: 'PROJ-41', step: 'code' }],
  [14, { event: 'finished', ticket: 'PROJ-43', step: 'plan', result: 'ok', note: '3 tasks' }],
  [14, { event: 'started', ticket: 'PROJ-43', step: 'code' }],
  [22, { event: 'finished', ticket: 'TASK-010215304', step: 'plan', result: 'ok', note: '2 tasks' }],
  [22, { event: 'started', ticket: 'TASK-010215304', step: 'code' }],
  [30, { event: 'finished', ticket: 'PROJ-41', step: 'code', result: 'ok', note: '4/4 tasks, tests pass' }],
  [30, { event: 'started', ticket: 'PROJ-41', step: 'review' }],
  [34, { event: 'finished', ticket: 'PROJ-43', step: 'code', result: 'ok', note: '3/3 tasks, tests pass' }],
  [34, { event: 'started', ticket: 'PROJ-43', step: 'review' }],
  [38, { event: 'finished', ticket: 'TASK-010215304', step: 'code', result: 'ok', note: '2/2 tasks' }],
  [38, { event: 'started', ticket: 'TASK-010215304', step: 'review' }],
  [40, { event: 'finished', ticket: 'PROJ-41', step: 'review', result: 'pass' }],
  [40, { event: 'started', ticket: 'PROJ-41', step: 'merge-request' }],
  [42, { event: 'finished', ticket: 'PROJ-43', step: 'review', result: 'fail', note: 'cache key ignores the currency' }],
  [42, { event: 'started', ticket: 'PROJ-43', step: 'fix' }],
  [46, { event: 'finished', ticket: 'TASK-010215304', step: 'review', result: 'fail', note: 'README still mentions timeout' }],
  [46, { event: 'started', ticket: 'TASK-010215304', step: 'fix' }],
  [48, { event: 'finished', ticket: 'PROJ-41', step: 'merge-request', result: 'ok' }],
  [48, { event: 'pr', ticket: 'PROJ-41', link: 'https://github.com/example/app/pull/41' }],
  [52, { event: 'finished', ticket: 'PROJ-43', step: 'fix', result: 'ok' }],
  [52, { event: 'started', ticket: 'PROJ-43', step: 'review' }],
  [56, { event: 'finished', ticket: 'TASK-010215304', step: 'fix', result: 'ok' }],
  [56, { event: 'started', ticket: 'TASK-010215304', step: 'review' }],
  [60, { event: 'finished', ticket: 'PROJ-43', step: 'review', result: 'fail', note: 'still no test for the expiry' }],
  [60, { event: 'parked', ticket: 'PROJ-43', step: 'review', note: 'review still blocking after 1 fix round: still no test for the expiry' }],
  [64, { event: 'finished', ticket: 'TASK-010215304', step: 'review', result: 'pass' }],
  [64, { event: 'started', ticket: 'TASK-010215304', step: 'merge-request' }],
  [70, { event: 'finished', ticket: 'TASK-010215304', step: 'merge-request', result: 'ok' }],
  [70, { event: 'pr', ticket: 'TASK-010215304', link: 'https://github.com/example/app/pull/44' }],
  [70, { event: 'started', ticket: 'TASK-010215304', step: 'merge' }],
  [78, { event: 'merged', ticket: 'TASK-010215304', link: 'https://github.com/example/app/pull/44' }],
  [80, { event: 'done' }],
];

// [seconds, ticket, file, content] — written when the run gets there
const FILES = [
  [10, 'PROJ-42', 'parked', '# PROJ-42 parked at plan\n\nThe planner stopped: the ticket leaves two decisions open.\n\n1. Which roles count as "admin" for the export?\n2. CSV or JSON?\n\nAnswer in the ticket and run `/nova-factory PROJ-42` again.\n'],
  [12, 'PROJ-41', 'proposal.md', '# Add retry with backoff to the uploader\n\n## What\nRetry failed uploads up to 3 times with exponential backoff (1s, 2s, 4s).\n\n## Acceptance criteria\n- A 5xx or a network error is retried\n- A 4xx is not retried\n- The last error is reported to the caller\n'],
  [12, 'PROJ-41', 'tasks.md', '# Tasks\n\n- [ ] 1. Add a retry helper with backoff\n- [ ] 2. Use it in Uploader.send\n- [ ] 3. Tests for 5xx, network error and 4xx\n- [ ] 4. Document the new option\n'],
  [30, 'PROJ-41', 'tasks.md', '# Tasks\n\n- [x] 1. Add a retry helper with backoff\n- [x] 2. Use it in Uploader.send\n- [x] 3. Tests for 5xx, network error and 4xx\n- [x] 4. Document the new option\n'],
  [40, 'PROJ-41', 'review.md', '# Review — PROJ-41\n\nSpec: covered. Conventions: ok. Tests: 12 passed.\n\n✓ Ready for /nova-wrap\n'],
  [14, 'PROJ-43', 'proposal.md', '# Cache the pricing table for 10 minutes\n\n## Acceptance criteria\n- Prices are read from the cache when fresh\n- The cache expires after 10 minutes\n'],
  [42, 'PROJ-43', 'review.md', '# Review — PROJ-43\n\n✗ Needs fixes\n\n- The cache key ignores the currency: EUR and USD share one entry.\n'],
  [60, 'PROJ-43', 'review.md', '# Review — PROJ-43 (round 1)\n\n✗ Needs fixes\n\n- Still no test for the 10-minute expiry.\n'],
  [60, 'PROJ-43', 'parked', '# PROJ-43 parked at review\n\nThe review still finds a blocker after the 1 fix round allowed (factory.fix_rounds).\n\n- Still no test for the 10-minute expiry.\n'],
  [22, 'TASK-010215304', 'proposal.md', "# Rename the uploader's timeout option to timeout_ms\n\nTask without a ticket.\n"],
  [64, 'TASK-010215304', 'review.md', '# Review — TASK-010215304 (round 1)\n\n✓ Ready for /nova-wrap\n'],
];

function createDemo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-board-demo-'));
  // A ticket someone is taking through the step-by-step flow meanwhile
  const manual = path.join(root, 'context', 'changes', 'active', 'PROJ-38');
  fs.mkdirSync(manual, { recursive: true });
  fs.writeFileSync(path.join(manual, 'proposal.md'), '# Show the upload progress in the status bar\n');
  fs.writeFileSync(path.join(manual, 'tasks.md'), '# Tasks\n\n- [x] 1. Progress events\n- [x] 2. Status bar item\n- [x] 3. Hide it when idle\n- [ ] 4. Tests\n- [ ] 5. Docs\n');

  let loopStart = Date.now();
  let written = -1;

  const write = (ticket, name, content) => {
    const file = name === 'parked'
      ? path.join(root, '.nova-factory', `${ticket}.parked.md`)
      : path.join(root, '.nova-factory', ticket, 'context', 'changes', 'active', ticket, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };

  // → { cwd, events } for the current moment of the loop
  function now() {
    let elapsed = (Date.now() - loopStart) / 1000;
    if (elapsed > LOOP) {
      loopStart = Date.now();
      elapsed = 0;
      written = -1;
      fs.rmSync(path.join(root, '.nova-factory'), { recursive: true, force: true });
    }
    for (const [at, ticket, name, content] of FILES) {
      if (at <= elapsed && at > written) write(ticket, name, content);
    }
    written = elapsed;
    const events = [];
    const run = new Date(loopStart).toISOString().replace(/[-:.]/g, '').slice(0, 15);
    for (const [at, event] of TIMELINE) {
      if (at > elapsed) break;
      events.push({ t: new Date(loopStart + at * 1000).toISOString(), run, ...event });
    }
    return { cwd: root, events };
  }

  const cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  return { now, cleanup, root, LOOP };
}

module.exports = { createDemo, TIMELINE, FILES, LOOP };
