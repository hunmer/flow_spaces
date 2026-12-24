import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWorkflowIds } from './mini-app-workflows';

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
