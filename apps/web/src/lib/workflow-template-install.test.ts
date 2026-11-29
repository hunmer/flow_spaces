import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { WorkflowNode } from '@flow-spaces/shared';
import { installWorkflowTemplateFromStore } from './workflow-template-install';

const parent = { id: 'video-generator', name: 'video_generator', filename: 'video-generator.json' };
const child = { id: '批量上传文件', name: '批量上传文件', filename: '批量上传文件.json' };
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
      return Response.json({ ...item, data: { name: item.name, nodes: item === parent ? [node] : [], edges: [] } });
    }
    if (path === '/api/agents/presets') return Response.json([]);
    if (path === '/api/workflows' && init?.method === 'GET') return Response.json([...saved.values()]);
    assert.ok(path.startsWith('/api/workflows'));
    assert.ok(init?.method === 'POST' || init?.method === 'PUT');
    const data = JSON.parse(String(init.body)) as Omit<SavedWorkflow, 'id'>;
    const id = init.method === 'PUT' ? path.split('/').pop()! : `local-${saved.size + 1}`;
    const workflow = { ...data, id };
    saved.set(id, workflow);
    return Response.json(workflow);
  });
  return { saved, downloads };
}

test('installs a missing store sub-workflow and binds its local ID', async (t) => {
  const { saved, downloads } = mockStore(t);
  await installWorkflowTemplateFromStore(parent, [parent, child]);

  assert.deepEqual(downloads, [parent.id, child.id]);
  assert.equal(saved.get('local-1')?.name, child.name);
  assert.deepEqual(saved.get('local-2')?.nodes[0].data, { ...node.data, workflowId: 'local-1' });
});

test('reuses an installed sub-workflow when updating the parent', async (t) => {
  const { saved, downloads } = mockStore(t, [
    { id: 'existing-parent', name: parent.name, nodes: [] },
    { id: 'existing-child', name: child.name, nodes: [] },
  ]);
  await installWorkflowTemplateFromStore(parent, [parent, child], 'existing-parent');

  assert.deepEqual(downloads, [parent.id]);
  assert.equal(saved.size, 2);
  assert.deepEqual(saved.get('existing-parent')?.nodes[0].data, { ...node.data, workflowId: 'existing-child' });
});

test('keeps the published reference when the sub-workflow cannot be resolved', async (t) => {
  const { saved, downloads } = mockStore(t);
  await installWorkflowTemplateFromStore(parent, [parent]);

  assert.deepEqual(downloads, [parent.id]);
  assert.deepEqual(saved.get('local-1')?.nodes[0].data, node.data);
});

test('prefers an exact local ID over another workflow with the published name', async (t) => {
  const { saved, downloads } = mockStore(t, [
    { id: 'publisher-child-id', name: 'renamed-child', nodes: [] },
    { id: 'same-name-child', name: child.name, nodes: [] },
  ]);
  await installWorkflowTemplateFromStore(parent, [parent, child]);

  assert.deepEqual(downloads, [parent.id]);
  assert.deepEqual(saved.get('local-3')?.nodes[0].data, node.data);
});
