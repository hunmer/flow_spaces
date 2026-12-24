import assert from 'node:assert/strict';
import test from 'node:test';
import { getSwitchBranchIndex } from './workflow-field-handles';

test('switch handles follow the one-based branch numbers in the editor', () => {
  assert.equal(getSwitchBranchIndex('switch', 'case-0'), 1);
  assert.equal(getSwitchBranchIndex('switch', 'case-11'), 12);
  assert.equal(getSwitchBranchIndex('switch', 'default'), 'default');
});

test('unrelated or missing handles have no branch label', () => {
  assert.equal(getSwitchBranchIndex('other', 'case-0'), undefined);
  assert.equal(getSwitchBranchIndex('other', 'default'), undefined);
  for (const handle of [undefined, null, 'source', 'output:value', 'case-', 'case-2a']) {
    assert.equal(getSwitchBranchIndex('switch', handle), undefined);
  }
});
