import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { WorkflowNode } from '@flow-spaces/shared';
import { installWorkflowTemplateFromStore } from './workflow-template-install';

const parent = { id: 'video-generator', workflowId: 'original-parent', name: 'video_generator', filename: 'video-generator.json' };
const child = { id: '批量上传文件', workflowId: 'publisher-child-id', name: '批量上传文件', filename: '批量上传文件.json' };
const node: WorkflowNode = {
  id: 'upload',
  type: 'sub_workflow',
  label: '批量上传文件',
  position: { x: 0, y: 0 },
  data: {
    workflowId: 'publisher-child-id',
    workflowName: child.name,
    inputFields: [{ key: 'files', type: 'array', value: '{{start.files}}' }],
  },
};

type SavedWorkflow = { id: string; name: string; nodes: WorkflowNode[] };

function mockStore(t: TestContext, workflows: SavedWorkflow[] = []) {
  const saved = new Map(workflows.map(workflow => [workflow.id, workflow]));
  const downloads: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const path = decodeURI(new URL(input, 'https://store.example').pathname);
    if (path.startsWith('/agents-store/workflows/')) {
      const filename = path.split('/').pop();
      const item = [parent, child].find(entry => entry.filename === filename);
      assert.ok(item);
      downloads.push(item.id);
      return Response.json({ ...item, data: { id: item.workflowId, name: item.name, nodes: item === parent ? [node] : [], edges: [] } });
    }
    if (path === '/api/agents/presets') return Response.json([]);
    if (path === '/api/workflows' && init?.method === 'GET') return Response.json([...saved.values()]);
    assert.ok(path.startsWith('/api/workflows'));
    assert.ok(init?.method === 'POST' || init?.method === 'PUT');
    const data = JSON.parse(String(init.body)) as SavedWorkflow;
    const id = init.method === 'PUT' ? path.split('/').pop()! : data.id;
    const workflow = { ...data, id };
    saved.set(id, workflow);
    return Response.json(workflow);
  });
  return { saved, downloads };
}

test('preserves both IDs, keeps same-name workflows separate and skips repeat installs', async (t) => {
  const existing = { id: 'local-copy', name: child.name, nodes: [] };
  const { saved, downloads } = mockStore(t, [existing]);
  await installWorkflowTemplateFromStore(parent, [parent, child]);
  assert.deepEqual(downloads, [parent.id, child.id]);
  assert.equal(saved.get(child.workflowId)?.name, child.name);
  assert.deepEqual(saved.get(parent.workflowId)?.nodes[0], node);
  assert.equal(saved.get(existing.id), existing);
  const first = saved.get(parent.workflowId);
  await installWorkflowTemplateFromStore(parent, [parent, child]);
  assert.equal(saved.get(parent.workflowId), first);
  assert.equal(saved.size, 3);
});

test('updates only the original ID and reuses an installed child even if renamed', async (t) => {
  const { saved, downloads } = mockStore(t, [
    { id: parent.workflowId, name: 'local-parent', nodes: [] },
    { id: child.workflowId, name: 'renamed-child', nodes: [] },
  ]);
  await installWorkflowTemplateFromStore(parent, [parent, child], parent.workflowId);
  assert.deepEqual(downloads, [parent.id]);
  assert.equal(saved.size, 2);
  assert.deepEqual(saved.get(parent.workflowId)?.nodes[0], node);
  await assert.rejects(installWorkflowTemplateFromStore(parent, [parent, child], 'wrong-id'), /ID mismatch/);
});

test('keeps the published reference when a dependency is unavailable', async (t) => {
  const { saved } = mockStore(t);
  await installWorkflowTemplateFromStore(parent, [parent]);
  assert.deepEqual(saved.get(parent.workflowId)?.nodes[0], node);
});

test('rejects a stale index instead of installing the template under another ID', async (t) => {
  const { saved } = mockStore(t);
  await assert.rejects(installWorkflowTemplateFromStore({ ...parent, workflowId: 'stale' }, [parent]), /ID mismatch/);
  assert.equal(saved.size, 0);
});
