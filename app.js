'use strict';
// Everything is kept in this browser's localStorage under KEY. Only items marked as shared are also sent online.
const KEY = 'my-home-v1';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Dates (all local, as YYYY-MM-DD) ----------
const key = d => `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const plus = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return key(d); };
const isDate = k => typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k) && key(parse(k)) === k;
const dayNo = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const fmt = (k, o) => parse(k).toLocaleDateString(undefined, o);
const today = () => key(new Date());
const clock = t => { const [h, m] = t.split(':'); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const relative = k => { const n = dayNo(k) - dayNo(today()); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmt(k, { weekday: 'long', day: 'numeric', month: 'long' }); };

// ---------- Storage ----------
function clean(raw) {
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const ident = v => /^[A-Za-z0-9-]{1,40}$/.test(v) ? v : uid();
  const mark = x => ({ shared: !!x.shared, by: x.shared ? str(x.by, 40) : '' });
  const arr = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
  return {
    events: arr(raw?.events).filter(e => isDate(e.date) && str(e.title, 120)).map(e => ({
      id: ident(e.id), title: str(e.title, 120), date: e.date,
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time) ? e.time : '',
      repeat: ['weekly', 'monthly', 'yearly'].includes(e.repeat) ? e.repeat : '', notes: str(e.notes, 2000), ...mark(e) })),
    goals: arr(raw?.goals).filter(g => str(g.title, 120)).map(g => ({
      id: ident(g.id), title: str(g.title, 120), why: str(g.why, 300), due: isDate(g.due) ? g.due : '', achieved: !!g.achieved,
      steps: arr(g.steps).filter(s => str(s.text, 200)).map(s => ({ id: ident(s.id), text: str(s.text, 200), done: !!s.done })), ...mark(g) })),
    todos: arr(raw?.todos).filter(t => str(t.text, 200)).map(t => ({ id: ident(t.id), text: str(t.text, 200), due: isDate(t.due) ? t.due : '', done: !!t.done, ...mark(t) })),
    ideas: arr(raw?.ideas).filter(i => str(i.title, 120)).map(i => ({ id: ident(i.id), title: str(i.title, 120), cat: str(i.cat, 40) || 'Other', notes: str(i.notes, 2000), done: !!i.done, ...mark(i) }))
  };
}
let data = clean(null), undoTo = null, toastTimer;
function load() {
  const s = localStorage.getItem(KEY);
  if (s) data = clean(JSON.parse(s));
}
try { load(); } catch { setTimeout(() => toast('Saved data could not be read.')); }

/** Apply a change, save it, queue shared parts for the other phone, and redraw. A message makes it undoable. */
function change(fn, message) {
  const before = JSON.stringify(data), queued = sync.outbox;
  fn();
  for (const k of KINDS) for (const x of data[k]) x.by = x.shared ? x.by || sync.name : '';
  const list = touched(JSON.parse(before), data), ops = list.map(operation).filter(Boolean);
  sync.outbox = [...queued, ...ops];
  try { if (ops.length) saveSync(); localStorage.setItem(KEY, JSON.stringify(data)); }
  catch {
    data = JSON.parse(before); sync.outbox = queued;
    try { saveSync(); } catch {}
    render(); toast('Could not save. Your browser is blocking storage or it is full.'); return false;
  }
  navigator.storage?.persist?.().catch(() => {});
  render();
  if (message) toast(message, JSON.parse(JSON.stringify(list))); else hideToast();
  flush();
  return true;
}
/** Put back only the items a change touched, leaving anything that arrived since. */
function undo(list) {
  for (const { kind, id, index, was } of list) {
    const a = data[kind], at = a.findIndex(x => x.id === id);
    if (was && at >= 0) a[at] = was;
    else if (was) a.splice(index, 0, was);
    else if (at >= 0) a.splice(at, 1);
  }
}
function hideToast() { $('toast').hidden = true; undoTo = null; }
function toast(text, list = null) {
  clearTimeout(toastTimer);
  undoTo = list; $('toast-t').textContent = text; $('toast-u').hidden = !list; $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, 7000);
}

// ---------- Sharing ----------
// outbox holds changes to shared items until the server confirms them, so they survive being offline or closed.
const SYNC = 'my-home-sync-v1';
let sync = { on: false, name: '', outbox: [] };
function loadSync() { const s = JSON.parse(localStorage.getItem(SYNC)); if (s) sync = { on: !!s.on, name: String(s.name || ''), outbox: Array.isArray(s.outbox) ? s.outbox : [] }; }
const saveSync = () => localStorage.setItem(SYNC, JSON.stringify(sync));
try { loadSync(); } catch {}
let link = null, user = null, remote = null, live = false, problem = '';
const sent = new Set();
function connect() {
  return link ??= import('./sync.js?v=3').then(m => m.connect(FIREBASE, {
    user: u => { const was = user; user = u; sent.clear(); if (!u) { live = false; remote = null; } if (!!was !== !!u || sync.on) render(); flush(); },
    docs: m => { remote = m; live = true; problem = ''; merge(); flush(); showState(); },
    offline: () => { live = false; showState(); },
    error: fail
  })).catch(e => { link = null; throw e; });
}
function fail(e) {
  live = false;
  problem = e.code === 'permission-denied' ? 'The online store refused access. Check the access rules in Firebase.' : `Sharing is not working right now (${e.code || 'unknown error'}).`;
  showState();
}
async function flush() {
  if (!user || !link) return;
  const l = await link;
  for (const op of sync.outbox) {
    if (sent.has(op.n)) continue;
    sent.add(op.n);
    const done = () => { sync.outbox = sync.outbox.filter(o => o.n !== op.n); try { saveSync(); } catch {} showState(); };
    l.send(op).then(done, e => {
      sent.delete(op.n);
      if (e.code === 'not-found' || e.code === 'invalid-argument') { done(); merge(); } // deleted on the other phone
      else fail(e);
    });
  }
  showState();
}
/** Bring this phone's shared items in line with the online ones plus our own unsent changes. */
function merge() {
  if (!remote) return;
  const docs = new Map(remote), before = JSON.stringify(data);
  for (const op of sync.outbox) applyOperation(docs, op);
  const next = clean(null);
  for (const [id, d] of docs) { const x = decode(id, d); if (x) next[d.kind].push(x); }
  for (const k of KINDS) {
    const inc = new Map(next[k].map(x => [x.id, x]));
    const kept = data[k].map(x => { const y = inc.get(x.id); inc.delete(x.id); return y || (x.shared ? null : x); }).filter(Boolean);
    data[k] = [...kept, ...inc.values()];
  }
  if (JSON.stringify(data) === before) return;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
  const dlg = document.querySelector('dialog[open]');
  if (dlg && editing) {
    const x = KINDS.flatMap(k => data[k]).find(y => y.id === editing);
    if (!x || (dlg.id === 'step-dlg' && !x.steps?.some(s => s.id === editingStep))) { closeAll(); toast('That was just deleted on the other phone.'); }
  }
  render();
}
function stateText() {
  const n = sync.outbox.length;
  return problem || (!user ? 'Connecting…' : n ? `${n} change${n > 1 ? 's' : ''} waiting to sync.` : live ? 'Up to date.' : 'Offline. Changes will sync when you reconnect.');
}
function showState() { if ($('sync-state')) $('sync-state').textContent = stateText(); }
function forgetShared() {
  for (const k of KINDS) data[k] = data[k].filter(x => !x.shared);
  sync = { on: false, name: sync.name, outbox: [] }; remote = null; problem = ''; leaving = false;
  try { localStorage.setItem(KEY, JSON.stringify(data)); saveSync(); } catch {}
  hideToast(); render();
}
let leaving = false;
function wake() {
  if (!sync.on || document.hidden) return;
  connect().then(l => { if (problem) { problem = ''; l.retry(); flush(); } }).catch(() => fail({ code: 'could not load' }));
}
const badge = x => x.shared ? `<span class="badge">Shared · ${esc(x.by || 'Someone')}</span>` : '';
const sharing = () => !FIREBASE ? '' : `<section><details id="sharing" ${open.sharing ? 'open' : ''}><summary>Sharing</summary>${sync.on
  ? `<p>Signed in as <strong>${esc(sync.name)}</strong>. <span id="sync-state" role="status">${esc(stateText())}</span></p><p class="dim">Tap an item and turn on Share to put it on both phones.</p>
    ${leaving ? `<p class="error">${sync.outbox.length ? 'Some changes have not synced and will be lost. ' : ''}Shared items will be removed from this phone. The other phone keeps them.</p><div class="acts"><button class="main" data-act="sign-out">Sign out</button><button class="soft" data-act="stay">Stay signed in</button></div>`
    : `<div class="acts">${user ? '' : '<button class="soft" data-act="sign-in">Sign in again</button>'}<button class="soft" data-act="leave">Sign out</button></div>`}`
  : `<p class="dim">Sign in to put chosen items on both phones. Everything else stays only on this one.</p><div class="acts"><button class="soft" data-act="sign-in">Sign in</button></div>`}</details></section>`;

// ---------- Queries ----------
function occurs(e, k) {
  if (k < e.date) return false;
  if (k === e.date) return true;
  if (!e.repeat) return false;
  if (e.repeat === 'weekly') return (dayNo(k) - dayNo(e.date)) % 7 === 0;
  if (e.repeat === 'yearly' && k.slice(5, 7) !== e.date.slice(5, 7)) return false;
  const [y, m, d] = k.split('-').map(Number); // short months use their last day
  return d === Math.min(+e.date.slice(8), new Date(y, m, 0).getDate());
}
function on(k) {
  return [
    ...data.goals.filter(g => g.due === k && !g.achieved).map(g => ({ goal: g.id, title: g.title, date: k, time: '', sub: 'Goal target date', shared: g.shared, by: g.by })),
    ...data.events.filter(e => occurs(e, k)).map(e => ({ ...e, date: k }))
  ].sort((a, b) => a.time.localeCompare(b.time));
}
function upcoming(days) {
  const out = [], start = today(), now = new Date().toTimeString().slice(0, 5);
  for (let i = 0; i < days; i++) { const k = plus(start, i); out.push(...on(k).filter(e => i || !e.time || e.time >= now)); }
  return out;
}
const CATS = ['Restaurants', 'Books', 'Films and TV', 'Places', 'Other'];
// Built-in lists first, then the user's own, with Other last.
const cats = () => [...new Set([...CATS.slice(0, -1), ...data.ideas.map(i => i.cat).filter(c => c !== 'Other').sort((a, b) => a.localeCompare(b)), 'Other'])];
const todosLeft = () => data.todos.filter(t => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
const nextStep = g => g.steps.find(s => !s.done);

// ---------- Views ----------
let month = today().slice(0, 7), picked = today(), showing = 10, filter = '', open = {};
const eventRow = e => `<li><button class="ev" ${e.goal ? `data-act="edit-goal" data-id="${esc(e.goal)}"` : `data-act="edit-event" data-id="${esc(e.id)}"`}>
  <time datetime="${e.date}">${esc(fmt(e.date, { month: 'short' }))}<b>${+e.date.slice(8)}</b></time>
  <span><strong>${esc(e.title)}</strong><span class="dim">${esc([relative(e.date), e.time && clock(e.time), e.sub, e.repeat && `Repeats ${e.repeat}`].filter(Boolean).join(' · '))}</span>${e.notes ? `<span class="dim">${esc(e.notes)}</span>` : ''}${badge(e)}</span></button></li>`;
const list = a => `<ul class="list">${a.map(eventRow).join('')}</ul>`;
const empty = (text, act, label) => `<div class="empty"><p>${text}</p><button class="main" data-act="${act}">${label}</button></div>`;
const tick = (g, s) => `<label><input type="checkbox" data-goal="${esc(g.id)}" data-step="${esc(s.id)}" aria-label="${esc(s.text)}" ${s.done ? 'checked' : ''}></label>`;
function dueText(k) {
  const n = dayNo(k) - dayNo(today());
  return n < 0 ? `Overdue, was ${fmt(k, { day: 'numeric', month: 'short' })}` : `Due ${relative(k).replace(/^To/, 'to')}`;
}
/** A tickable row for a to-do or an idea; tapping its text edits it. */
const item = (kind, x, text, sub, late) => `<div class="step"><label><input type="checkbox" data-${kind}="${esc(x.id)}" aria-label="${esc(text)}" ${x.done ? 'checked' : ''}></label><button data-act="edit-${kind}" data-id="${esc(x.id)}"><span class="${x.done ? 'done' : ''}">${esc(text)}</span>${sub ? `<span class="sub${late ? ' late' : ''}">${esc(sub)}</span>` : ''}${badge(x)}</button></div>`;
const todoRow = t => item('todo', t, t.text, t.due && !t.done ? dueText(t.due) : '', t.due < today());
const ideaRow = i => item('idea', i, i.title, i.notes);
const doneBox = (kind, label, rows) => rows.length ? `<details id="done-${kind}" ${open['done-' + kind] ? 'open' : ''}><summary>${label} (${rows.length})</summary>${rows.map(kind === 'todo' ? todoRow : ideaRow).join('')}<button class="link" data-act="clear-${kind}">Clear these</button></details>` : '';
function progress(g) {
  const n = g.steps.filter(s => s.done).length, t = g.steps.length;
  return t ? `<div class="bar"><i style="width:${n / t * 100}%"></i></div><p class="dim">${n} of ${t} steps done${g.due ? ` · by ${esc(fmt(g.due, { day: 'numeric', month: 'short', year: 'numeric' }))}` : ''}</p>`
    : g.due ? `<p class="dim">By ${esc(fmt(g.due, { day: 'numeric', month: 'short', year: 'numeric' }))}</p>` : '';
}
const hill = `<svg viewBox="0 0 720 240" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<circle cx="250" cy="96" r="44" fill="light-dark(#fff3e6,#ffd9c4)"/>
<path fill="var(--far)" d="M0 170Q90 95 180 150T350 118Q440 60 540 130T720 100V240H0z"/>
<path fill="var(--mid)" d="M120 240Q260 190 330 120Q375 62 412 58Q446 60 490 124Q560 200 720 190V240z"/>
<path fill="var(--near)" opacity=".35" d="M412 58Q446 60 490 124Q560 200 720 190V240H470Q400 160 412 58z"/>
<path fill="none" stroke="light-dark(#fff3e6,#ffd9c4)" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 12" d="M300 232Q430 205 400 178T380 132Q420 112 412 66"/>
<path fill="var(--near)" d="M0 196Q160 160 300 212T720 214V240H0z"/>
<path stroke="var(--ink)" stroke-width="4" stroke-linecap="round" d="M412 60V16"/><path fill="var(--hot)" d="M414 16Q432 8 446 18T472 18L464 40Q448 46 436 38T414 40z"/></svg>`;

const views = {
  home() {
    const soon = upcoming(366), goals = data.goals.filter(g => !g.achieved), n = soon[0], todos = todosLeft(), ideas = data.ideas.filter(i => !i.done);
    return `<header class="hero"><div><h1>${esc(fmt(today(), { weekday: 'long', day: 'numeric', month: 'long' }))}</h1>
      <p>${n ? `Next: <strong>${esc(n.title)}</strong>, ${esc(relative(n.date).replace(/^To/, 'to'))}${n.time ? ` at ${esc(clock(n.time))}` : ''}` : 'Nothing coming up yet.'}</p></div>${hill}</header>
    <section><div class="head"><h2>Coming up</h2><button class="link" data-act="new-event">Add event</button></div>
      ${soon.length ? list(soon.slice(0, 3)) + (soon.length > 3 ? '<button class="link" data-act="go" data-to="calendar">See calendar</button>' : '') : empty('Birthdays, appointments, trips: add the first one.', 'new-event', 'Add event')}</section>
    <section><div class="head"><h2>To-do</h2><button class="link" data-act="new-todo">Add to-do</button></div>
      ${todos.length ? todos.slice(0, 4).map(todoRow).join('') + (todos.length > 4 ? `<button class="link" data-act="go" data-to="todo">See all ${todos.length}</button>` : '') : '<p class="dim">Nothing to do right now.</p>'}</section>
    <section><div class="head"><h2>Goals</h2><button class="link" data-act="new-goal">Add goal</button></div>
      ${goals.length ? goals.map(g => { const s = nextStep(g); return `<article class="goal"><h3>${esc(g.title)}</h3>${badge(g)}${progress(g)}${s ? `<div class="step">${tick(g, s)}<p>${esc(s.text)}</p></div>` : `<button class="link" data-act="go" data-to="goals">${g.steps.length ? 'All steps done. Finish it' : 'Add steps'}</button>`}</article>`; }).join('') : empty('Pick something you want to reach, then break it into steps.', 'new-goal', 'Add goal')}</section>
    <section><div class="head"><h2>Someday</h2><button class="link" data-act="new-idea">Add idea</button></div>
      ${ideas.length ? `<div class="acts">${cats().map(c => [c, ideas.filter(i => i.cat === c).length]).filter(x => x[1]).map(([c, k]) => `<button class="soft" data-act="see-cat" data-cat="${esc(c)}">${esc(c)} ${k}</button>`).join('')}</div>` : '<p class="dim">Restaurants to try, books to read, places to go.</p>'}</section>
    ${sharing()}
    <section><details id="backup" ${open.backup ? 'open' : ''}><summary>Back up or restore</summary><p class="dim">${sync.on ? 'Private items are' : 'Everything is'} saved only on this device. Download a copy now and then, or to move to a new phone.</p>
      <div class="acts"><button class="soft" data-act="backup">Download backup</button><button class="soft" data-act="restore">Restore from file</button></div></details></section>`;
  },
  calendar() {
    const first = `${month}-01`, start = plus(first, -((parse(first).getDay() + 6) % 7)), t = today(), day = on(picked), all = upcoming(366);
    const weeks = Math.ceil((dayNo(first) - dayNo(start) + new Date(+month.slice(0, 4), +month.slice(5), 0).getDate()) / 7);
    const days = Array.from({ length: weeks * 7 }, (_, i) => plus(start, i));
    return `<header class="top head"><h1>Calendar</h1><button class="main" data-act="new-event">Add event</button></header>
    <section style="padding-top:0"><div class="head"><button class="soft" data-act="month" data-n="-1" aria-label="Previous month">‹</button><button data-act="today" aria-label="Go to today">${esc(fmt(first, { month: 'long', year: 'numeric' }))}</button><button class="soft" data-act="month" data-n="1" aria-label="Next month">›</button></div>
      <div class="cal">${days.slice(0, 7).map(k => `<span>${esc(fmt(k, { weekday: 'short' }))}</span>`).join('')}
      ${days.map(k => { const c = on(k).length; return `<button data-act="pick" data-day="${k}" aria-pressed="${k === picked}" aria-label="${esc(fmt(k, { weekday: 'long', day: 'numeric', month: 'long' }))}${c ? `, ${c} event${c > 1 ? 's' : ''}` : ''}" class="${k.slice(0, 7) !== month ? 'out ' : ''}${k === t ? 'today ' : ''}${c ? 'has' : ''}">${+k.slice(8)}</button>`; }).join('')}</div></section>
    <section><h2>${esc(relative(picked))}</h2>${day.length ? list(day) : '<p class="dim">Nothing on this day.</p>'}</section>
    <section><h2>Upcoming, next 12 months</h2>${all.length ? list(all.slice(0, showing)) + (all.length > showing ? '<button class="link" data-act="more">Show more</button>' : '') : '<p class="dim">No events yet.</p>'}</section>`;
  },
  todo() {
    const left = todosLeft(), done = data.todos.filter(t => t.done);
    return `<header class="top head"><h1>To-do</h1></header>
    <section style="padding-top:0"><form class="add" id="todo-add"><input id="add-todo" aria-label="New to-do" placeholder="Add a to-do" maxlength="200" autocomplete="off" enterkeyhint="done"><button class="main">Add</button></form>
      <div class="rows">${left.map(todoRow).join('') || `<p class="dim">${done.length ? 'All done.' : 'Nothing here yet.'}</p>`}</div>
      ${left.length ? '<p class="dim">Tap a to-do to edit it or give it a due date.</p>' : ''}
      ${doneBox('todo', 'Done', done)}</section>`;
  },
  someday() {
    const left = data.ideas.filter(i => !i.done), done = data.ideas.filter(i => i.done), used = cats().filter(c => left.some(i => i.cat === c));
    if (!used.includes(filter)) filter = '';
    return `<header class="top head"><h1>Someday</h1><button class="main" data-act="new-idea">Add idea</button></header>
    ${used.length > 1 ? `<section style="padding-top:0"><div class="acts">${['', ...used].map(c => `<button class="soft" data-act="filter" data-cat="${esc(c)}" aria-pressed="${c === filter}">${esc(c || 'All')}</button>`).join('')}</div></section>` : ''}
    ${used.filter(c => !filter || c === filter).map(c => `<section><h2>${esc(c)}</h2>${left.filter(i => i.cat === c).map(ideaRow).join('')}</section>`).join('') || `<section>${empty('Restaurants to try, books to read, places to go: keep them here until you are ready.', 'new-idea', 'Add idea')}</section>`}
    <section style="padding-top:0">${doneBox('idea', 'Been there, done that', done)}</section>`;
  },
  goals() {
    const active = data.goals.filter(g => !g.achieved), done = data.goals.filter(g => g.achieved);
    return `<header class="top head"><h1>Goals</h1><button class="main" data-act="new-goal">Add goal</button></header>
    <section style="padding-top:0">${active.map(g => `<article class="goal"><div class="head"><h3>${esc(g.title)}</h3><button class="link" data-act="edit-goal" data-id="${esc(g.id)}" aria-label="Edit ${esc(g.title)}">Edit</button></div>
      ${badge(g)}${g.why ? `<p>${esc(g.why)}</p>` : ''}${progress(g)}
      ${g.steps.map(s => `<div class="step">${tick(g, s)}<button data-act="edit-step" data-id="${esc(g.id)}" data-step="${esc(s.id)}" class="${s.done ? 'done' : ''}">${esc(s.text)}</button></div>`).join('')}
      <form class="add" data-goal="${esc(g.id)}"><input id="add-${esc(g.id)}" aria-label="New step for ${esc(g.title)}" placeholder="Add a step" maxlength="200" autocomplete="off" enterkeyhint="done"><button class="soft">Add</button></form>
      ${nextStep(g) ? '' : `<button class="link" data-act="achieve" data-id="${esc(g.id)}">Mark goal achieved</button>`}</article>`).join('') || empty(done.length ? 'No goals in progress.' : 'Pick something you want to reach, then break it into steps.', 'new-goal', 'Add goal')}
    ${done.length ? `<details id="achieved" ${open.achieved ? 'open' : ''}><summary>Achieved (${done.length})</summary>${done.map(g => `<div class="head"><p>${esc(g.title)}</p><button class="link" data-act="reopen" data-id="${esc(g.id)}">Reopen</button></div>`).join('')}</details>` : ''}</section>`;
  }
};
const current = () => views[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
function render() {
  const drafts = [...document.querySelectorAll('.add input')].map(i => [i.id, i.value]);
  const at = document.activeElement?.matches('.add input') && document.activeElement, focus = at && [at.id, at.selectionStart, at.selectionEnd];
  $('main').innerHTML = views[current()]();
  for (const [id, v] of drafts) if ($(id)) $(id).value = v;
  if (focus && $(focus[0])) { $(focus[0]).focus({ preventScroll: true }); $(focus[0]).setSelectionRange(focus[1], focus[2]); }
  for (const a of document.querySelectorAll('#tabs a')) a.hash === '#' + current() ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
}

// ---------- Actions ----------
let editing = null, editingStep = null, opened = {};
/** Remember what a form opened with, so saving changes only what was edited here and not what arrived meanwhile. */
function openForm(p, x, id) {
  editing = id || null; opened = { ...x, shared: !!x.shared };
  $(p + '-share').checked = opened.shared; $(p + '-share-l').hidden = !sync.on && !opened.shared;
}
const edited = now => Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== opened[k]));
function put(kind, base, extra) {
  if (editing) Object.assign(data[kind].find(x => x.id === editing), edited(base));
  else data[kind].push({ id: uid(), ...base, ...extra });
}
const goal = id => data.goals.find(g => g.id === id);
function editEvent(id) {
  const e = data.events.find(x => x.id === id) || { title: '', date: current() === 'calendar' ? picked : today(), time: '', repeat: '', notes: '' };
  openForm('ev', e, id);
  $('event-h').textContent = id ? 'Edit event' : 'New event';
  for (const f of ['title', 'date', 'time', 'repeat', 'notes']) $('ev-' + f).value = e[f];
  $('ev-del').hidden = !id; $('ev-del').textContent = e.repeat ? 'Delete all' : 'Delete';
  $('event-dlg').showModal();
}
function editGoal(id) {
  const g = goal(id) || { title: '', why: '', due: '' };
  openForm('go', g, id);
  $('goal-h').textContent = id ? 'Edit goal' : 'New goal';
  for (const f of ['title', 'why', 'due']) $('go-' + f).value = g[f];
  $('go-steps').value = ''; $('go-steps-l').hidden = !!id; $('go-del').hidden = !id;
  $('goal-dlg').showModal();
}
function editTodo(id) {
  const t = data.todos.find(x => x.id === id) || { text: '', due: '' };
  openForm('td', t, id);
  $('todo-h').textContent = id ? 'Edit to-do' : 'New to-do';
  $('td-text').value = t.text; $('td-due').value = t.due; $('td-del').hidden = !id;
  $('todo-dlg').showModal();
}
const NEW = '\n'; // cannot clash with a real list name
function editIdea(id) {
  const i = data.ideas.find(x => x.id === id) || { title: '', cat: current() === 'someday' && filter || CATS[0], notes: '' };
  openForm('id', i, id);
  $('idea-h').textContent = id ? 'Edit idea' : 'New idea';
  $('id-cat').replaceChildren(...cats().map(c => new Option(c, c)), new Option('New list…', NEW));
  $('id-title').value = i.title; $('id-cat').value = i.cat; $('id-notes').value = i.notes; $('id-new').value = '';
  $('id-del').hidden = !id; newList();
  $('idea-dlg').showModal();
}
function newList() { const n = $('id-cat').value === NEW; $('id-new-l').hidden = !n; $('id-new').required = n; }
function moveStep(by) {
  const a = [...goal(editing).steps], i = a.findIndex(s => s.id === editingStep), j = i + by;
  if (j < 0 || j >= a.length) return toast(by < 0 ? 'Already first.' : 'Already last.');
  change(() => { [a[i], a[j]] = [a[j], a[i]]; goal(editing).steps = a; });
}
const closeAll = () => document.querySelectorAll('dialog[open]').forEach(d => d.close());
const acts = {
  close: closeAll,
  go: d => { location.hash = d.to; },
  'new-event': () => editEvent(), 'edit-event': d => editEvent(d.id),
  'new-goal': () => editGoal(), 'edit-goal': d => editGoal(d.id),
  'edit-step': d => { editing = d.id; editingStep = d.step; $('st-text').value = goal(d.id).steps.find(s => s.id === d.step).text; $('step-dlg').showModal(); },
  'step-up': () => moveStep(-1), 'step-down': () => moveStep(1),
  'del-event': () => { closeAll(); change(() => { data.events = data.events.filter(e => e.id !== editing); }, 'Event deleted'); },
  'del-goal': () => { closeAll(); change(() => { data.goals = data.goals.filter(g => g.id !== editing); }, 'Goal deleted'); },
  'del-step': () => { closeAll(); change(() => { const g = goal(editing); g.steps = g.steps.filter(s => s.id !== editingStep); }, 'Step deleted'); },
  'new-todo': () => editTodo(), 'edit-todo': d => editTodo(d.id),
  'new-idea': () => editIdea(), 'edit-idea': d => editIdea(d.id),
  'del-todo': () => { closeAll(); change(() => { data.todos = data.todos.filter(t => t.id !== editing); }, 'To-do deleted'); },
  'del-idea': () => { closeAll(); change(() => { data.ideas = data.ideas.filter(i => i.id !== editing); }, 'Idea deleted'); },
  'clear-todo': () => change(() => { data.todos = data.todos.filter(t => !t.done); }, 'Done to-dos cleared'),
  'clear-idea': () => change(() => { data.ideas = data.ideas.filter(i => !i.done); }, 'Done ideas cleared'),
  filter: d => { filter = d.cat; render(); },
  'see-cat': d => { filter = d.cat; location.hash = 'someday'; },
  achieve: d => change(() => { goal(d.id).achieved = true; }, 'Goal achieved. Well done!'),
  reopen: d => change(() => { goal(d.id).achieved = false; }),
  month: d => { const x = parse(month + '-01'); x.setMonth(x.getMonth() + +d.n); month = key(x).slice(0, 7); render(); },
  today: () => { picked = today(); month = picked.slice(0, 7); render(); },
  pick: d => { picked = d.day; month = picked.slice(0, 7); render(); document.querySelector(`[data-day="${picked}"]`).focus({ preventScroll: true }); },
  more: () => { showing += 20; render(); },
  undo: () => { const b = undoTo; if (b) change(() => undo(b)); },
  backup: () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.href = url; a.download = `my-home-backup-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
  restore: () => $('restore-file').click(),
  'sign-in': () => { editing = null; $('si-name').value = sync.name; $('si-pass').value = ''; $('si-err').textContent = ''; $('signin-dlg').showModal(); connect().catch(() => {}); },
  leave: () => { leaving = true; render(); }, stay: () => { leaving = false; render(); },
  'sign-out': async () => { forgetShared(); try { await (await connect()).signOut(); } catch {} }
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) acts[b.dataset.act](b.dataset);
  else if (e.target.matches('dialog')) { const r = e.target.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) e.target.close(); }
});
document.addEventListener('change', e => {
  const { goal: g, step, todo, idea } = e.target.dataset, flip = (a, id) => { const x = a.find(y => y.id === id); x.done = !x.done; };
  if (e.target.id === 'id-cat') { newList(); if ($('id-new').required) $('id-new').focus(); }
  if (todo) change(() => flip(data.todos, todo), e.target.checked ? 'To-do done' : 'To-do reopened');
  if (idea) change(() => flip(data.ideas, idea), e.target.checked ? 'Moved to done' : 'Back on the list');
  if (step) change(() => { const s = goal(g).steps.find(x => x.id === step); s.done = !s.done; }, e.target.checked ? 'Step done' : 'Step reopened');
});
document.addEventListener('toggle', e => { if (e.target.id) open[e.target.id] = e.target.open; }, true);
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, v = id => $(id).value.trim();
  if (f.id === 'todo-add') {
    const text = v('add-todo');
    if (!text) return;
    $('add-todo').value = '';
    if (!change(() => { data.todos.push({ id: uid(), text, due: '', done: false }); })) $('add-todo').value = text;
    return $('add-todo').focus();
  }
  if (f.matches('.add')) {
    const id = f.dataset.goal, input = $('add-' + id), text = input.value.trim();
    if (!text) return;
    input.value = '';
    if (!change(() => { goal(id).steps.push({ id: uid(), text, done: false }); })) $('add-' + id).value = text;
    return $('add-' + id).focus();
  }
  if (f.id === 'signin-form') return signIn();
  const need = { 'event-form': 'ev-title', 'goal-form': 'go-title', 'step-form': 'st-text', 'todo-form': 'td-text', 'idea-form': 'id-title' }[f.id];
  if (!v(need)) { $(need).value = ''; return $(need).reportValidity(); }
  let ok;
  if (f.id === 'event-form') {
    const ev = { title: v('ev-title'), date: v('ev-date'), time: v('ev-time'), repeat: v('ev-repeat'), notes: v('ev-notes'), shared: $('ev-share').checked };
    ok = change(() => { put('events', ev); picked = ev.date; month = picked.slice(0, 7); });
  } else if (f.id === 'goal-form') {
    const base = { title: v('go-title'), why: v('go-why'), due: v('go-due'), shared: $('go-share').checked };
    ok = change(() => put('goals', base, { achieved: false,
      steps: $('go-steps').value.split('\n').map(s => s.trim().slice(0, 200)).filter(Boolean).map(text => ({ id: uid(), text, done: false })) }));
  } else if (f.id === 'todo-form') {
    const base = { text: v('td-text'), due: v('td-due'), shared: $('td-share').checked };
    ok = change(() => put('todos', base, { done: false }));
  } else if (f.id === 'idea-form') {
    let cat = $('id-cat').value;
    if (cat === NEW) {
      const name = v('id-new');
      if (!name) { $('id-new').value = ''; return $('id-new').reportValidity(); }
      cat = cats().find(c => c.toLowerCase() === name.toLowerCase()) || name;
    }
    const base = { title: v('id-title'), cat, notes: v('id-notes'), shared: $('id-share').checked };
    ok = change(() => { if (filter) filter = cat; put('ideas', base, { done: false }); });
  } else ok = change(() => { goal(editing).steps.find(s => s.id === editingStep).text = v('st-text'); });
  if (ok) closeAll();
});
async function signIn() {
  const name = $('si-name').value.trim(), err = $('si-err');
  if (!name) { $('si-name').value = ''; return $('si-name').reportValidity(); }
  err.textContent = ''; $('si-go').disabled = true;
  try {
    await (await connect()).signIn($('si-email').value.trim(), $('si-pass').value);
    sync.on = true; sync.name = name; open.sharing = true; saveSync();
    $('si-pass').value = ''; closeAll(); render(); toast('Signed in. You can now share items.'); flush();
  } catch (e) {
    err.textContent = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(e.code) ? 'That email or password is not right.'
      : e.code === 'auth/too-many-requests' ? 'Too many tries. Wait a few minutes.'
      : e.code === 'auth/network-request-failed' || !e.code ? 'Could not connect. Check you are online.' : `Could not sign in (${e.code}).`;
  } finally { $('si-go').disabled = false; }
}
$('restore-file').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!Array.isArray(raw?.events) || !Array.isArray(raw?.goals)) throw 0;
    // Shared items live online, so a backup never overwrites or removes them.
    const next = clean(raw);
    change(() => { for (const k of KINDS) {
      const shared = data[k].filter(x => x.shared);
      data[k] = [...shared, ...next[k].filter(x => sync.on ? !x.shared : true).filter(x => !shared.some(y => y.id === x.id)).map(x => ({ ...x, shared: false }))];
    } }, 'Backup restored');
  } catch { toast('That file is not a My home backup.'); }
});
addEventListener('hashchange', () => { closeAll(); hideToast(); render(); scrollTo(0, 0); });
addEventListener('storage', e => { if (e.key === KEY || e.key === SYNC) { if (e.key === KEY) closeAll(); try { load(); loadSync(); } catch {} render(); } });
addEventListener('online', wake);
// Coming back to the app on a later day shows that day.
let shown = today();
document.addEventListener('visibilitychange', () => {
  wake();
  if (document.hidden || document.querySelector('dialog[open]') || document.activeElement.matches('input')) return;
  if (shown !== today()) { shown = picked = today(); month = picked.slice(0, 7); }
  render();
});
render();
// The first release's offline cache could serve its old script in place of this one; remove that copy.
if ('caches' in self) caches.has('my-home-v1').then(async y => { if (y) { const c = await caches.open('my-home-v1'); await c.delete('app.js'); await c.delete('style.css'); } }).catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (FIREBASE) wake();
