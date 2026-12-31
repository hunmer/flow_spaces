import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyDocument, diffDocument, syncSchema, type SyncData, type SyncRequest } from '@flow-spaces/shared';
import { createDocumentSync, rebaseDocument } from '../../../apps/web/src/lib/document-sync.js';
import { syncDocument } from '../src/services/document-sync.js';
import { createProject } from '../src/storage/mini-app-store.js';
import { openDb, closeProjectDbs } from '../src/storage/mini-app-db.js';

const schema = syncSchema({ fields: ['title', 'layout'], collections: { cards: 'id' } });
const initial = { title: 'start', layout: { x: 1, y: 2 }, cards: [
  { id: 'a', form: { text: 'A', hint: 1 } }, { id: 'b', form: { text: 'B' } }, { id: 'c' },
] };

test('ordered ID operations round-trip through JSON and cannot escape the schema', () => {
  const next = { layout: { y: 3 }, cards: [{ id: 'c' }, { id: 'd' }, { id: 'a', form: { text: 'changed' } }] };
  const ops = JSON.parse(JSON.stringify(diffDocument(initial, next, schema)));
  assert.deepEqual(applyDocument(initial, ops, schema), next);
  assert.deepEqual(applyDocument(initial, [{ op: 'replace', data: next }], schema), next);
  assert.equal(initial.cards[0].form?.text, 'A');
  assert.throws(() => applyDocument(initial, [{ op: 'set', field: 'secret', value: true }], schema));
  assert.throws(() => applyDocument(initial, [{ op: 'set', field: 'layout', path: ['__proto__', 'x'], value: true }], schema));
  assert.throws(() => applyDocument(initial, [{ op: 'update', collection: 'cards', id: 'b', changes: { id: 'a' } }], schema));
  assert.throws(() => diffDocument(initial, { cards: [{ id: 1 }, { id: 1 }] }, schema));
});

test('concurrent fields merge, same field overwrites, delete beats a stale edit', () => {
  const a = { ...initial, title: 'first', cards: [{ id: 'a', form: { text: 'A1', hint: 1 } }, initial.cards[2]] };
  const b = { ...initial, title: 'last', cards: [
    { id: 'a', form: { text: 'A', hint: 2 } }, { id: 'b', form: { text: 'B2' } }, { id: 'c', done: true },
  ] };
  const merged = applyDocument(a, diffDocument(initial, b, schema), schema);
  assert.deepEqual(merged, { ...initial, title: 'last', cards: [{ id: 'a', form: { text: 'A1', hint: 2 } }, { id: 'c', done: true }] });
});

test('reopening an inactive document keeps remote edits in local undo snapshots', () => {
  const local = { ...initial, title: 'my edit' };
  const remote = { ...local, cards: [{ id: 'a', form: { text: 'remote', hint: 1 } }, initial.cards[2]] };
  const rebase = rebaseDocument({ ...schema, documentId: 'cards' }, local, remote);
  assert.equal(rebase(local), remote);
  const undo = rebase({ ...initial, selection: 'a' });
  assert.deepEqual(undo, { ...remote, title: initial.title, selection: 'a' });
});

test('pending edits survive remote pushes, lost acknowledgements and reconnect without echo', async t => {
  let value: SyncData = initial, revision = 0, lost = true;
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  const writes: string[] = [];
  const request = async (input: SyncRequest) => {
    if (input.operations) {
      if (!writes.includes(input.requestId!)) {
        value = applyDocument(value, input.operations, schema);
        revision++;
      }
      writes.push(input.requestId!);
      if (lost) { lost = false; await wait; throw Error('offline'); }
    }
    return { data: value, revision };
  };
  let ui: SyncData = initial;
  const doc = createDocumentSync({ documentId: 'test', ...schema, initial, onChange(data) { ui = data; } }, request);
  t.after(doc.api.destroy);
  await doc.api.ready;
  doc.api.update({ ...ui, title: 'local' });
  const remote = [{ op: 'set' as const, field: 'layout', path: ['x'], value: 4 }];
  value = applyDocument(value, remote, schema);
  doc.receive({ revision: ++revision, operations: remote });
  assert.equal(ui.title, 'local');
  assert.deepEqual(ui.layout, { x: 4, y: 2 });
  const saving = doc.api.flush();
  doc.api.update({ ...ui, title: 'typed during save' });
  release();
  await assert.rejects(saving, /offline/);
  value = { ...value, layout: { x: 4, y: 9 } };
  revision++;
  await doc.api.flush();
  assert.equal(writes[0], writes[1]);
  assert.equal(writes.length, 3);
  assert.equal(value.title, 'typed during save');
  assert.deepEqual(ui.layout, { x: 4, y: 9 });
  value = { ...value, title: 'after reconnect' };
  revision += 2;
  doc.receive({ revision });
  await doc.api.flush();
  assert.equal(ui.title, 'after reconnect');
  doc.receive({ revision: 1, operations: remote });
  await doc.api.flush();
  assert.equal(writes.length, 3);
  assert.equal(doc.api.revision, revision);
});

test('adapter commits to the existing database, rolls back a failed write and deduplicates retries', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-adapter-'));
  const original = process.env;
  process.env = { ...original, FLOW_SPACES_DATA_DIR: dir, FLOW_SPACES_MINI_APPS_DIR: join(dir, 'apps') };
  t.after(() => {
    closeProjectDbs('notes');
    process.env = original;
    rmSync(dir, { recursive: true, force: true });
  });
  const app = createProject({ name: 'notes', mainFile: 'index.jsx', type: 'react', allowCollaboration: true,
    files: { 'services/doc.js': `export default { collaborationAdapter({projectId}, ctx) {
      const db = ctx.db('notes')
      return { database: 'notes', schema: { fields: ['title','layout'], collections: { cards: 'id' } },
        read() { return JSON.parse(db.get('SELECT body FROM notes WHERE id=?',[projectId]).body) },
        write(data) {
          db.run('UPDATE notes SET body=? WHERE id=?',[JSON.stringify(data),projectId])
          if(data.title === 'invalid') throw Error('invalid')
        }
      }
    } }` } });
  const db = openDb(app.id, 'notes');
  db.exec('CREATE TABLE notes(id TEXT, body TEXT)');
  db.prepare('INSERT INTO notes VALUES (?,?)').run('project', JSON.stringify(initial));
  const user = { id: 'alice', username: 'alice', displayName: null, role: 'user' as const };
  const send = (body: Partial<SyncRequest>) => syncDocument(app, user, 'project', {
    mode: 'adapter', schema, documentId: 'x', revision: -1, ...body,
  }, () => true);
  const set = (title: string, requestId: string) => send({ requestId, operations: [{ op: 'set', field: 'title', value: title }] });
  await assert.rejects(send({ mode: 'managed' }));
  await assert.rejects(set('invalid', '1'));
  assert.deepEqual(await send({}), { revision: 0, data: initial });
  await set('new', '1');
  await set('newer', '2');
  assert.equal((await set('new', '1')).data?.title, 'newer');
  assert.deepEqual(db.prepare('SELECT revision,body FROM flow_sync_documents').get(), { revision: 2, body: null });
});
