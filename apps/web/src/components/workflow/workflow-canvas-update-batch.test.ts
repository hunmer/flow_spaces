import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkflowFrameBatch } from './workflow-canvas-update-batch';

function createFrames() {
  let nextId = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  return {
    request: (callback: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    },
    cancel: (id: number) => { callbacks.delete(id); },
    count: () => callbacks.size,
    flush: () => {
      const current = Array.from(callbacks.values());
      callbacks.clear();
      current.forEach(callback => callback(0));
    },
  };
}

test('canvas batches 200 node internals requests into one update per frame', () => {
  const frames = createFrames();
  const calls: string[][] = [];
  const batch = createWorkflowFrameBatch<undefined>(
    updates => calls.push(Array.from(updates.keys())), frames.request, frames.cancel,
  );
  for (let i = 0; i < 200; i++) {
    batch.enqueue(`node-${i}`, undefined);
    batch.enqueue(`node-${i}`, undefined);
  }
  assert.equal(frames.count(), 1);
  assert.equal(calls.length, 0);
  frames.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 200);
  assert.equal(frames.count(), 0);

  // 后续属性高度变化仍应重新测量，不能只刷新模式切换的第一帧。
  batch.enqueue('node-0', undefined);
  frames.flush();
  assert.deepEqual(calls[1], ['node-0']);
});

test('multiple measurements for a node keep only its latest size', () => {
  const frames = createFrames();
  let result = new Map<string, number>();
  const batch = createWorkflowFrameBatch<number>(updates => { result = updates; }, frames.request, frames.cancel);
  batch.enqueue('a', 100);
  batch.enqueue('b', 200);
  batch.enqueue('a', 150);
  frames.flush();
  assert.deepEqual([...result], [['a', 150], ['b', 200]]);
});

test('effect cleanup removes unmounted nodes without canceling other node updates', () => {
  const frames = createFrames();
  const calls: string[][] = [];
  const batch = createWorkflowFrameBatch<undefined>(
    updates => calls.push([...updates.keys()]), frames.request, frames.cancel,
  );
  const removeA = batch.enqueue('a', undefined);
  batch.enqueue('b', undefined);
  removeA();
  frames.flush();
  assert.deepEqual(calls, [['b']]);
  const removeB = batch.enqueue('b', undefined);
  removeB();
  assert.equal(frames.count(), 0);
});

test('stale effect cleanup does not remove a newer request for the same node', () => {
  const frames = createFrames();
  const calls: number[] = [];
  const batch = createWorkflowFrameBatch<number>(updates => calls.push(updates.get('a')!), frames.request, frames.cancel);
  const removeOld = batch.enqueue('a', 1);
  batch.enqueue('a', 2);
  removeOld();
  frames.flush();
  assert.deepEqual(calls, [2]);
});

test('batch cancellation clears pending work and supports a later enqueue', () => {
  const frames = createFrames();
  const calls: string[][] = [];
  const batch = createWorkflowFrameBatch<undefined>(
    updates => calls.push([...updates.keys()]), frames.request, frames.cancel,
  );
  batch.enqueue('old', undefined);
  batch.cancel();
  frames.flush();
  assert.equal(calls.length, 0);
  batch.enqueue('new', undefined);
  frames.flush();
  assert.deepEqual(calls, [['new']]);
});

test('independent canvas batches do not mix nodes with the same id', () => {
  const frames = createFrames();
  const calls: number[] = [];
  const a = createWorkflowFrameBatch<number>(updates => calls.push(updates.get('node')!), frames.request, frames.cancel);
  const b = createWorkflowFrameBatch<number>(updates => calls.push(updates.get('node')!), frames.request, frames.cancel);
  a.enqueue('node', 1);
  b.enqueue('node', 2);
  frames.flush();
  assert.deepEqual(calls, [1, 2]);
});
