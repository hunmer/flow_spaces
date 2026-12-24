import assert from 'node:assert/strict';
import test from 'node:test';
import { groupPropertyHandles, scrollBadgeLabel } from './workflow-property-handles';
import type { PropertyModeHandle } from './workflow-node-utils';

test('collapsed descendants keep their handles and restore in order on expansion', () => {
  const root: PropertyModeHandle = { id: 'a', label: 'a', color: '', side: 'right', type: 'source', collapsedKey: 'a' };
  const child = { ...root, id: 'b', collapsedKey: 'b', parentCollapsedKey: 'a' };
  const leaf = { ...child, id: 'c', collapsedKey: undefined, parentCollapsedKey: 'b' };
  const input: PropertyModeHandle = { ...root, id: 'input', side: 'left', type: 'target', collapsedKey: undefined };
  const handles = [input, root, child, leaf];
  assert.deepEqual(groupPropertyHandles(handles, { a: true }), { left: [input], right: [root], hidden: [child, leaf] });
  assert.deepEqual(groupPropertyHandles(handles, { b: true }).hidden, [leaf]);
  assert.deepEqual(groupPropertyHandles(handles, {}).right, [root, child, leaf]);
});

test('wheel moves overflowing labels only and preserves horizontal gestures and zoom', () => {
  const label = { scrollWidth: 300, clientWidth: 160, scrollLeft: 0 };
  let stopped = 0;
  const wheel = (extra = {}) => scrollBadgeLabel({
    ctrlKey: false, metaKey: false, shiftKey: false, deltaX: 0, deltaMode: 0,
    currentTarget: label, deltaY: 20, stopPropagation: () => stopped++, ...extra,
  });
  wheel();
  assert.equal(label.scrollLeft, 20);
  wheel({ deltaX: 10 });
  wheel({ ctrlKey: true });
  wheel({ shiftKey: true });
  label.scrollWidth = 160;
  wheel();
  assert.equal(label.scrollLeft, 20);
  assert.equal(stopped, 1);
});
