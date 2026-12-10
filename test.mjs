// node test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');

// server
const src = read('sync/worker.js').replace(/^import \{ DurableObject.*$/m, 'class DurableObject { constructor(ctx) { this.ctx = ctx; } }');
const { Board } = await import('data:text/javascript,' + encodeURIComponent(src));
const m = {};
const board = new Board({ storage: { get: async k => structuredClone(m[k]), put: async o => Object.assign(m, structuredClone(o)) } });
const post = (ops, ms = 0) => board.fetch({ method: 'POST', json: () => new Promise(r => setTimeout(() => r({ ops }), ms)) });
const put = id => ({ t: 'put', a: { id, name: id } });
await Promise.all([post([put('A')], 5), post([put('B')], 10)]);
assert.deepEqual(m.doc.athletes.map(a => a.id).sort(), ['A', 'B'], 'two edits at once both stay');
assert.equal(m.doc.rev, 2);
assert.equal((await post(Array.from({ length: 501 }, (_, i) => put('x' + i)))).status, 413);
assert.equal(m.doc.athletes.length, 2, 'oversize batch changes nothing');

// public view: whole list readable, no code needed, nothing writable
const { default: worker } = await import('data:text/javascript,' + encodeURIComponent(src));
const env = { BOARD: { idFromName: n => n, get: () => ({ fetch: async () => Response.json({ eventId: '1', eventName: 'E', folders: [1], athletes: [{ id: '1', name: 'a', folderId: 'f1', tag: 'T', pkg: 'P' }] }) }) } };
const view = await (await worker.fetch(new Request('https://x/view'), env)).json();
assert.deepEqual(view, { eventId: '1', eventName: 'E', folders: [1], athletes: [{ id: '1', name: 'a', folderId: 'f1', tag: 'T', pkg: 'P' }] });
assert.equal((await worker.fetch(new Request('https://x/board'), env)).status, 401, 'full board still needs the code');
assert.equal((await worker.fetch(new Request('https://x/view', { method: 'POST' }), env)).status, 404, 'view cannot write');

// app: functions cut out of index.html
const html = read('index.html');
const cut = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert(a >= 0 && b > a, from); return html.slice(a, b); };
const { diffOps, applyOps } = new Function(cut('const aKey', 'async function postBoard') + 'return {diffOps, applyOps};')();
const doc = athletes => ({ eventId: '1', eventName: 'E', folders: [{ id: 'f1', name: 'P', color: '#000000' }], athletes });
const a = { id: '1', name: 'a', folderId: 'f1' }, b = { id: '2', name: 'b', folderId: 'f1' };
const ops = diffOps(doc([a]), doc([{ ...a, tag: 'T' }, b]));
assert.deepEqual(applyOps(doc([a]), ops), doc([{ ...a, tag: 'T' }, b]));
assert.deepEqual(diffOps(doc([a, b]), doc([b])), [{ t: 'del', id: '1' }]);

const S = { eventId: '1', cache: { 7: { matches: ['saved'], at: 1 } } };
let parsed = [];
const loadMatches = new Function('S', 'getDoc', 'parseMatches', cut('async function loadMatches', 'async function refreshAll') + 'return loadMatches;')(S, async () => null, () => parsed);
await assert.rejects(loadMatches('7'), /no fight list/);
assert.deepEqual(S.cache[7], { matches: ['saved'], at: 1 }, 'bad page keeps saved fights');
parsed = ['new'];
await loadMatches('7');
assert.deepEqual(S.cache[7].matches, ['new']);
console.log('ok');
