import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { authMiddleware, verifyToken } from '../src/middleware/auth.js';
import auth from '../src/routes/auth.js';
import account from '../src/routes/account.js';
import shares from '../src/routes/shares.js';
import { createProject, getProjectDir, updateProject, writeAgentsConfig, listChatSessions } from '../src/storage/mini-app-store.js';
import { createWorkflow, updateWorkflow } from '../src/storage/workflow-store.js';
import { onSessionRevoked } from '../src/services/accounts.js';

test('anonymous, registered, promoted and root sharing access', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-accounts-'));
  const original = process.env;
  process.env = { ...original, FLOW_SPACES_DATA_DIR: dir, FLOW_SPACES_MINI_APPS_DIR: join(dir, 'apps'),
    FLOW_SPACES_WORKFLOWS_DIR: join(dir, 'flows'), FLOW_SPACES_PASSWORD: '', FLOW_SPACES_TOKEN: '' };
  const app = express();
  app.use(express.json());
  app.use('/api', authMiddleware);
  app.use('/api/auth', auth);
  app.use('/api/account', account);
  app.use('/api/shares', shares);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    process.env = original;
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  async function call(path: string, token = '', method = 'GET', body?: object, expected = 200) {
    const res = await fetch('http://127.0.0.1:' + addr.port + '/api/' + path, {
      method, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    });
    const text = await res.text();
    assert.equal(res.status, expected, method + ' ' + path + ' ' + text.slice(0, 80));
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
  }
  assert.equal(verifyToken(null), false);
  const guest = { id: null, username: null, displayName: null, role: 'guest' };
  assert.deepEqual(await call('auth/me'), guest);
  await call('account/profile', '', 'PUT', { name: '访客' }, 401);
  await call('auth/login', '', 'POST', { password: '' }, 400);
  const root = (await call('auth/login', '', 'POST', { password: 'admin123' })).token;
  process.env.FLOW_SPACES_PASSWORD = 'custom-password';
  await call('auth/login', '', 'POST', { password: 'admin123' }, 403);
  await call('auth/login', '', 'POST', { password: 'custom-password' });
  assert.equal(verifyToken(root), true);
  const credentials = { username: 'Alice', password: 'test-password', role: 'root', displayName: '  爱丽丝  ' };
  const { token, user } = await call('auth/register', '', 'POST', credentials);
  assert.deepEqual(user, { id: 'alice', username: 'alice', displayName: '爱丽丝', role: 'user' });
  // A fresh process has no in-memory state. Advance its clock beyond the old TTL.
  const checkSession = () => JSON.parse(execFileSync(process.execPath, [
    '--import', 'tsx', '--input-type=module', '-e', `
      import { currentUser } from '${new URL('../src/services/accounts.ts', import.meta.url).href}';
      const future = Date.now() + 365 * 86400000;
      Date.now = () => future;
      console.log(JSON.stringify(currentUser(process.env.TEST_SESSION)));
    `,
  ], { encoding: 'utf8', env: { ...process.env, TEST_SESSION: token } }));
  assert.deepEqual(checkSession(), user);
  await call('account/profile', root, 'PUT', { name: '管理员' });
  await call('account/profile', token, 'PUT', { username: 'root', displayName: '新名字' });
  assert.deepEqual(checkSession(), { ...user, displayName: '新名字' });
  assert.equal((await call('auth/me', root)).displayName, '管理员');
  assert.equal((await call('auth/users', root))[1].displayName, '新名字');
  await call('account/profile', token, 'PUT', { name: 'a'.repeat(33) }, 400);
  await call('account/profile', token, 'PUT', { name: ' ' });
  assert.equal((await call('account/profile', token)).name, 'alice');
  assert.deepEqual(await call('auth/me', token), { ...user, displayName: null });
  assert.equal(readFileSync(join(dir, 'accounts.json'), 'utf8').includes(credentials.password), false);
  await call('auth/register', '', 'POST', credentials, 409);
  await call('auth/register', '', 'POST', { ...credentials, username: 'ROOT' }, 400);
  await call('auth/login', '', 'POST', { ...credentials, password: 'wrong' }, 403);
  await call('auth/users/alice', token, 'PUT', { role: 'root' }, 403);
  await call('mini-apps/test/src/file/index.js', '', 'GET', undefined, 401);
  await call('workflows', token, 'GET', undefined, 403);
  const bob = (await call('auth/register', '', 'POST', { username: 'bob', password: credentials.password })).token;
  assert.equal((await call('auth/me', bob)).displayName, null);
  await call('auth/users/bob', root, 'PUT', { role: 'admin' });
  assert.equal(verifyToken(bob), false);
  await call('auth/users/alice', bob, 'PUT', { role: 'admin' }, 403);
  await call('account/avatar', '', 'DELETE', undefined, 401);
  const avatar = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  async function uploadImage(data: Buffer, session = token) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(data)], { type: 'image/png' }), 'avatar.png');
    return fetch('http://127.0.0.1:' + addr.port + '/api/account/avatar', {
      method: 'POST', headers: { Authorization: 'Bearer ' + session }, body: form,
    });
  }
  assert.equal((await uploadImage(Buffer.from('invalid'))).status, 400);
  const upload = await uploadImage(avatar);
  assert.equal(upload.status, 200);
  const { url } = await upload.json();
  assert.equal((await call('account/profile', token)).avatarUrl, url);
  assert.equal((await call('account/profile', root)).avatarUrl, null);
  await call('account/avatar', bob, 'DELETE');
  assert.equal(await call(url.slice(5)), avatar.toString());
  await call('account/avatar', token, 'DELETE');
  await call(url.slice(5), '', 'GET', undefined, 404);
  assert.equal((await call('account/profile', token)).avatarUrl, null);
  await call('shares/mini-apps', '', 'GET', undefined, 401);
  const wf = { id: 'wf', name: 'test', nodes: [{ id: 'one', type: 'test', label: 'start',
    position: { x: 0, y: 0 }, data: { secret: 'hidden' } }], edges: [], folderId: null,
    createdAt: 1, updatedAt: 1, published: false };
  createWorkflow(wf);
  await call('shares/manage/workflow/wf', root, 'PUT', { role: 'guest' }, 409);
  updateWorkflow({ ...wf, published: true });
  createProject({ name: 'app', mainFile: 'index.html', type: 'html', files: { 'index.html': 'test', 'sub/a.js': 'hello',
    'services/stats.js': 'export default { getSharedStats: (range, ctx) => ({ ...range, user: ctx.user.id }) }',
  } });
  writeFileSync(join(getProjectDir('app'), 'avatar.png'), avatar);
  writeFileSync(join(getProjectDir('app'), 'cover.png'), avatar);
  updateProject('app', { icon: '🎨', tags: ['design'] });
  const card = { id: 'app', name: 'app', icon: '🎨', tags: ['design'],
    avatarUrl: '/api/shares/mini-apps/app/avatar', backgroundUrl: '/api/shares/mini-apps/app/background' };
  const background = card.backgroundUrl.slice(5);
  await call(background, '', 'GET', undefined, 401);
  await call(background, token, 'GET', undefined, 404);
  assert.equal(await call(background, root), avatar.toString());
  assert.deepEqual(await call('shares/mini-apps', root), [{ ...card, href: '/mini-apps-preview/app' }]);
  assert.deepEqual(await call('shares/mini-apps', token), []);
  for (const resource of ['workflow/wf', 'miniapp/app']) {
    const manage = 'shares/manage/' + resource;
    await call(manage, token, 'PUT', { role: 'guest' }, 403);
    await call(manage, root, 'PUT', { role: 'invalid' }, 400);
    let path = '';
    let asset = '';
    for (const [level, role] of ['guest', 'user', 'admin', 'root'].entries()) {
      const link = await call(manage, root, 'PUT', { role });
      path ||= 'shares/' + link.key;
      assert.equal(path, 'shares/' + link.key);
      for (const [rank, session] of ['', token, bob, root].entries()) {
        const view = await call(path, session, 'GET', undefined, rank >= level ? 200 : rank ? 403 : 401);
        assert.equal(JSON.stringify(view).includes('hidden'), false);
        if (session && session !== root && resource === 'miniapp/app') {
          assert.deepEqual(await call('shares/mini-apps', session),
            rank >= level ? [{ ...card, href: '/share/' + link.key }] : []);
          for (const url of [card.avatarUrl, card.backgroundUrl]) {
            const image = await call(url.slice(5), session, 'GET', undefined, rank >= level ? 200 : 404);
            if (rank >= level) assert.equal(image, avatar.toString());
          }
        }
        if (view.ticket && rank === 0) {
          asset = 'shares/assets/' + view.ticket + '/sub/a.js';
          assert.equal(await call(asset), 'hello');
        }
      }
      if (asset && level === 0) {
        updateProject('app', { enabled: false });
        await call(background, token, 'GET', undefined, 404);
        assert.deepEqual(await call('shares/mini-apps', token), []);
        assert.deepEqual(await call('shares/mini-apps', root), []);
        assert.deepEqual(await call(path, '', 'GET', undefined, 403), { disabled: true });
        await call(asset, '', 'GET', undefined, 403);
        await call('shares/preview/app', root, 'POST', {}, 403);
        updateProject('app', { enabled: true });
        await call(path);
        updateProject('app', { requireLogin: true });
        assert.equal((await call(path, '', 'GET', undefined, 401)).requireLogin, true);
        await call(asset, '', 'GET', undefined, 403);
        const stats = path + '/stats?start=1&end=5&user=root&name=videoQueue';
        await call(stats, '', 'GET', undefined, 401);
        assert.deepEqual(await call(stats, token), { start: 1, end: 5, user: 'alice' });
        const signed = await call(path, token);
        assert.equal(await call('shares/assets/' + signed.ticket + '/sub/a.js'), 'hello');
        await call(manage, root, 'PUT', { role: 'admin' });
        await call(stats, token, 'GET', undefined, 403);
        await call(manage, root, 'PUT', { role: 'guest' });
        updateProject('app', { requireLogin: false });
        await call(stats, token, 'GET', undefined, 403);
        await call(path);
      }
      if (asset && level > 0) await call(asset, '', 'GET', undefined, 403);
    }
    for (const userIds of [[], ['missing'], [null], 'alice']) {
      await call(manage, root, 'PUT', { userIds, role: 'guest' }, 400);
    }
    const selected = await call(manage, root, 'PUT', { userIds: ['alice', 'bob', 'alice'] });
    assert.equal('shares/' + selected.key, path);
    assert.deepEqual((await call(manage, root)).userIds, ['alice', 'bob']);
    assert.equal((await call(path, '', 'GET', undefined, 401)).requireLogin, true);
    assert.equal((await call(path, root, 'GET', undefined, 403)).restricted, true);
    await call(path, bob);
    const granted = await call(path, token);
    assert.equal(granted.userIds, undefined);
    if (resource === 'miniapp/app') {
      updateProject('app', { requireLogin: true });
      await call(path + '/stats?start=1&end=5', token);
      assert.equal((await call('shares/mini-apps', token)).length, 1);
      await call('shares/assets/' + granted.ticket + '/sub/a.js', token);
    }
    await call(manage, root, 'PUT', { userIds: ['bob'] });
    assert.deepEqual(await call(path, token, 'GET', undefined, 403), { restricted: true, requireLogin: false });
    await call(path, bob);
    if (resource === 'miniapp/app') {
      assert.deepEqual(await call('shares/mini-apps', token), []);
      await call(background, token, 'GET', undefined, 404);
      await call(path + '/stats?start=1&end=5', token, 'GET', undefined, 403);
      await call('shares/assets/' + granted.ticket + '/sub/a.js', token, 'GET', undefined, 403);
    }
    assert.equal((await call(manage, root, 'PUT', { role: 'user' })).userIds, undefined);
    await call(path, token);
    if (resource === 'workflow/wf') {
      updateWorkflow(wf);
      await call(path, root, 'GET', undefined, 404);
    }
    await call(manage, root, 'DELETE');
    await call(path, root, 'GET', undefined, 404);
  }
  assert.deepEqual(await call('shares/mini-apps', bob), []);
  await call(background, bob, 'GET', undefined, 404);
  createProject({ name: 'settings', type: 'react', mainFile: 'index.jsx',
    adminView: { file: 'admin.html', actions: ['save'] },
    files: { 'index.jsx': 'test', 'admin.html': '<b>settings</b>',
      'services/actions.js': 'export default { save: (args, ctx) => ctx.user.role, other: () => 1, sharedWorkspace: (_, ctx) => ctx.user.id, sharedMedia: path => path }' } });
  const viewPath = 'shares/mini-apps/settings/admin-view';
  await call(viewPath, bob, 'POST', {}, 404);
  const settingsLink = await call('shares/manage/miniapp/settings', root, 'PUT', { role: 'user' });
  assert.equal((await call('shares/mini-apps', token))[0].hasAdminView, undefined);
  assert.equal((await call('shares/mini-apps', bob))[0].hasAdminView, true);
  assert.equal((await call('shares/' + settingsLink.key, token)).files['admin.html'], undefined);
  await call(viewPath, token, 'POST', { action: 'save' }, 403);
  await call(viewPath, '', 'POST', {}, 401);
  assert.deepEqual(await call(viewPath, bob, 'POST', {}), { html: '<b>settings</b>' });
  assert.deepEqual(await call(viewPath, root, 'POST', { action: 'save' }), { result: 'root' });
  assert.deepEqual(await call(viewPath, bob, 'POST', { action: 'save', params: { role: 'root' } }), { result: 'admin' });
  await call(viewPath, bob, 'POST', { action: 'other' }, 403);
  const shareUrl = 'shares/' + settingsLink.key;
  const rpc = shareUrl + '/workspace';
  await call(rpc, token, 'POST', {}, 403);
  const agentId = 'storyboard-assistant';
  const assistantUrl = shareUrl + '/assistant';
  const agentSettings = { requireLogin: true, enableAgents: true, agents: [{ id: agentId }], agentPermissions: ['Files'] };
  updateProject('settings', agentSettings);
  writeAgentsConfig('settings', [{ id: agentId, name: '分镜助手', apiKey: 'private', tools: { api: true, plugin: true } },
    { id: 'undeclared', name: '隐藏助手' }]);
  writeFileSync(join(getProjectDir('settings'), 'src', 'api.js'),
    "export default { get_storyboard: (input, ctx) => ctx.requestClient('video_storyboard', input, 3000), read: (_, ctx) => ctx.readConfig('hidden') }");
  await call('shares/manage/miniapp/settings', root, 'PUT', { userIds: ['alice'] });
  await call(rpc, '', 'POST', {}, 401);
  await call(rpc, bob, 'POST', {}, 403);
  assert.deepEqual(await call(rpc, token, 'POST', { action: 'save', user: { id: 'root' } }), { result: 'alice' });
  const media = 'shares/media/' + (await call(shareUrl, token)).workspaceTicket + '?path=';
  mkdirSync(join(getProjectDir('settings'), 'data'), { recursive: true });
  writeFileSync(join(getProjectDir('settings'), 'data', 'test.txt'), 'ok');
  assert.equal(await call(media + 'test.txt'), 'ok');
  await call(media + '../src/admin.html', '', 'GET', undefined, 404);
  const assistant = (session: string, action: string, args = {}, status = 200) =>
    call(assistantUrl, session, 'POST', { action, agentId, sessionId: 'test', ...args }, status);
  assert.equal((await call(shareUrl, token)).allowAssistant, false);
  await assistant(token, 'list', {}, 403);
  await call('shares/manage/miniapp/settings', root, 'PUT', { userIds: ['alice'], allowAssistant: true });
  assert.equal((await call(shareUrl, token)).allowAssistant, true);
  await assistant('', 'list', {}, 401);
  await assistant(bob, 'list', {}, 403);
  assert.deepEqual((await assistant(token, 'list')).agents, [{ id: agentId, name: '分镜助手', suggestions: [] }]);
  await assistant(token, 'chat', { agentId: 'undeclared', message: 'hello' }, 403);
  await assistant(token, 'reset', {}, 400);
  await call('mini-apps/settings/agents/' + agentId, token, 'GET', undefined, 403);
  await call('shares/manage/miniapp/settings', root, 'PUT', { userIds: ['alice', 'bob'], allowAssistant: true });
  const { LangChainRuntime } = await import('../src/adapters/agent-runtime.js');
  const mock = t.mock.method(LangChainRuntime.prototype, 'execute', async (_prompt, _cwd, options) => {
    const tools = options.functionTools;
    assert.deepEqual(tools.map(tool => tool.name), ['askUserQuestions', 'get_mini_app_tools', 'get_storyboard', 'read']);
    assert.equal((await tools[1].execute({ projectId: 'other' })).projectId, 'settings');
    await assert.rejects(tools[3].execute({}), /无权/);
    const result = await tools[2].execute({ clip: 1 });
    options.onEvent({ type: 'output', line: result.title });
    return { success: true, summary: 'ok', output: [], artifacts: [] };
  });
  const sendChat = () => fetch('http://127.0.0.1:' + addr.port + '/api/' + assistantUrl, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, action: 'chat', message: '读取分镜', sessionId: 'test' }),
  });
  const stream = await sendChat();
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  let events = '';
  while (!events.includes('\n\n')) {
    const chunk = await reader.read();
    if (chunk.done) break;
    events += chunk.value;
  }
  assert.match(events, /^event: client_request/);
  const { requestId } = JSON.parse(events.split('data: ')[1]);
  const reply = { requestId, ok: true, result: { title: '当前分镜' } };
  await assistant(bob, 'respond', reply, 404);
  await assistant(token, 'respond', reply);
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    events += chunk.value;
  }
  assert.match(events, /event: done/);
  assert.equal((await assistant(token, 'history')).messages[1].content, '当前分镜');
  assert.deepEqual((await assistant(bob, 'sessions')).sessions, []);
  assert.deepEqual((await assistant(bob, 'history')).messages, []);
  assert.deepEqual(listChatSessions('settings'), []);
  const running = await sendChat();
  await call('shares/manage/miniapp/settings', root, 'PUT', { userIds: ['alice'], allowAssistant: false });
  assert.match(await running.text(), /助手授权已失效/);
  mock.mock.restore();
  await assistant(token, 'history', {}, 403);
  await assistant(token, 'chat', { message: 'hi' }, 403);
  await call('shares/manage/miniapp/settings', root, 'PUT', { userIds: ['bob'] });
  await call(rpc, token, 'POST', {}, 403);
  await call(media + 'test.txt', '', 'GET', undefined, 403);
  await call('shares/manage/miniapp/settings', root, 'DELETE');
  await call(rpc, bob, 'POST', {}, 404);
  await call(viewPath, bob, 'POST', { action: 'save' }, 404);
  await call('auth/users/alice', '', 'DELETE', undefined, 401);
  await call('auth/users/bob', token, 'DELETE', undefined, 403);
  await call('auth/users/alice', bob, 'DELETE', undefined, 403);
  await call('auth/users/alice', root, 'PUT', { role: 'root' });
  await call('auth/users/alice', token, 'DELETE', undefined, 403);
  await call('auth/users/root', token, 'DELETE', undefined, 403);
  assert.equal(verifyToken(token), true);
  let closed = false;
  onSessionRevoked(token, () => { closed = true; });
  await call('auth/users/alice', root, 'PUT', { role: 'user' });
  assert.equal(closed, true);
  assert.equal(verifyToken(token), false);
  await call('auth/logout', token, 'POST', {}, 204);
  assert.deepEqual(checkSession(), guest);
  assert.equal((await call('auth/me', token)).role, 'guest');
  const login = await call('auth/login', '', 'POST', credentials);
  assert.equal(login.user.role, 'user');
  const change = { currentPassword: credentials.password, newPassword: 'changed-password', username: 'bob' };
  await call('auth/password', '', 'PUT', change, 401);
  await call('auth/password', login.token, 'PUT', { ...change, newPassword: 'short' }, 400);
  await call('auth/password', login.token, 'PUT', { ...change, currentPassword: 'wrong' }, 403);
  await call('auth/password', login.token, 'PUT', change, 204);
  await call('auth/login', '', 'POST', credentials, 403);
  await call('auth/login', '', 'POST', { ...credentials, password: change.newPassword });
  await call('auth/login', '', 'POST', { ...credentials, username: 'bob' });
  await call('auth/password', root, 'PUT', change, 409);
  process.env.FLOW_SPACES_PASSWORD = '';
  await call('auth/password', root, 'PUT', { ...change, currentPassword: 'admin123' }, 204);
  await call('auth/login', '', 'POST', { password: 'admin123' }, 403);
  await call('auth/login', '', 'POST', { password: change.newPassword });

  const second = await call('auth/login', '', 'POST', { ...credentials, password: change.newPassword });
  const { url: deletedAvatar } = await (await uploadImage(avatar, second.token)).json();
  let disconnected = false;
  onSessionRevoked(second.token, () => { disconnected = true; });
  await call('auth/users/alice', root, 'DELETE', undefined, 204);
  assert.equal(disconnected, true);
  assert.deepEqual(await call('auth/me', second.token), guest);
  assert.deepEqual(await call('auth/me', login.token), guest);
  assert.equal((await call('auth/me', bob)).role, 'admin');
  assert.deepEqual((await call('auth/users', root)).map((u: { username: string }) => u.username), ['root', 'bob']);
  await call(deletedAvatar.slice(5), '', 'GET', undefined, 404);
  await call('auth/login', '', 'POST', { ...credentials, password: change.newPassword }, 403);
  await call('auth/register', '', 'POST', credentials, 409);
  await call('auth/users/alice', root, 'DELETE', undefined, 404);
  await call('auth/users/bob', root, 'DELETE', undefined, 204);
});
