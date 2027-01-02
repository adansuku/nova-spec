'use strict';

// The factory's trail: what `npx nova-spec trace …` writes.
//
// `/nova-factory` calls it at every step of every thread. Each call appends one
// JSON line to .nova-factory/trace.jsonl in the main checkout. The flow never
// reads it back: it is there for people, and for the optional board in
// extras/board/. Deleting it loses history, nothing else.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const TRACE_DIR = '.nova-factory';
const TRACE_FILE = 'trace.jsonl';

// event → what it needs
const EVENTS = {
  run: 'a factory run starts (pass its items as arguments)',
  queued: 'a thread is waiting for a free slot (--title)',
  started: 'a step starts (--step)',
  finished: 'a step returns (--step, --result, --note)',
  parked: 'the thread stops for a person (--step, --note)',
  skipped: 'a ticket is left out of the run (--note)',
  pr: 'the PR / MR is open (--link)',
  merged: 'the merge gate merged it (--link)',
  'left-open': 'the merge gate left it open (--note, --link)',
  done: 'the run ends',
};
const STEPS = ['classify', 'setup', 'plan', 'code', 'review', 'fix', 'merge-request', 'merge'];
const RESULTS = ['ok', 'needs-human', 'pass', 'fail'];

// A ticket id becomes part of a path: keep it to one plain segment
const SAFE_TICKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isSafeTicket = (ticket) => typeof ticket === 'string' && SAFE_TICKET.test(ticket) && !ticket.includes('..');

const traceFile = (cwd) => path.join(cwd, TRACE_DIR, TRACE_FILE);

// ------------------------------------------------------------------ writing

// Keep .nova-factory/ out of `git status` without touching the team's
// .gitignore, as the factory itself does. Best effort.
function excludeFromGit(cwd) {
  try {
    const ignored = execFileSync('git', ['check-ignore', '-q', `${TRACE_DIR}/x`], { cwd, stdio: 'ignore' });
    void ignored;
    return;
  } catch (err) {
    if (err.status !== 1) return; // not a git repo, or git missing
  }
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim();
    const exclude = path.resolve(cwd, common, 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${TRACE_DIR}/\n`);
  } catch (_) {
    // carry on: the trail matters more than a clean git status
  }
}

// Reads the id of the run the next event belongs to: the last `run` event.
function currentRun(file) {
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n').reverse();
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event.event === 'run') return event.run;
    } catch (_) {
      // a torn line: skip it
    }
  }
  return null;
}

// → the event written. Throws with a message for the person on bad input.
function appendEvent(cwd, { event, ticket, step, result, note, link, title, items }, now = new Date()) {
  if (!EVENTS[event]) throw new Error(`Unknown event "${event}". One of: ${Object.keys(EVENTS).join(', ')}`);
  const needsTicket = !['run', 'done'].includes(event);
  if (needsTicket && !isSafeTicket(ticket)) throw new Error(`"${event}" needs a ticket id (letters, digits, . _ -)`);
  if (step !== undefined && !STEPS.includes(step)) throw new Error(`Unknown step "${step}". One of: ${STEPS.join(', ')}`);
  if (result !== undefined && !RESULTS.includes(result)) throw new Error(`Unknown result "${result}". One of: ${RESULTS.join(', ')}`);
  if (['started', 'finished', 'parked'].includes(event) && !step) throw new Error(`"${event}" needs --step`);
  if (event === 'finished' && !result) throw new Error('"finished" needs --result');
  if (link !== undefined && !/^https?:\/\//.test(link)) throw new Error('--link must be an http(s) URL');

  const file = traceFile(cwd);
  const fresh = !fs.existsSync(path.dirname(file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fresh) excludeFromGit(cwd);

  const t = now.toISOString();
  let run = currentRun(file) || 'unknown';
  if (event === 'run') {
    // Two runs started in the same second still get different ids
    const base = t.replace(/[-:.]/g, '').slice(0, 15);
    const taken = new Set(readEvents(cwd).filter((e) => e.event === 'run').map((e) => e.run));
    run = base;
    for (let n = 2; taken.has(run); n++) run = `${base}-${n}`;
  }
  const record = { t, run, event };
  if (ticket) record.ticket = ticket;
  if (step) record.step = step;
  if (result) record.result = result;
  if (title) record.title = String(title).slice(0, 200);
  if (note) record.note = String(note).slice(0, 2000);
  if (link) record.link = link;
  if (items && items.length) record.items = items.map(String).slice(0, 100);
  fs.appendFileSync(file, JSON.stringify(record) + '\n');
  return record;
}

// ------------------------------------------------------------------ reading

function readEvents(cwd) {
  const file = traceFile(cwd);
  if (!fs.existsSync(file)) return [];
  const events = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (event && typeof event.event === 'string' && typeof event.t === 'string') events.push(event);
    } catch (_) {
      // a torn or hand-edited line: skip it
    }
  }
  return events;
}

module.exports = { EVENTS, STEPS, RESULTS, TRACE_DIR, TRACE_FILE, appendEvent, readEvents, isSafeTicket, traceFile };
