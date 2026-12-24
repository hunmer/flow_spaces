import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import router from '../src/routes/workflow.js';

test('POST preserves workflow ID, rejects collisions and still generates IDs for new workflows', async t => {
  const previous = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  const dir = mkdtempSync(join(tmpdir(), 'workflow-install-'));
  process.env.FLOW_SPACES_WORKFLOWS_DIR = dir;
  const server = express().use(express.json()).use(router).listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port + '/';
  const post = (id?: unknown, name = 'original') => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, name, nodes: [{ id: 'start', type: 'start', data: {} }], edges: [] }),
  });
  const id = 'd88dcb7c-7f5f-47c8-962c-89217a2c0ad6';
  const created = await post(id);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).id, id);
  assert.equal((await post(id, 'replacement')).status, 409);
  assert.equal((await (await fetch(url + id)).json()).name, 'original');
  assert.equal((await post('c6730a9e-4ca1-43c7-a46d-121c7b55df7d')).status, 409);
  for (const invalid of ['', null, 42, '../bad', 'a/b', 'folders', 'a\\b']) {
    assert.equal((await post(invalid)).status, 400);
  }
  const fresh = await post();
  assert.equal(fresh.status, 201);
  assert.match((await fresh.json()).id, /^[a-f0-9-]{36}$/);
});
