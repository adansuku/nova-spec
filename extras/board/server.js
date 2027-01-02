'use strict';

// `nova-spec board`: a read-only board of the factory's threads, served on
// this machine only (127.0.0.1). It reads the trail in .nova-factory/ and the
// artifacts on disk; it writes nothing, runs nothing and calls no outside
// service. Optional: nothing in the flow depends on it.

const fs = require('fs');
// A local HTTP server for the page; it never makes requests of its own
const http = require('http');
const { isSafeTicket } = require('../../lib/trace.js');
const { buildState, ticketFiles } = require('./state.js');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4177;

function send(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:",
  });
  res.end(body);
}

// source() → { cwd, events? }: the project, or the demo's moment in time
function createServer(source) {
  return http.createServer((req, res) => {
    // Only this machine's browser: refuse requests addressed to another host name
    const hostHeader = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(hostHeader)) return send(res, 403, 'text/plain', 'Forbidden');
    if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Read-only');

    let url;
    try {
      url = new URL(req.url, `http://${hostHeader}`);
    } catch (_) {
      return send(res, 400, 'text/plain', 'Bad request');
    }

    try {
      if (url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE);
      if (url.pathname === '/api/state') {
        const { cwd, events } = source();
        const state = buildState(cwd, { runId: url.searchParams.get('run') || undefined, events });
        return send(res, 200, 'application/json', JSON.stringify(state));
      }
      if (url.pathname === '/api/file') {
        const ticket = url.searchParams.get('ticket');
        const name = url.searchParams.get('name');
        if (!isSafeTicket(ticket)) return send(res, 400, 'text/plain', 'Bad ticket');
        // Only a file the board itself lists for that ticket
        const file = ticketFiles(source().cwd, ticket).find((f) => f.name === name);
        if (!file) return send(res, 404, 'text/plain', 'Not found');
        return send(res, 200, 'text/plain; charset=utf-8', fs.readFileSync(file.path, 'utf8'));
      }
      return send(res, 404, 'text/plain', 'Not found');
    } catch (err) {
      return send(res, 500, 'text/plain', `Error: ${err.message}`);
    }
  });
}

// Listen on the first free port from `port`. → the port in use
function listen(server, port = DEFAULT_PORT, tries = 10) {
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && left > 1 && port !== 0) attempt(p + 1, left - 1);
        else reject(err);
      });
      server.listen(p, HOST, () => resolve(server.address().port));
    };
    attempt(port, tries);
  });
}

async function runBoard(args, cwd = process.cwd()) {
  const demo = args.includes('--demo');
  const portArg = args.find((a) => a.startsWith('--port='));
  const port = portArg ? Number(portArg.slice('--port='.length)) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('  ✗ --port needs a number between 0 and 65535');
    process.exit(2);
  }

  let source;
  let cleanup = () => {};
  if (demo) {
    const { createDemo } = require('./demo.js');
    const d = createDemo();
    source = d.now;
    cleanup = d.cleanup;
  } else {
    const path = require('path');
    if (!fs.existsSync(path.join(cwd, 'novaspec'))) {
      console.error('  ✗ nova-spec is not installed here. Run: npx nova-spec init   (or try: npx nova-spec board --demo)');
      process.exit(1);
    }
    source = () => ({ cwd });
  }

  const server = createServer(source);
  let used;
  try {
    used = await listen(server, port);
  } catch (err) {
    cleanup();
    console.error(`  ✗ Could not open the board: ${err.message}`);
    process.exit(1);
  }
  const stop = () => {
    cleanup();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  console.log(`\n  nova-spec board${demo ? ' — demo (a made-up run that repeats every ~2 minutes)' : ''}`);
  console.log(`  → http://${HOST}:${used}/`);
  console.log('  Read-only, on this machine only. Ctrl+C to stop.\n');
}

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>nova-spec board</title>
<style>
  :root {
    --bg: #0a0f22; --panel: #0d1328; --lane: #0c1226; --line: #28324f; --ink: #e8ecf7; --muted: #8f9ab6;
    --green: #4fd1a1; --red: #f0708c; --amber: #e0b341; --blue: #4cc3f0; --violet: #9a8cf5; --olive: #a9bd6a;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font-family: var(--sans); font-size: 14px; }
  header { display: flex; align-items: center; gap: 16px; padding: 14px 20px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  h1 { font-size: 16px; margin: 0; font-weight: 650; }
  h1 span { color: var(--green); }
  .meta { color: var(--muted); font-size: 12.5px; font-family: var(--mono); }
  .counts { display: flex; gap: 8px; flex-wrap: wrap; }
  .count { font-family: var(--mono); font-size: 12px; padding: 3px 9px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
  .count.attention { border-color: var(--red); color: var(--red); }
  select { background: var(--panel); color: var(--ink); border: 1px solid var(--line); border-radius: 6px; padding: 4px 6px; font-family: var(--mono); font-size: 12px; }
  .spacer { flex: 1; }
  .live { font-family: var(--mono); font-size: 12px; color: var(--muted); }
  .live::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--green); margin-right: 6px; }
  .live.stale::before { background: var(--red); }
  main { display: grid; grid-template-columns: repeat(8, minmax(190px, 1fr)); gap: 10px; padding: 14px 16px 24px; overflow-x: auto; min-height: calc(100vh - 60px); }
  .col { background: var(--lane); border: 1px solid var(--line); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 8px; min-height: 200px; }
  .col.attention { border-color: rgba(240,112,140,.55); background: rgba(240,112,140,.05); }
  .col h2 { margin: 0 0 4px; font-size: 12px; font-family: var(--mono); font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; display: flex; justify-content: space-between; }
  .col.attention h2 { color: var(--red); }
  .card { background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--violet); border-radius: 9px; padding: 9px 10px; cursor: pointer; transition: border-color .2s, transform .2s; }
  .card:hover { border-color: var(--muted); transform: translateY(-1px); }
  .card.factory { border-left-color: var(--green); }
  .card.attention { border-left-color: var(--red); }
  .card.merged { border-left-color: var(--blue); opacity: .85; }
  .card.moved { animation: moved 1.2s ease-out; }
  @keyframes moved { from { box-shadow: 0 0 0 2px var(--amber); } to { box-shadow: 0 0 0 0 transparent; } }
  .ticket { font-family: var(--mono); font-size: 12.5px; font-weight: 650; }
  .title { margin: 3px 0 6px; font-size: 13px; line-height: 1.35; }
  .status { font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
  .why { margin-top: 6px; font-size: 12px; color: var(--red); line-height: 1.35; }
  .tags { display: flex; gap: 5px; margin-top: 7px; flex-wrap: wrap; }
  .tag { font-family: var(--mono); font-size: 10.5px; padding: 1px 7px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
  .tag.factory { color: var(--green); border-color: rgba(79,209,161,.5); }
  .tag.manual { color: var(--violet); border-color: rgba(154,140,245,.5); }
  .empty { color: var(--muted); font-size: 12px; font-style: italic; padding: 6px 2px; }
  .hint { grid-column: 1 / -1; background: var(--panel); border: 1px dashed var(--line); border-radius: 12px; padding: 18px; color: var(--muted); line-height: 1.6; }
  .hint code { font-family: var(--mono); color: var(--ink); background: #141b33; padding: 1px 6px; border-radius: 5px; }
  aside { position: fixed; top: 0; right: 0; width: min(560px, 100vw); height: 100vh; background: var(--panel); border-left: 1px solid var(--line); box-shadow: -12px 0 30px rgba(0,0,0,.4); transform: translateX(100%); transition: transform .2s; display: flex; flex-direction: column; }
  aside.open { transform: none; }
  aside header { justify-content: space-between; }
  aside .body { overflow-y: auto; padding: 14px 18px 30px; }
  button.close { background: none; border: 1px solid var(--line); color: var(--ink); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
  h3 { font-size: 12px; font-family: var(--mono); color: var(--muted); text-transform: uppercase; letter-spacing: .04em; margin: 18px 0 8px; }
  ol.trail { list-style: none; margin: 0; padding: 0; border-left: 2px solid var(--line); }
  ol.trail li { position: relative; padding: 0 0 12px 14px; }
  ol.trail li::before { content: ""; position: absolute; left: -6px; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: var(--line); }
  ol.trail li.ok::before { background: var(--green); }
  ol.trail li.bad::before { background: var(--red); }
  ol.trail li.run::before { background: var(--amber); }
  .when { font-family: var(--mono); font-size: 11px; color: var(--muted); }
  .what { font-size: 13px; }
  .note { font-size: 12.5px; color: var(--muted); margin-top: 2px; white-space: pre-wrap; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; }
  .tabs button { background: #141b33; border: 1px solid var(--line); color: var(--ink); border-radius: 6px; padding: 4px 10px; font-family: var(--mono); font-size: 12px; cursor: pointer; }
  .tabs button.on { border-color: var(--green); color: var(--green); }
  pre.file { background: #080c1c; border: 1px solid var(--line); border-radius: 8px; padding: 12px; font-family: var(--mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
  a { color: var(--blue); }
</style>
</head>
<body>
<header>
  <h1><span>●</span> nova-spec board</h1>
  <div class="meta" id="run"></div>
  <select id="runs" title="Factory run" hidden></select>
  <div class="counts" id="counts"></div>
  <div class="spacer"></div>
  <div class="live" id="live">live</div>
</header>
<main id="board"></main>
<aside id="detail" aria-hidden="true">
  <header><div><div class="ticket" id="d-ticket"></div><div class="status" id="d-status"></div></div><button class="close" id="d-close">Close</button></header>
  <div class="body">
    <div class="title" id="d-title"></div>
    <div class="why" id="d-why"></div>
    <div id="d-link"></div>
    <h3>Trail</h3>
    <ol class="trail" id="d-trail"></ol>
    <h3 id="d-files-h">Files</h3>
    <div class="tabs" id="d-tabs"></div>
    <pre class="file" id="d-file" hidden></pre>
  </div>
</aside>
<script>
(function () {
  var state = null, selected = null, selectedFile = null, runId = '', lastColumn = {};
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function ago(iso) {
    if (!iso) return '';
    var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }
  function clock(iso) { var d = new Date(iso); return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function describe(e) {
    switch (e.event) {
      case 'queued': return 'Queued — waiting for a free thread';
      case 'started': return 'Started ' + e.step;
      case 'finished': return e.step + ': ' + ({ ok: 'done', pass: 'review passed', fail: 'review asked for changes', 'needs-human': 'needs a person' }[e.result] || e.result);
      case 'parked': return 'Parked at ' + e.step;
      case 'skipped': return 'Left out of the run';
      case 'pr': return 'PR / MR opened';
      case 'merged': return 'Merged';
      case 'left-open': return 'Left open, not merged';
      default: return e.event;
    }
  }
  function tone(e) {
    if (e.result === 'needs-human' || e.result === 'fail' || e.event === 'parked' || e.event === 'skipped' || e.event === 'left-open') return 'bad';
    if (e.result === 'ok' || e.result === 'pass' || e.event === 'pr' || e.event === 'merged') return 'ok';
    return '';
  }

  function render() {
    var board = $('board');
    board.textContent = '';
    var run = state.run;
    $('run').textContent = run ? ('run ' + run.id + ' · started ' + ago(run.started) + (run.finished ? ' · finished ' + ago(run.finished) : ' · in progress')) : 'no factory run yet';

    var runs = $('runs');
    runs.hidden = state.runs.length < 2;
    runs.textContent = '';
    state.runs.slice().reverse().forEach(function (r) {
      var o = el('option', null, r.id + ' (' + r.count + ' items)');
      o.value = r.id;
      if (run && r.id === run.id) o.selected = true;
      runs.appendChild(o);
    });

    var counts = $('counts');
    counts.textContent = '';
    var by = {};
    state.cards.forEach(function (c) { (by[c.column] = by[c.column] || []).push(c); });
    state.columns.forEach(function (col) {
      var n = (by[col.key] || []).length;
      if (n) counts.appendChild(el('span', 'count' + (col.key === 'attention' ? ' attention' : ''), col.label + ' ' + n));
    });

    if (!state.cards.length) {
      var hint = el('div', 'hint');
      hint.appendChild(document.createTextNode('Nothing to show yet. Cards appear here when you run '));
      hint.appendChild(el('code', null, '/nova-factory PROJ-41 PROJ-42'));
      hint.appendChild(document.createTextNode(' in Claude Code, or when a ticket is started with '));
      hint.appendChild(el('code', null, '/nova-start'));
      hint.appendChild(document.createTextNode('. To see how it looks, run '));
      hint.appendChild(el('code', null, 'npx nova-spec board --demo'));
      hint.appendChild(document.createTextNode('.'));
      board.appendChild(hint);
    }

    state.columns.forEach(function (col) {
      var cards = (by[col.key] || []).sort(function (a, b) { return (b.updated || '').localeCompare(a.updated || ''); });
      var box = el('section', 'col' + (col.key === 'attention' ? ' attention' : ''));
      var h = el('h2');
      h.appendChild(el('span', null, col.label));
      h.appendChild(el('span', null, String(cards.length)));
      box.appendChild(h);
      if (!cards.length) box.appendChild(el('div', 'empty', '—'));
      cards.forEach(function (c) {
        var cls = 'card ' + (c.source === 'factory' ? 'factory' : 'manual');
        if (c.column === 'attention') cls += ' attention';
        if (c.column === 'merged') cls += ' merged';
        if (lastColumn[c.ticket] && lastColumn[c.ticket] !== c.column) cls += ' moved';
        lastColumn[c.ticket] = c.column;
        var card = el('div', cls);
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.dataset.ticket = c.ticket;
        card.appendChild(el('div', 'ticket', c.ticket));
        if (c.title) card.appendChild(el('div', 'title', c.title));
        card.appendChild(el('div', 'status', c.status + ' · ' + ago(c.updated)));
        if (c.attention) card.appendChild(el('div', 'why', c.attention));
        var tags = el('div', 'tags');
        tags.appendChild(el('span', 'tag ' + (c.source === 'factory' ? 'factory' : 'manual'), c.source === 'factory' ? 'factory' : 'step-by-step'));
        if (c.link) tags.appendChild(el('span', 'tag', 'PR / MR'));
        card.appendChild(tags);
        card.onclick = function () { open(c.ticket); };
        card.onkeydown = function (ev) { if (ev.key === 'Enter') open(c.ticket); };
        box.appendChild(card);
      });
      board.appendChild(box);
    });
    if (selected) showDetail();
  }

  function open(ticket) {
    if (selected !== ticket) selectedFile = null;
    selected = ticket;
    if (location.hash.slice(1) !== ticket) history.replaceState(null, '', '#' + ticket);
    showDetail();
  }
  function close() { selected = null; $('detail').classList.remove('open'); $('detail').setAttribute('aria-hidden', 'true'); history.replaceState(null, '', location.pathname); }

  function showDetail() {
    var c = state && state.cards.filter(function (x) { return x.ticket === selected; })[0];
    if (!c) return;
    $('detail').classList.add('open');
    $('detail').setAttribute('aria-hidden', 'false');
    $('d-ticket').textContent = c.ticket + (c.source === 'factory' ? '' : ' · step-by-step');
    $('d-status').textContent = (state.columns.filter(function (x) { return x.key === c.column; })[0] || {}).label + ' — ' + c.status;
    $('d-title').textContent = c.title || '';
    $('d-why').textContent = c.attention || '';
    var link = $('d-link');
    link.textContent = '';
    if (c.link) { var a = el('a', null, c.link); a.href = c.link; a.target = '_blank'; a.rel = 'noreferrer'; link.appendChild(a); }

    var trail = $('d-trail');
    trail.textContent = '';
    if (!c.events.length) trail.appendChild(el('li', null, 'No trail: this ticket is going through the step-by-step flow. Its place comes from its files.'));
    c.events.forEach(function (e) {
      var li = el('li', tone(e));
      li.appendChild(el('div', 'when', clock(e.t)));
      li.appendChild(el('div', 'what', describe(e)));
      if (e.note) li.appendChild(el('div', 'note', e.note));
      trail.appendChild(li);
    });

    var tabs = $('d-tabs');
    tabs.textContent = '';
    $('d-files-h').hidden = !c.files.length;
    if (!c.files.length) { $('d-file').hidden = true; return; }
    if (!selectedFile || c.files.indexOf(selectedFile) < 0) selectedFile = c.files[0];
    c.files.forEach(function (name) {
      var b = el('button', name === selectedFile ? 'on' : '', name);
      b.onclick = function () { selectedFile = name; showDetail(); };
      tabs.appendChild(b);
    });
    fetch('/api/file?ticket=' + encodeURIComponent(c.ticket) + '&name=' + encodeURIComponent(selectedFile))
      .then(function (r) { return r.ok ? r.text() : ''; })
      .then(function (text) { var pre = $('d-file'); pre.hidden = !text; pre.textContent = text; });
  }

  function poll() {
    fetch('/api/state' + (runId ? '?run=' + encodeURIComponent(runId) : ''))
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (s) {
        state = s; $('live').classList.remove('stale'); $('live').textContent = 'live';
        if (!selected && location.hash.length > 1) selected = decodeURIComponent(location.hash.slice(1));
        render();
      })
      .catch(function () { $('live').classList.add('stale'); $('live').textContent = 'board stopped?'; });
  }
  $('runs').onchange = function () { runId = this.value; poll(); };
  $('d-close').onclick = close;
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') close(); });
  poll();
  setInterval(poll, 2000);
})();
</script>
</body>
</html>
`;

module.exports = { runBoard, createServer, listen, HOST, DEFAULT_PORT, PAGE };
