import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

test('MiniApp API exposes only the selected project tools and HTTP call template', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mini-app-api-'));
  const previous = process.env.FLOW_SPACES_MINI_APPS_DIR;
  process.env.FLOW_SPACES_MINI_APPS_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_MINI_APPS_DIR;
    else process.env.FLOW_SPACES_MINI_APPS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const { default: router } = await import('../src/routes/mini-apps.js');
  const { createProject } = await import('../src/storage/mini-app-store.js');
  const input = { type: 'html' as const, mainFile: 'index.html' };
  const demo = createProject({ ...input, name: 'demo', files: {
    'tools.js': 'export default [{ name: "echo", inputSchema: { type: "object", required: ["text"] } }]',
  } });
  const empty = createProject({ ...input, name: 'empty' });
  const server = express().use('/api/mini-apps', router).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const get = (id: string) => fetch(`http://127.0.0.1:${address.port}/api/mini-apps/${id}/api`);
  const { tools, execute } = await (await get(demo.id)).json();
  assert.equal(tools[0].name, 'echo');
  assert.deepEqual(tools[0].inputSchema.required, ['text']);
  assert.deepEqual(execute, {
    method: 'POST',
    path: '/api/plugins/%40flow-spaces%2Fbuiltin/tools/execute',
    body: { name: 'execute_miniapp_tool', args: { miniapp_id: demo.id, toolName: '<name>', params: {} } },
  });
  assert.deepEqual((await (await get(empty.id)).json()).tools, []);
  assert.equal((await get('missing')).status, 404);
});
