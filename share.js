'use strict';
// How shared items are turned into online records and changes. No network code here.
const KINDS = ['events', 'goals', 'todos', 'ideas'];

/** Steps become a map so two people can tick different steps at the same time. */
function encode(kind, x) {
  const { id, shared, steps, ...rest } = x;
  return { kind, ...rest, ...(steps && { steps: Object.fromEntries(steps.map((s, pos) => [s.id, { text: s.text, done: s.done, pos }])) }) };
}
/** Returns a checked item, or undefined if the record is not one this app understands. */
function decode(id, d) {
  if (!KINDS.includes(d?.kind)) return;
  const steps = Object.entries(d.steps || {}).map(([sid, s]) => ({ ...s, id: sid })).sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
  return clean({ [d.kind]: [{ ...d, id, steps, shared: true }] })[d.kind][0];
}
/** Every item that differs between two states. */
function touched(before, after) {
  return KINDS.flatMap(kind => [...new Set([...before[kind], ...after[kind]].map(x => x.id))].map(id => {
    const index = before[kind].findIndex(x => x.id === id);
    return { kind, id, index, was: before[kind][index], now: after[kind].find(x => x.id === id) };
  }).filter(t => JSON.stringify(t.was) !== JSON.stringify(t.now)));
}
/** The online operation for one touched item, if it is shared. Updates carry only the changed fields; null removes one. */
function operation({ kind, id, was, now }) {
  const op = { n: uid(), id };
  if (now?.shared && !was?.shared) return { ...op, type: 'set', doc: encode(kind, now) };
  if (!was?.shared) return;
  if (!now?.shared) return { ...op, type: 'delete' };
  const a = encode(kind, was), b = encode(kind, now), fields = {};
  for (const k in b) if (k !== 'steps' && a[k] !== b[k]) fields[k] = b[k];
  for (const s in a.steps) if (!b.steps[s]) fields[`steps.${s}`] = null;
  for (const s in b.steps) {
    if (!a.steps[s]) fields[`steps.${s}`] = b.steps[s];
    else for (const k in b.steps[s]) if (a.steps[s][k] !== b.steps[s][k]) fields[`steps.${s}.${k}`] = b.steps[s][k];
  }
  if (Object.keys(fields).length) return { ...op, type: 'update', fields };
}
/** Apply one operation to a Map of online records. */
function applyOperation(docs, op) {
  if (op.type === 'delete') docs.delete(op.id);
  else if (op.type === 'set') docs.set(op.id, structuredClone(op.doc));
  else if (docs.has(op.id)) {
    const d = structuredClone(docs.get(op.id));
    for (const [path, v] of Object.entries(op.fields)) {
      const keys = path.split('.'), last = keys.pop();
      let at = d;
      for (const k of keys) at = at[k] ??= {};
      if (v === null) delete at[last]; else at[last] = structuredClone(v);
    }
    docs.set(op.id, d);
  }
}
