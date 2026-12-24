import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOP_BODY_SOURCE_HANDLE } from '@flow-spaces/shared';
import { getWorkflowEdgeDashArray, isUnselectedPropertyDash } from './workflow-edge-display';

const edge = { id: 'ab', source: 'a', target: 'b', data: { preferDashedLine: true } };

test('property dashes require selection of either endpoint', () => {
  for (const ids of [[], ['c'], ['c', 'd']]) {
    assert.equal(isUnselectedPropertyDash(edge, 'properties', new Set(ids)), true);
  }
  for (const ids of [['a'], ['b'], ['c', 'b'], ['a', 'b']]) {
    assert.equal(isUnselectedPropertyDash(edge, 'properties', new Set(ids)), false);
  }
  assert.equal(isUnselectedPropertyDash(edge, 'icon', new Set()), false);
});

test('visibility follows rendered dash style and preserves solid edges', () => {
  const locked = { composite: { locked: true } };
  for (const data of [{ edgeLineStyle: 'dashed' }, locked]) {
    assert.equal(isUnselectedPropertyDash({ ...edge, data }, 'properties', new Set()), true);
  }
  assert.equal(getWorkflowEdgeDashArray(locked), '4 2');
  assert.equal(getWorkflowEdgeDashArray(edge.data), '6 4');
  for (const data of [{ edgeLineStyle: 'solid' }, { ...locked, sourceHandle: LOOP_BODY_SOURCE_HANDLE }]) {
    assert.equal(isUnselectedPropertyDash({ ...edge, data }, 'properties', new Set()), false);
  }
});
