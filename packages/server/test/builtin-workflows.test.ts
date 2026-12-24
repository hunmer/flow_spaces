import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import router from '../src/routes/workflow.js';
import * as workflows from '../src/services/workflow.js';
import * as store from '../src/storage/workflow-store.js';

const id = 'c6730a9e-4ca1-43c7-a46d-121c7b55df7d';

test('batch upload is available in an empty workspace and protected across deletion paths', async t => {
  const previous = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  const dir = mkdtempSync(join(tmpdir(), 'builtin-workflows-'));
  process.env.FLOW_SPACES_WORKFLOWS_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  const upload = workflows.getWorkflow(id)!;
  assert.equal(upload.isBuiltin, true);
  assert.equal(upload.name, '批量上传文件');
  assert.equal(workflows.validateDAG(upload), null);
  assert.deepEqual(upload.enabledPlugins, ['workflow.tencent-cos']);
  const start = upload.nodes.find(node => node.type === 'start' && !node.composite);
  const end = upload.nodes.find(node => node.type === 'end' && !node.composite);
  assert.equal(start?.data.inputFields[0].key, 'urls');
  assert.equal(end?.data.outputs[0].key, 'urls');

  const app = express().use('/workflows', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await fetch(`http://127.0.0.1:${address.port}/workflows/${id}`, { method: 'DELETE' });
  assert.equal(response.status, 403);
  assert.throws(() => store.deleteWorkflow(id), store.BuiltinWorkflowError);

  store.createWorkflowFolder({ id: 'folder', name: 'test', parentId: null, order: 0, createdAt: 1 });
  workflows.updateWorkflow(id, { folderId: 'folder', description: 'local edit' });
  const copy = workflows.duplicateWorkflow(id);
  assert.equal(copy.isBuiltin, false);
  store.deleteWorkflowFolder('folder');
  assert.equal(workflows.getWorkflow(copy.id), null);
  const remaining = workflows.listWorkflows(null);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].isBuiltin, true);
  assert.equal(remaining[0].description, 'local edit');
});
