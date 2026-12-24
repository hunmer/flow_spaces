import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkflowParameterOptionsReader, currentWorkflowIds } from './mini-app-workflows';

const workflows = [
  { id: 'a', name: 'text_to_image' },
  { id: 'b', name: 'edit_image' },
  { id: 'c', name: 'other' },
];

test('shows manifest bindings before any per-workflow config is saved', () => {
  assert.deepEqual(currentWorkflowIds(workflows, ['a', 'b']), new Set(['a', 'b']));
});

test('combines template names, local names and saved configurations without duplicates', () => {
  const ids = currentWorkflowIds(workflows, [' Text-To-Image ', 'edit_image', 'missing'], [
    { workflowId: 'a' }, { workflowId: 'c' },
  ]);
  assert.deepEqual(ids, new Set(['a', 'b', 'c']));
});

test('keeps config-only bindings for older apps and leaves unbound apps empty', () => {
  assert.deepEqual(currentWorkflowIds(workflows, undefined, [{ workflowId: 'b' }]), new Set(['b']));
  assert.equal(currentWorkflowIds(workflows).size, 0);
});

test('reads only the selected start input, preserving distinct providers and option order', async () => {
  const options = ['b+image', '', 'a+image', 'b+image', null, 42, ' '];
  const read = createWorkflowParameterOptionsReader(async id => {
    assert.equal(id, 'flow');
    return { nodes: [
      { type: 'other', data: { inputFields: [{ key: 'model', type: 'select', options: ['wrong'] }] } },
      { type: 'start', data: { inputFields: [
        { key: 'model', type: 'select', options },
        { key: 'size', type: 'select', options: ['1k', '2k'] },
        { key: 'prompt', type: 'string', options: ['ignored'] },
      ] } },
    ] };
  });
  assert.deepEqual(await read('flow', 'model'), ['b+image', 'a+image']);
  assert.deepEqual(await read('flow', 'size'), ['1k', '2k']);
  assert.deepEqual(await read('flow', 'prompt'), []);
  assert.deepEqual(await read('flow', 'absent'), []);
});

test('distinguishes missing options from request failures and rejects invalid input', async () => {
  const read = createWorkflowParameterOptionsReader(async id => {
    if (id === 'missing') throw new Error('not found');
    return { nodes: [] };
  });
  assert.deepEqual(await read('empty', 'model'), []);
  await assert.rejects(read('missing', 'model'), /not found/);
  await assert.rejects(read('../other', 'model'), TypeError);
  await assert.rejects(read('flow', ' '), TypeError);
});
