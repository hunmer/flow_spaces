import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { WebSocket } from 'ws';
import { register, startSession, logout } from '../src/services/accounts.js';
import { authMiddleware } from '../src/middleware/auth.js';
import { createProject, updateProject } from '../src/storage/mini-app-store.js';
import { closeProjectDbs } from '../src/storage/mini-app-db.js';
import shares from '../src/routes/shares.js';
import messages from '../src/routes/messages.js';
import { createUserSockets, recheckChannels } from '../src/ws/users.js';

test('authenticated inbox, project membership, scoped relays and revocation', { timeout: 15000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-messages-'));
  const original = process.env;
  process.env = { ...original, FLOW_SPACES_DATA_DIR: dir, FLOW_SPACES_MINI_APPS_DIR: join(dir, 'apps') };
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/shares', shares);
  app.use('/api/messages', messages);
  const server = app.listen(0, '127.0.0.1');
  const sockets = createUserSockets();
  server.on('upgrade', (req, stream, head) => sockets.handleUpgrade(req, stream, head, ws => sockets.emit('connection', ws, req)));
  t.after(() => {
    for (const ws of sockets.clients) ws.terminate();
    closeProjectDbs('board');
    sockets.close();
    server.close();
    process.env = original;
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const root = startSession('root');
  for (const id of ['alice', 'bob', 'charlie']) await register(id, 'test-password', id.toUpperCase());
  const alice = startSession('alice'), bob = startSession('bob'), charlie = startSession('charlie');
  async function call(token: string, path: string, body?: object, status = 200) {
    const manage = path === 'share';
    const res = await fetch(origin + '/api/' + (manage ? 'shares/manage/miniapp/board' : 'messages/' + path), {
      method: manage ? 'PUT' : body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    });
    const text = await res.text();
    assert.equal(res.status, status, path + ' ' + text.slice(0, 200));
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
  }
  async function open(token: string) {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws/users?token=' + token);
    const events: any[] = [];
    ws.on('message', bytes => events.push(JSON.parse(bytes.toString())));
    await once(ws, 'open');
    return {
      ws, events, send(event: string, data: object) { ws.send(JSON.stringify({ event, data })); },
      async next(event: string) {
        for (;;) {
          const i = events.findIndex(msg => msg.event === event);
          if (i !== -1) return events.splice(i, 1)[0].data;
          await once(ws, 'message');
        }
      },
    };
  }
  await call('', 'inbox', undefined, 401);
  const guest = await open('invalid');
  assert.equal((await once(guest.ws, 'close'))[0], 4003);
  createProject({ type: 'react', name: 'board', mainFile: 'index.jsx', requireLogin: true,
    files: { 'services/project.js': "export default { collaborationProject: ({ projectId }, ctx) => ctx.user.id === 'alice' && projectId !== 'invalid' }" } });
  const share = await call(root, 'share', { userIds: ['alice', 'bob'] });
  const base = 'apps/board/';
  await call(alice, base + 'users', undefined, 403);
  updateProject('board', { allowCollaboration: true });
  assert.deepEqual((await call(alice, base + 'users')).map((u: any) => u.id), ['root', 'bob']);
  const project = { projectId: 'p', title: '夜航', userIds: ['bob', 'bob'] };
  await call(alice, base + 'projects', { ...project, userIds: ['charlie'] }, 403);
  await call(bob, base + 'projects', { ...project, userIds: ['alice'] }, 403);
  await call(alice, base + 'projects', { ...project, projectId: 'invalid' }, 403);
  const b = await open(bob);
  await call(alice, base + 'projects', project);
  const invite = await b.next('inbox');
  await call(alice, base + 'projects', project);
  assert.equal((await call(root, base + 'projects/p')).member, false);
  assert.equal((await call(bob, base + 'projects/p')).member, true);
  const page = await call(bob, 'inbox');
  assert.equal(page.unread, 1);
  assert.deepEqual(invite, { id: page.messages[0].id, sender: 'alice', body: page.messages[0].body,
    source: 'board', href: '/share/' + share.key + '?boardId=p' });
  assert.equal((await call(bob, 'unread')).unread, 1);
  assert.equal(page.messages[0].href, '/share/' + share.key + '?boardId=p');
  assert.match(page.messages[0].body, /已加入 ALICE 的协同项目「夜航」/);
  await call(alice, 'read', { id: page.messages[0].id });
  assert.equal((await call(bob, 'inbox')).unread, 1);
  await call(bob, 'read', { id: 'all' });
  // Neither a repeated invitation nor marking read may trigger another notification.
  assert.equal(await b.next('inbox'), null);
  assert.equal((await call(bob, 'inbox')).unread, 0);
  await call(charlie, 'send', { to: 'bob', appId: 'board', body: 'fake' }, 403);
  const a = await open(alice), c = await open(root);
  await call(alice, 'send', { to: 'bob', appId: 'board', body: 'hi', sender: 'root' });
  const notice = await b.next('inbox');
  const latest = (await call(bob, 'inbox')).messages[0];
  assert.equal(latest.sender, 'alice');
  assert.equal(latest.source, 'board');
  assert.deepEqual(notice, { id: latest.id, body: 'hi', source: 'board', sender: 'alice', href: '/share/' + share.key });
  await call(bob, 'read', { id: notice.id });
  assert.equal(await b.next('inbox'), null);
  assert.equal((await call(bob, 'unread')).unread, 0);
  await call(alice, 'send', { to: 'root', body: 'plain' });
  const plain = await c.next('inbox');
  assert.deepEqual(plain, { id: (await call(root, 'inbox')).messages[0].id, sender: 'alice', body: 'plain' });
  const room = { appId: 'board', projectId: 'p', group: 'editor', cursors: true };
  c.send('join', room);
  await c.next('denied');
  a.send('join', room);
  assert.equal((await a.next('presence')).users.length, 1);
  b.send('join', { ...room, group: 'other' });
  assert.equal((await a.next('presence')).users.length, 2);
  await b.next('presence');
  const path = base + 'projects/p/sync';
  const read = { documentId: 'doc', mode: 'managed', schema: { fields: ['title'], collections: {} }, revision: -1 };
  await call(root, path, read, 403);
  await call(bob, base + 'projects/other/sync', read, 403);
  assert.equal((await call(bob, path, { ...read, initial: { title: 'A', local: true } })).data.local, undefined);
  const change = { ...read, requestId: '1', revision: 0, operations: [{ op: 'set', field: 'title', value: 'B' }] };
  assert.equal((await call(alice, path, change)).revision, 1);
  assert.equal((await a.next('document')).revision, 1);
  // Document state crosses cursor groups. Untrusted user messages cannot forge revision events.
  assert.equal((await b.next('document')).operations[0].value, 'B');
  a.send('document', { ...room, revision: 99 });
  assert.equal((await call(bob, path, read)).data.title, 'B');
  assert.equal((await call(alice, path, change)).revision, 1);
  assert.equal((await call(bob, path, { ...read, documentId: 'another' })).revision, 0);
  await call(bob, path, { ...read, schema: { fields: ['other'], collections: {} } }, 400);
  const point = { ...room, payload: { x: 0.3, y: 0.5 } };
  a.send('cursor', point);
  a.send('message', { ...room, payload: 'wrong group' });
  a.send('direct', { to: 'bob', from: 'root', payload: { hi: true } });
  assert.equal((await b.next('direct')).from.id, 'alice');
  assert.equal(b.events.length, 0);
  b.send('join', { ...room, cursors: false });
  await b.next('presence');
  a.send('cursor', point);
  a.send('message', { ...room, payload: { clip: 2 } });
  assert.deepEqual((await b.next('message')).payload, { clip: 2 });
  assert.equal(b.events.length, 0);
  b.send('cursors', { ...room, enabled: true });
  b.send('message', { ...room, payload: true });
  await a.next('message');
  a.send('cursor', { ...point, projectId: 'another' });
  a.send('cursor', { ...point, payload: { x: -1, y: 3 } });
  a.send('cursor', point);
  assert.deepEqual((await b.next('cursor')).payload, point.payload);
  a.send('leave', {});
  assert.equal((await b.next('cursor')).payload, null);
  assert.equal((await b.next('presence')).users.length, 1);
  const memberPath = base + 'projects/p/members';
  const closePath = base + 'projects/p/close';
  assert.deepEqual(await call(alice, base + 'projects/p'), { member: true, owner: true, userIds: ['bob'] });
  assert.deepEqual(await call(bob, base + 'projects/p'), { member: true, owner: false });
  await call(bob, memberPath, project, 403);
  await call(bob, closePath, {}, 403);
  await call(alice, memberPath, { ...project, userIds: [] }, 400);
  await call(alice, memberPath, { ...project, userIds: ['charlie'] }, 403);
  const expanded = { title: project.title, userIds: ['bob', 'root'] };
  const count = (await call(root, 'unread')).unread;
  await call(alice, memberPath, expanded);
  await call(alice, memberPath, expanded);
  assert.equal((await call(root, 'unread')).unread, count + 1);
  assert.equal((await call(bob, 'unread')).unread, 0);
  await call(alice, memberPath, { ...expanded, userIds: ['root'] });
  await b.next('denied');
  await call(bob, path, read, 403);
  a.send('join', room);
  await a.next('presence');
  await call(alice, closePath, {});
  await a.next('denied');
  await call(alice, path, read, 403);
  assert.deepEqual(await call(alice, base + 'projects/p'), { member: false, owner: false });
  await call(alice, memberPath, expanded, 403);
  assert.equal((await call(root, base + 'projects/p')).member, false);
  await call(alice, base + 'projects', project);
  assert.equal((await call(alice, path, read)).data.title, 'B');
  b.send('join', room);
  await b.next('presence');
  await call(root, 'share', { userIds: ['alice'] });
  await b.next('denied');
  await call(bob, path, read, 403);
  assert.equal((await call(bob, 'inbox')).messages[1].href, undefined);
  a.events.length = 0;
  a.send('join', room);
  await a.next('presence');
  updateProject('board', { allowCollaboration: false });
  recheckChannels();
  await a.next('denied');
  logout(alice);
  await once(a.ws, 'close');
});
