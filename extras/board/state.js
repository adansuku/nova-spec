'use strict';

// The board's view of the factory: the trail (lib/trace.js) plus the artifacts
// on disk → columns and cards. Pure apart from reading files, so the server,
// the demo and the tests share it.

const fs = require('fs');
const path = require('path');
const { TRACE_DIR, readEvents, isSafeTicket } = require('../../lib/trace.js');

const COLUMNS = [
  { key: 'queued', label: 'Queued' },
  { key: 'planning', label: 'Spec & plan' },
  { key: 'coding', label: 'Code' },
  { key: 'reviewing', label: 'Review' },
  { key: 'shipping', label: 'Opening PR / MR' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'pr-open', label: 'PR / MR open' },
  { key: 'merged', label: 'Merged' },
];
const STEP_COLUMN = {
  classify: 'queued',
  setup: 'queued',
  plan: 'planning',
  code: 'coding',
  fix: 'coding',
  review: 'reviewing',
  'merge-request': 'shipping',
  merge: 'shipping',
};

// Where a ticket's artifacts may be: the main checkout, or the thread's worktree.
function artifactDirs(cwd, ticket) {
  const roots = [cwd, path.join(cwd, TRACE_DIR, ticket)];
  const dirs = [];
  for (const root of roots) {
    for (const state of ['active', 'archive']) dirs.push(path.join(root, 'context', 'changes', state, ticket));
  }
  return dirs;
}

// The files a card can show, in reading order. The board serves these and
// nothing else.
function ticketFiles(cwd, ticket) {
  if (!isSafeTicket(ticket)) return [];
  const files = [];
  const parked = path.join(cwd, TRACE_DIR, `${ticket}.parked.md`);
  if (fs.existsSync(parked)) files.push({ name: 'parked.md', path: parked });
  for (const name of ['proposal.md', 'tasks.md', 'review.md']) {
    const found = artifactDirs(cwd, ticket).map((dir) => path.join(dir, name)).find((p) => fs.existsSync(p));
    if (found) files.push({ name, path: found });
  }
  return files;
}

// Where a step-by-step ticket is, from its artifacts (same table as /nova-status)
function inferFromArtifacts(dir) {
  const has = (name) => fs.existsSync(path.join(dir, name));
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  if (has('review.md')) {
    return read('review.md').includes('✓ Ready for /nova-wrap')
      ? { column: 'shipping', status: 'reviewed — next: /nova-wrap' }
      : { column: 'coding', status: 'review asked for changes' };
  }
  if (has('tasks.md')) {
    const tasks = read('tasks.md');
    const open = (tasks.match(/^\s*- \[ \]/gm) || []).length;
    const blocked = (tasks.match(/^\s*- \[!\]/gm) || []).length;
    if (blocked) return { column: 'attention', status: `${blocked} task${blocked > 1 ? 's' : ''} blocked` };
    const all = (tasks.match(/^\s*- \[[ x!]\]/gm) || []).length;
    return open ? { column: 'coding', status: `${all - open}/${all} tasks done` } : { column: 'reviewing', status: 'next: /nova-review' };
  }
  if (has('proposal.md')) return { column: 'planning', status: 'spec written — next: /nova-plan' };
  return { column: 'planning', status: 'started — next: /nova-spec' };
}

const firstLine = (file) => {
  try {
    const line = fs.readFileSync(file, 'utf8').split('\n').find((l) => /^#\s+\S/.test(l));
    return line ? line.replace(/^#\s+/, '').trim().slice(0, 120) : '';
  } catch (_) {
    return '';
  }
};

// One factory ticket's events → its card
function factoryCard(ticket, events) {
  const card = { ticket, title: '', source: 'factory', column: 'queued', status: 'queued', step: null, link: null, attention: null, events };
  let rounds = 0;
  for (const e of events) {
    if (e.title) card.title = e.title;
    switch (e.event) {
      case 'queued':
        card.column = 'queued';
        card.status = 'waiting for a free thread';
        break;
      case 'started':
        card.step = e.step;
        card.column = STEP_COLUMN[e.step] || card.column;
        if (e.step === 'fix') rounds += 1;
        card.status = e.step === 'fix' ? `fix round ${rounds}` : `${e.step} running`;
        card.attention = null;
        break;
      case 'finished':
        card.step = e.step;
        if (e.result === 'needs-human') {
          card.column = 'attention';
          card.status = `${e.step}: needs a person`;
          card.attention = e.note || 'needs a person';
        } else {
          card.status = `${e.step}: ${e.result === 'fail' ? 'changes requested' : 'done'}`;
        }
        break;
      case 'parked':
        card.column = 'attention';
        card.step = e.step;
        card.status = `parked at ${e.step}`;
        card.attention = e.note || 'parked';
        break;
      case 'skipped':
        card.column = 'attention';
        card.status = 'left out of the run';
        card.attention = e.note || 'left out';
        break;
      case 'pr':
        card.column = 'pr-open';
        card.status = 'waiting for a human review';
        card.link = e.link || card.link;
        card.attention = null;
        break;
      case 'left-open':
        card.column = 'pr-open';
        card.status = 'open, not merged';
        card.link = e.link || card.link;
        card.attention = e.note || 'not merged';
        break;
      case 'merged':
        card.column = 'merged';
        card.status = 'merged';
        card.link = e.link || card.link;
        card.attention = null;
        break;
      default:
        break;
    }
  }
  card.updated = events.length ? events[events.length - 1].t : null;
  card.started = events.length ? events[0].t : null;
  return card;
}

// A factory thread with no trail: parked note first, then its worktree's artifacts
function untracedFactoryCard(cwd, ticket) {
  const card = { ticket, title: '', source: 'factory', column: 'planning', status: 'no trail', step: null, link: null, attention: null, events: [] };
  const dirs = artifactDirs(cwd, ticket).filter((d) => fs.existsSync(d));
  const proposal = dirs.map((d) => path.join(d, 'proposal.md')).find((p) => fs.existsSync(p));
  if (proposal) card.title = firstLine(proposal);
  const parked = path.join(cwd, TRACE_DIR, `${ticket}.parked.md`);
  let stampFrom = dirs[0] || path.join(cwd, TRACE_DIR, ticket);
  if (fs.existsSync(parked)) {
    const lines = fs.readFileSync(parked, 'utf8').split('\n').map((l) => l.trim());
    const field = (re) => {
      const line = lines.find((l) => re.test(l));
      return line ? line.replace(re, '').trim() : '';
    };
    const step = field(/^[-*]\s*\**step\**\s*:\s*/i);
    const reason = field(/^[-*]\s*\**(reason|why)[^:]*:\s*/i) || lines.find((l) => l && !/^#|^[-*]\s*\**(date|step)/i.test(l)) || 'parked';
    card.column = 'attention';
    card.step = step || null;
    card.status = step ? `parked at ${step.split('(')[0].trim().slice(0, 40)}` : 'parked';
    card.attention = reason.slice(0, 300);
    stampFrom = parked;
  } else if (dirs.length) {
    const inferred = inferFromArtifacts(dirs[0]);
    card.column = inferred.column;
    card.status = inferred.status.replace(/ — next: .*/, '');
    if (inferred.column === 'attention') card.attention = inferred.status;
  } else {
    card.column = 'queued';
    card.status = 'worktree ready, no artifacts yet';
  }
  try {
    card.updated = card.started = fs.statSync(stampFrom).mtime.toISOString();
  } catch (_) {
    card.updated = card.started = null;
  }
  return card;
}

// → { runs, run, columns, cards }
// `events` defaults to the trail on disk; the demo passes its own.
function buildState(cwd, { runId, events = readEvents(cwd) } = {}) {
  const runs = [];
  for (const e of events) {
    if (e.event === 'run') runs.push({ id: e.run, started: e.t, items: e.items || [], finished: null });
    if (e.event === 'done') {
      const run = runs.find((r) => r.id === e.run);
      if (run) run.finished = e.t;
    }
  }
  const run = (runId && runs.find((r) => r.id === runId)) || runs[runs.length - 1] || null;

  const byTicket = new Map();
  if (run) {
    for (const e of events) {
      if (e.run !== run.id || !e.ticket || !isSafeTicket(e.ticket)) continue;
      if (!byTicket.has(e.ticket)) byTicket.set(e.ticket, []);
      byTicket.get(e.ticket).push(e);
    }
  }
  const cards = [...byTicket.entries()].map(([ticket, list]) => factoryCard(ticket, list));

  // Tickets someone is taking through the step-by-step flow in the main checkout
  const active = path.join(cwd, 'context', 'changes', 'active');
  if (fs.existsSync(active)) {
    for (const ticket of fs.readdirSync(active)) {
      const dir = path.join(active, ticket);
      if (!isSafeTicket(ticket) || byTicket.has(ticket) || !fs.statSync(dir).isDirectory()) continue;
      const { column, status } = inferFromArtifacts(dir);
      const stamp = fs.statSync(dir).mtime.toISOString();
      cards.push({
        ticket,
        title: firstLine(path.join(dir, 'proposal.md')),
        source: 'step-by-step',
        column,
        status,
        step: null,
        link: null,
        attention: column === 'attention' ? status : null,
        events: [],
        updated: stamp,
        started: stamp,
      });
    }
  }

  // Factory threads the trail doesn't cover (a run from before the trail existed,
  // or an older run): their worktree and parked note still say where they are
  const factoryDir = path.join(cwd, TRACE_DIR);
  if (fs.existsSync(factoryDir)) {
    const seen = new Set(cards.map((c) => c.ticket));
    for (const entry of fs.readdirSync(factoryDir, { withFileTypes: true })) {
      const ticket = entry.isDirectory() ? entry.name : entry.name.replace(/\.parked\.md$/, '');
      if (seen.has(ticket) || !isSafeTicket(ticket)) continue;
      if (!entry.isDirectory() && !entry.name.endsWith('.parked.md')) continue;
      seen.add(ticket);
      const card = untracedFactoryCard(cwd, ticket);
      if (card) cards.push(card);
    }
  }

  for (const card of cards) card.files = ticketFiles(cwd, card.ticket).map((f) => f.name);
  return { runs: runs.map(({ id, started, finished, items }) => ({ id, started, finished, count: items.length })), run, columns: COLUMNS, cards };
}

module.exports = { COLUMNS, buildState, ticketFiles };
