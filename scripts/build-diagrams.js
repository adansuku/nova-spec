#!/usr/bin/env node
'use strict';

// Draws the two diagrams of the docs as standalone SVG files:
//   docs/public/diagrams/nova-spec-flow.svg   the step-by-step flow
//   docs/public/diagrams/nova-factory.svg     the factory on top of that flow
//
// Run: npm run docs:diagrams
// The files are committed; test/smoke.test.js fails when they are out of date.
//
// A diagram is lanes (numbered horizontal bands), cards placed on a six-column
// grid, edges (rounded polylines between grid points) and pills (labels on edges).
// Text is monospace so its width can be estimated without measuring.

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'docs', 'public', 'diagrams');

const COLORS = {
  you: '#8c96ad',
  cloud: '#e0b341',
  agent: '#4fd1a1',
  policy: '#f0708c',
  tool: '#f29a4a',
  conf: '#9a8cf5',
  sum: '#4cc3f0',
  cmd: '#a9bd6a',
};
const GREEN = COLORS.agent;
const PURPLE = COLORS.conf;
const RED = COLORS.policy;
const MARKER = { [GREEN]: 'g', [PURPLE]: 'p', [RED]: 'r' };

const CARD_W = 220;
const CARD_H = 64;
const COL = { 1: 80, 2: 340, 3: 600, 4: 860, 5: 1120, 6: 1380 }; // left edge of each column
const WIDTH = 1700;
const CHAR = 6.05; // width of one character at 10px

const STYLE = `
text { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
.ct { fill: #e8ecf7; font-weight: 600; }
.cs { fill: #8f9ab6; font-size: 10.5px; }
.pl { font-size: 10px; font-weight: 500; }
.lh { fill: #c5cee4; font-size: 12px; }
.lg { fill: #e8ecf7; font-size: 13px; font-weight: 600; }
.ll { fill: #8f9ab6; font-size: 10px; }
`.trim();

const esc = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (value) => Number(value.toFixed(1));

function icon(kind, x, y, col) {
  const cx = x + 13;
  const cy = y + 13;
  const st = `fill="none" stroke="${col}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"`;
  const shapes = {
    you: `<circle cx="${cx}" cy="${cy - 3}" r="3.2" ${st}/><path d="M${cx - 6},${cy + 7} Q${cx},${cy - 1} ${cx + 6},${cy + 7}" ${st}/>`,
    cloud: `<path d="M${cx - 6},${cy + 5} H${cx + 5} A4,4 0 0 0 ${cx + 4},${cy - 3} A5,5 0 0 0 ${cx - 5},${cy - 2} A3.6,3.6 0 0 0 ${cx - 6},${cy + 5} Z" ${st}/>`,
    agent: `<path d="M${cx},${cy - 7} L${cx + 7},${cy} L${cx},${cy + 7} L${cx - 7},${cy} Z" ${st}/><circle cx="${cx}" cy="${cy}" r="1.6" fill="${col}"/>`,
    policy: `<path d="M${cx},${cy - 7} L${cx + 6},${cy - 4} V${cy + 1} Q${cx + 6},${cy + 5} ${cx},${cy + 8} Q${cx - 6},${cy + 5} ${cx - 6},${cy + 1} V${cy - 4} Z" ${st}/>`,
    tool: `<path d="M${cx - 6},${cy - 5} H${cx + 6} V${cy + 5} H${cx - 6} Z M${cx - 6},${cy - 1} H${cx + 6}" ${st}/>`,
    conf: `<path d="M${cx - 7},${cy - 4} H${cx + 7} M${cx - 7},${cy + 4} H${cx + 7}" ${st}/><circle cx="${cx - 2}" cy="${cy - 4}" r="2.2" fill="#0d1328" stroke="${col}" stroke-width="1.6"/><circle cx="${cx + 3}" cy="${cy + 4}" r="2.2" fill="#0d1328" stroke="${col}" stroke-width="1.6"/>`,
    sum: `<path d="M${cx - 6},${cy - 5} H${cx + 6} M${cx - 6},${cy} H${cx + 6} M${cx - 6},${cy + 5} H${cx + 2}" ${st}/>`,
    cmd: `<path d="M${cx - 3},${cy - 5} L${cx - 8},${cy} L${cx - 3},${cy + 5} M${cx + 3},${cy - 5} L${cx + 8},${cy} L${cx + 3},${cy + 5}" ${st}/>`,
  };
  return `<rect x="${x}" y="${y}" width="26" height="26" rx="7" fill="${col}" fill-opacity=".18"/>${shapes[kind]}`;
}

// A polyline with rounded corners
function rounded(points, radius = 9) {
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x1, y1] = points[i];
    const toward = ([bx, by]) => {
      const dx = bx - x1;
      const dy = by - y1;
      const length = Math.hypot(dx, dy) || 1;
      const k = Math.min(radius, length / 2) / length;
      return [n(x1 + dx * k), n(y1 + dy * k)];
    };
    const [ax, ay] = toward(points[i - 1]);
    const [bx, by] = toward(points[i + 1]);
    d += ` L${ax},${ay} Q${x1},${y1} ${bx},${by}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0]},${last[1]}`;
}

// → the SVG text of one diagram
function draw({ title, description, lanes, legendKinds, legendLines, legendTag, build }) {
  const mid = {}; // vertical centre of the cards of each lane
  lanes.forEach((lane, i) => (mid[i + 1] = lane.mid || lane.y + 84));
  const counts = Object.fromEntries(Object.keys(COLORS).map((kind) => [kind, 0]));
  const edges = [];
  const cards = [];
  const pills = [];

  const api = {
    mid,
    top: (lane) => mid[lane] - CARD_H / 2,
    bottom: (lane) => mid[lane] + CARD_H / 2,
    card(kind, column, lane, name, sub, tag) {
      if (name.length > 20 || sub.length > 26) throw new Error(`Card text too long: "${name}" / "${sub}"`);
      counts[kind] += 1;
      const col = COLORS[kind];
      const x = COL[column];
      const y = mid[lane] - CARD_H / 2;
      let s = `<rect x="${x}" y="${y}" width="${CARD_W}" height="${CARD_H}" rx="10" fill="#0d1328"/>`;
      s += `<rect x="${x}" y="${y}" width="${CARD_W}" height="${CARD_H}" rx="10" fill="${col}" fill-opacity=".12" stroke="${col}" stroke-width="1.5"/>`;
      s += icon(kind, x + 12, y + 19, col);
      s += `<text class="ct" x="${x + 48}" y="${y + 28}" font-size="13.5">${esc(name)}</text>`;
      s += `<text class="cs" x="${x + 48}" y="${y + 46}">${esc(sub)}</text>`;
      if (tag) {
        const tw = n(tag.length * 5.8 + 14);
        s += `<rect x="${n(x + CARD_W - tw - 8)}" y="${y + CARD_H - 9}" width="${tw}" height="17" rx="8.5" fill="#0d1328" stroke="${col}" stroke-width="1"/>`;
        s += `<text class="pl" x="${n(x + CARD_W - 8 - tw / 2)}" y="${y + CARD_H + 3}" text-anchor="middle" fill="${col}">${esc(tag)}</text>`;
      }
      cards.push(s);
    },
    edge(points, col, { dashed = false, arrow = true, dot = true } = {}) {
      const dash = dashed ? ' stroke-dasharray="6 5"' : '';
      const end = arrow ? ` marker-end="url(#a-${MARKER[col]})"` : '';
      let s = `<path d="${rounded(points)}" fill="none" stroke="${col}" stroke-width="2"${dash}${end} stroke-linecap="round"/>`;
      if (dot) s += `<circle cx="${points[0][0]}" cy="${points[0][1]}" r="3.2" fill="${col}"/>`;
      edges.push(s);
    },
    pill(cx, cy, text, col) {
      const w = n(text.length * CHAR + 18);
      pills.push(
        `<rect x="${n(cx - w / 2)}" y="${cy - 9}" width="${w}" height="18" rx="9" fill="#0a0f22" stroke="${col}" stroke-opacity=".7" stroke-width="1"/>` +
          `<text class="pl" x="${cx}" y="${cy + 3.5}" text-anchor="middle" fill="${col}">${esc(text)}</text>`
      );
    },
  };
  build(api);

  const lastLane = lanes[lanes.length - 1];
  const legendY = lastLane.y + lastLane.h + 30;
  const height = legendY + 64;
  const out = [];

  out.push(`<title>${esc(title)}</title>`, `<desc>${esc(description)}</desc>`, `<style>${STYLE}</style>`, '<defs>');
  out.push('<pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#1b2442"/></pattern>');
  for (const [key, col] of [['g', GREEN], ['p', PURPLE], ['r', RED]]) {
    out.push(`<marker id="a-${key}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0,0.5 L9.5,5 L0,9.5 z" fill="${col}"/></marker>`);
  }
  out.push('</defs>');
  out.push(`<rect x="0" y="30" width="${WIDTH}" height="${height - 30}" rx="18" fill="#0a0f22"/>`);
  out.push(`<rect x="0" y="30" width="${WIDTH}" height="${height - 30}" rx="18" fill="url(#dots)"/>`);
  for (const lane of lanes) {
    out.push(`<rect x="60" y="${lane.y}" width="1560" height="${lane.h}" rx="14" fill="#0c1226" fill-opacity=".7" stroke="#28324f" stroke-width="1.2"/>`);
    out.push(`<text class="lh" x="84" y="${lane.y + 28}">${esc(lane.label)}</text>`);
  }
  out.push(...edges, ...cards, ...pills);

  // Legend: the kinds of card with how many there are, then the kinds of line
  out.push(`<text class="lg" x="84" y="${legendY}">Legend</text>`);
  let lx = 84;
  for (const [kind, name] of legendKinds) {
    if (!counts[kind]) continue;
    const col = COLORS[kind];
    const tw = n(name.length * CHAR);
    out.push(`<rect x="${n(lx)}" y="${legendY + 16}" width="22" height="13" rx="4" fill="${col}" fill-opacity=".14" stroke="${col}" stroke-width="1.4"/>`);
    out.push(`<text class="ll" x="${n(lx + 30)}" y="${legendY + 27}">${esc(name)}</text>`);
    out.push(`<rect x="${n(lx + 36 + tw)}" y="${legendY + 14}" width="20" height="17" rx="8.5" fill="#141b33" stroke="#28324f"/>`);
    out.push(`<text class="ll" x="${n(lx + 46 + tw)}" y="${legendY + 26.5}" text-anchor="middle">${counts[kind]}</text>`);
    lx += 36 + tw + 20 + 22;
  }
  if (lx > 1620) throw new Error(`Legend of "${title}" is too wide (${lx})`);
  const ly = legendY + 50;
  let x = 84;
  for (const [col, dashed, text] of legendLines) {
    const dash = dashed ? ' stroke-dasharray="6 5"' : '';
    out.push(`<path d="M${n(x)},${ly - 4} H${n(x + 34)}" stroke="${col}" stroke-width="2"${dash}/>`);
    out.push(`<text class="ll" x="${n(x + 42)}" y="${ly}">${esc(text)}</text>`);
    x += 42 + text.length * CHAR + 28;
  }
  if (legendTag) {
    const [tag, text] = legendTag;
    const tw = n(tag.length * 5.8 + 14);
    out.push(`<rect x="${n(x)}" y="${ly - 13}" width="${tw}" height="17" rx="8.5" fill="#0d1328" stroke="${COLORS.cmd}" stroke-width="1"/>`);
    out.push(`<text class="pl" x="${n(x + tw / 2)}" y="${ly - 1}" text-anchor="middle" fill="${COLORS.cmd}">${esc(tag)}</text>`);
    out.push(`<text class="ll" x="${n(x + tw + 8)}" y="${ly}">${esc(text)}</text>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 30 ${WIDTH} ${height - 30}" role="img">\n${out.join('\n')}\n</svg>\n`;
}

const KINDS = [
  ['you', 'You'],
  ['cloud', 'Cloud service'],
  ['agent', 'Orchestrator and agents'],
  ['policy', 'Check or review'],
  ['tool', 'Tool action'],
  ['conf', 'Configuration'],
  ['sum', 'Result or memory'],
  ['cmd', 'Command'],
];

// ---------------------------------------------------------------- the flow
const flow = {
  file: 'nova-spec-flow.svg',
  title: 'The nova-spec flow',
  description:
    'One path in three lanes. You start from a ticket, read from your work tracker through MCP, or from a description of the task. ' +
    'Six commands follow in order: nova-start, nova-spec, nova-plan, nova-build, nova-review and nova-wrap. You approve the spec and confirm the wrap. ' +
    'nova-wrap opens the pull or merge request and updates the project memory in context/, which the next ticket starts from. ' +
    'If the reviewer asks for changes, nova-rework applies them and the change goes through review and wrap again.',
  lanes: [
    { y: 60, h: 140, label: '01 / Around the flow · you, your work tracker, GitHub or GitLab' },
    { y: 220, h: 140, label: '02 / The flow' },
    { y: 380, h: 140, label: '03 / Memory' },
  ],
  legendKinds: KINDS,
  legendLines: [
    [GREEN, false, 'main path'],
    [PURPLE, true, 'read through MCP, memory or another review'],
    [RED, true, 'changes requested'],
  ],
  legendTag: ['you approve', 'where the flow waits for you'],
  build({ mid, top, bottom, card, edge, pill }) {
    // ticket or task → /nova-start; the tracker is read through MCP
    edge([[190, bottom(1)], [190, 210], [44, 210], [44, mid[2]], [80, mid[2]]], GREEN);
    pill(118, 210, 'ticket or task', GREEN);
    edge([[450, bottom(1)], [450, 210], [260, 210], [260, top(2)]], PURPLE, { dashed: true });
    pill(360, 210, 'read through MCP', PURPLE);
    // the six steps
    for (const [gx, label] of [[320, 'ticket'], [580, 'spec'], [840, 'plan'], [1100, 'done'], [1360, 'approved']]) {
      edge([[gx - 20, mid[2]], [gx + 20, mid[2]]], GREEN);
      pill(gx, mid[2] - 22, label, GREEN);
    }
    // /nova-wrap → PR / MR → you
    edge([[1450, top(2)], [1450, 210], [1270, 210], [1270, bottom(1)]], GREEN);
    pill(1362, 210, 'push + open PR / MR', GREEN);
    edge([[1340, mid[1]], [1380, mid[1]]], GREEN);
    pill(1360, mid[1] - 22, 'review', GREEN);
    // changes requested → /nova-rework → review again
    edge([[1490, top(1)], [1490, 84], [970, 84], [970, top(1)]], RED, { dashed: true });
    pill(1230, 84, 'changes requested', RED);
    edge([[1010, bottom(1)], [1010, 210], [1190, 210], [1190, top(2)]], PURPLE, { dashed: true });
    pill(1100, 210, 'review again', PURPLE);
    // memory: loaded at the start, updated at the end, there for the next ticket
    edge([[230, top(3)], [230, bottom(2)]], PURPLE, { dashed: true });
    pill(230, 370, 'loads context', PURPLE);
    edge([[1450, bottom(2)], [1450, top(3)]], PURPLE, { dashed: true });
    pill(1450, 370, 'updates memory', PURPLE);
    edge([[1380, mid[3]], [300, mid[3]]], PURPLE, { dashed: true });
    pill(840, mid[3], 'the next ticket starts from here', PURPLE);

    card('you', 1, 1, 'Ticket or task', 'PROJ-42 or "what to do"');
    card('cloud', 2, 1, 'Work tracker', 'Jira, Linear, Trello…');
    card('cmd', 4, 1, '/nova-rework', 'fixes from the PR feedback');
    card('cloud', 5, 1, 'PR / MR open', 'GitHub or GitLab');
    card('you', 6, 1, 'You review it', 'approve and merge');
    card('cmd', 1, 2, '/nova-start', 'classify, branch, context');
    card('cmd', 2, 2, '/nova-spec', 'proposal.md, closed', 'you approve');
    card('cmd', 3, 2, '/nova-plan', 'tasks.md');
    card('cmd', 4, 2, '/nova-build', 'task by task');
    card('policy', 5, 2, '/nova-review', 'spec, conventions, tests');
    card('cmd', 6, 2, '/nova-wrap', 'memory, commit, PR / MR', 'you confirm');
    card('sum', 1, 3, 'context/', 'stack, services, decisions');
    card('sum', 6, 3, 'Memory updated', 'decisions, services, spec');
  },
};

// ------------------------------------------------------------- the factory
const factory = {
  file: 'nova-factory.svg',
  title: 'nova-factory on top of nova-spec: what is new and what was already there',
  description:
    'One path in five lanes. You give a list of tickets or of tasks without a ticket. The nova-factory command reads it, checks the tickets ' +
    'in the work tracker through its MCP server and classifies them. The orchestrator spreads them over a pool of threads, one per ticket. ' +
    'Each thread goes through the nova-spec flow that already existed, from nova-start to nova-wrap, with one agent per step. ' +
    'If the review rejects the change, the coder fixes it while fix rounds are left. A thread ends ready, with its pull or merge request open, ' +
    'or parked for a person. By default no agent merges: you read the report and decide. With factory.auto_merge on, a merge gate merges it into the base branch when its checks pass.',
  lanes: [
    { y: 60, h: 140, label: '01 / You, your work tracker and GitHub or GitLab' },
    { y: 220, h: 140, label: '02 / The /nova-factory command · new' },
    { y: 380, h: 140, label: '03 / Orchestrator · new' },
    { y: 540, h: 166, mid: 644, label: '04 / nova-spec flow · already there · in the factory, one agent per step' },
    { y: 726, h: 140, label: '05 / Fixes · new' },
  ],
  legendKinds: KINDS,
  legendLines: [
    [GREEN, false, 'main path'],
    [PURPLE, true, 'read through MCP, configuration or another review'],
    [RED, true, 'doubt or rejection'],
  ],
  legendTag: ['Planner', 'who does that step in the factory'],
  build({ mid, top, bottom, card, edge, pill }) {
    // the list goes in
    edge([[190, bottom(1)], [190, 210], [44, 210], [44, mid[2]], [80, mid[2]]], GREEN);
    pill(120, 210, 'work', GREEN);
    edge([[300, mid[2]], [340, mid[2]]], GREEN);
    pill(320, mid[2] - 22, 'validates', GREEN);
    edge([[560, mid[2]], [600, mid[2]]], GREEN);
    pill(580, mid[2] - 22, 'all ok', GREEN);
    // tracker and configuration
    edge([[450, bottom(1)], [450, top(2)]], PURPLE, { dashed: true });
    pill(450, 210, 'read through MCP', PURPLE);
    edge([[450, top(3)], [450, bottom(2)]], PURPLE, { dashed: true });
    pill(450, 370, 'limits and models', PURPLE);
    // to the pool, then one ticket per thread
    edge([[710, bottom(2)], [710, top(3)]], GREEN);
    pill(710, 370, 'valid tickets', GREEN);
    edge([[710, bottom(3)], [710, 530], [30, 530], [30, mid[4]], [80, mid[4]]], GREEN);
    pill(400, 530, 'one ticket per thread', GREEN);
    // the flow
    for (const [gx, label] of [[320, 'ticket'], [580, 'spec'], [840, 'plan'], [1100, 'done'], [1360, 'approved']]) {
      edge([[gx - 20, mid[4]], [gx + 20, mid[4]]], GREEN);
      pill(gx, mid[4] - 22, label, GREEN);
    }
    // any step in doubt parks the thread
    for (const sx of [110, 370, 630, 890]) edge([[sx, top(4)], [sx, 590]], RED, { dashed: true, arrow: false });
    edge([[110, 590], [1420, 590], [1420, bottom(3)]], RED, { dashed: true, dot: false });
    pill(1150, 590, 'in doubt: needs-human', RED);
    // the merge request
    edge([[1490, top(4)], [1490, bottom(3)]], GREEN);
    pill(1490, 530, 'PR open', GREEN);
    edge([[1600, mid[4]], [1636, mid[4]], [1636, 84], [1230, 84], [1230, top(1)]], GREEN);
    pill(1440, 84, 'push + open PR / MR', GREEN);
    // a rejected review: fix rounds
    edge([[1230, bottom(4)], [1230, top(5)]], RED, { dashed: true });
    pill(1230, 716, 'rejected', RED);
    edge([[1120, mid[5]], [1080, mid[5]]], RED, { dashed: true });
    pill(1100, mid[5] - 22, 'yes', RED);
    edge([[1040, top(5)], [1040, 716], [1160, 716], [1160, bottom(4)]], PURPLE, { dashed: true });
    pill(1084, 716, 'review again', PURPLE);
    edge([[1340, mid[5]], [1656, mid[5]], [1656, mid[3]], [1600, mid[3]]], RED, { dashed: true });
    pill(1490, mid[5], 'no: thread parked', RED);
    // results, up to the person
    edge([[1490, top(3)], [1490, bottom(2)]], GREEN);
    pill(1490, 370, 'result', GREEN);
    edge([[1490, top(2)], [1490, bottom(1)]], GREEN);
    pill(1490, 210, 'summary', GREEN);
    edge([[1340, mid[1]], [1380, mid[1]]], GREEN);
    pill(1360, mid[1] - 22, 'review', GREEN);

    card('you', 1, 1, 'Work list', 'PROJ-41; "a task"; …');
    card('cloud', 2, 1, 'Work tracker', 'Jira, Linear, Trello…');
    card('cloud', 5, 1, 'PR / MR open', 'you merge, or auto_merge');
    card('you', 6, 1, 'You review it', 'merge or discard');
    card('agent', 1, 2, 'Reads the list', 'tickets and loose tasks');
    card('policy', 2, 2, 'Checks', 'exist, not in progress');
    card('agent', 3, 2, 'Classifies', 'architecture stays out');
    card('sum', 6, 2, 'Final report', 'one row per ticket');
    card('conf', 2, 3, 'Limits and models', 'factory: and models:');
    card('tool', 3, 3, 'Thread pool', 'max_parallel, worktrees');
    card('sum', 6, 3, 'ready / parked', 'per ticket');
    card('cmd', 1, 4, '/nova-start', 'worktree, branch, tracker', 'orchestrator');
    card('cmd', 2, 4, '/nova-spec', 'proposal.md, closed', 'Planner');
    card('cmd', 3, 4, '/nova-plan', 'tasks.md ≤ max_tasks', 'Planner');
    card('cmd', 4, 4, '/nova-build', 'task by task, tests', 'Coder');
    card('policy', 5, 4, '/nova-review', 'nova-review-agent', 'Reviewer');
    card('cmd', 6, 4, '/nova-wrap', 'commit, push, PR / MR', 'Merger');
    card('agent', 4, 5, 'Fix', 'fix mode, from review.md', 'Coder');
    card('policy', 5, 5, 'Round left?', 'fix_rounds, 1 by default');
  },
};

const DIAGRAMS = [flow, factory];

// → [{ file, svg }]
function buildDiagrams() {
  return DIAGRAMS.map((diagram) => ({ file: diagram.file, svg: draw(diagram) }));
}

if (require.main === module) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const { file, svg } of buildDiagrams()) {
    fs.writeFileSync(path.join(OUT_DIR, file), svg);
    console.log(`  ✓ docs/public/diagrams/${file} (${svg.length} bytes)`);
  }
}

module.exports = { buildDiagrams, OUT_DIR };
