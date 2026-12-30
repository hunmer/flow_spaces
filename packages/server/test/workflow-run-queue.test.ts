import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Workflow, WorkflowNode } from '@flow-spaces/shared';
import { ExecutionManager } from '../src/services/execution-manager.js';
import { createWorkflow, getWorkflow, updateWorkflow } from '../src/services/workflow.js';
import { executeWorkflowSyncForMiniApp } from '../src/services/builtin-tools/mini-app-tools.js';
import { setWorkflowExecutionManager } from '../src/services/builtin-tools/workflow-exec-tools.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-queue-'));
  const previous = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  process.env.FLOW_SPACES_WORKFLOWS_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const starts: [string, number][] = [];
  const manager = new ExecutionManager({
    emit(channel, data) {
      if (channel === 'workflow:started') starts.push([(data as { executionId: string }).executionId, Date.now()]);
    },
    interactionManager: { cancelExecution() {} } as never,
    clientNodeManager: { cancelExecution() {} } as never,
  });
  const create = (executionLimits?: Workflow['executionLimits'], middle?: Partial<WorkflowNode>) => {
    const ids = middle ? ['start', 'action', 'end'] : ['start', 'end'];
    return createWorkflow({
      name: 'test', executionLimits,
      nodes: ids.map(id => ({
        id, label: id, type: id, position: { x: 0, y: 0 }, data: {}, ...(id === 'action' && middle),
      })),
      edges: ids.slice(1).map((id, i) => ({ id, source: ids[i], target: id })),
    }).id;
  };
  const run = async (workflowId: string, owner = 'editor') => {
    const result = await manager.execute({ workflowId }, owner);
    assert.equal(result.status, 'running');
    return result.executionId;
  };
  const tick = async (ms = 0) => {
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  return { manager, starts, create, run, tick };
}

test('间隔独立于并发数，跨调用方按 0、15、30 秒启动，其他工作流不受影响', async t => {
  const { create, run, manager, tick, starts } = fixture(t);
  const workflowId = create({ startIntervalSeconds: 15 }, { type: 'delay', data: { milliseconds: 30_000 } });
  const first = await run(workflowId);
  const second = await run(workflowId, 'mini-app');
  const third = await run(workflowId, 'agent-tools');
  const other = await run(create());
  await tick(14_999);
  assert.deepEqual(starts, [[first, 0], [other, 0]]);
  const waiting = manager.getExecutionRecovery({ workflowId, executionId: second }, 'mini-app').execution!;
  const active = manager.listActiveExecutions().find(row => row.executionId === second);
  assert.equal(active?.invocation?.source, 'mini-app');
  assert.equal(active?.stepCount, 0);
  assert.equal(waiting.log.status, 'running');
  assert.equal(waiting.queueWaitMs, 14_999);
  assert.deepEqual(waiting.log.steps, []);
  await tick(1);
  assert.equal(manager.listActiveExecutions().filter(item => item.currentNodeId === 'action').length, 2);
  await tick(15_000);
  assert.deepEqual(starts.slice(2), [[second, 15_000], [third, 30_000]]);
  await tick(30_000);
  assert.equal(manager.listActiveExecutions().length, 0);
});

test('并发与间隔同时生效，取消等待不占用启动次数，停止运行释放名额', async t => {
  const { create, run, manager, tick, starts } = fixture(t);
  const id = create({ maxConcurrentRuns: 2, startIntervalSeconds: 2 }, { type: 'delay', data: { milliseconds: 30_000 } });
  const first = await run(id);
  const cancelled = await run(id);
  const next = await run(id);
  const last = await run(id);
  manager.stop(cancelled);
  await tick(2_000);
  await tick(5_000);
  assert.deepEqual(starts, [[first, 0], [next, 2_000]]);
  manager.stop(first);
  await tick();
  assert.deepEqual(starts.at(-1), [last, 7_000]);
  assert.equal(manager.getExecutionRecovery({ workflowId: id, executionId: cancelled }, 'editor').execution?.status, 'error');
});

test('任务提前完成仍保留间隔，排队期间修改工作流不会被旧快照覆盖，关闭限制立即放行', async t => {
  const { manager, create, run, tick, starts } = fixture(t);
  const id = create({ startIntervalSeconds: 15 });
  await run(id);
  await tick(1000);
  assert.equal(manager.listActiveExecutions().length, 0);
  const second = await run(id);
  const third = await run(id);
  assert.equal(starts.length, 1);
  manager.updateRunLimits(updateWorkflow(id, { name: 'changed', executionLimits: {} }));
  await tick();
  assert.deepEqual(starts.slice(1), [[second, 1000], [third, 1000]]);
  assert.equal(getWorkflow(id)?.name, 'changed');
  assert.deepEqual(getWorkflow(id)?.executionLimits, {});
  assert.throws(() => updateWorkflow(id, { executionLimits: { maxConcurrentRuns: -1 } }));
  assert.throws(() => create({ startIntervalSeconds: 1.5 }));
});

test('分镜调用排队时间超过同步等待上限仍收到原执行结果', async t => {
  const { create, run, manager, tick, starts } = fixture(t);
  const workflowId = create({ startIntervalSeconds: 2 });
  setWorkflowExecutionManager(manager);
  await run(workflowId);
  const result = executeWorkflowSyncForMiniApp({ workflowId, max_wait_ms: 500 });
  await tick();
  for (let i = 0; i < 5; i++) await tick(500);
  const response = await result;
  assert.equal(response.timedOut, false);
  assert.equal(response.status, 'completed');
  assert.deepEqual(starts[1], [response.executionId, 2000]);
});

test('分镜在排队时立即收到受理事件，真实开始和完成各推送一次', async t => {
  const { create, run, manager, tick } = fixture(t);
  const workflowId = create({ startIntervalSeconds: 2 });
  setWorkflowExecutionManager(manager);
  await run(workflowId);
  const events: string[] = [];
  const result = executeWorkflowSyncForMiniApp({ workflowId }, { onEvent(event) {
    events.push(event.type);
    assert.ok(event.executionId);
  } });
  await tick();
  assert.deepEqual(events, ['workflow:accepted']);
  for (let i = 0; i < 5; i++) await tick(500);
  assert.equal((await result).status, 'completed');
  assert.deepEqual(events, ['workflow:accepted', 'workflow:started', 'node:start', 'node:complete',
    'node:start', 'node:complete', 'workflow:completed']);
});

test('并发上限为 1 时错误完成释放名额，关闭限制后保持原有并行行为', async t => {
  const { create, run, manager, tick, starts } = fixture(t);
  const id = create({ maxConcurrentRuns: 1 }, { type: 'delay', nodeState: 'disabled' });
  const first = await run(id);
  const second = await run(id);
  await tick();
  assert.deepEqual(starts, [[first, 0], [second, 0]]);
  assert.equal(manager.listActiveExecutions().length, 0);
  assert.equal(manager.getExecutionRecovery({ workflowId: id, executionId: second }, 'editor').execution?.status, 'error');
  const other = create(undefined, { type: 'delay', data: { milliseconds: 1000 } });
  const runs = await Promise.all([run(other), run(other), run(other)]);
  assert.deepEqual(starts.slice(2), runs.map(id => [id, 0]));
  await tick();
  await tick(1000);
  assert.equal(manager.listActiveExecutions().length, 0);
});

test('子工作流和直接调用共享上限，暂停保留名额，恢复完成后放行', async t => {
  const { create, manager, run, tick } = fixture(t);
  const child = create({ maxConcurrentRuns: 1 }, { type: 'delay', breakpoint: 'start', data: { milliseconds: 100 } });
  const parent = create({}, { type: 'sub_workflow', data: { workflowId: child } });
  const first = await run(child);
  const second = await run(parent);
  await tick();
  await tick(1000);
  const recovery = () => manager.getExecutionRecovery({ workflowId: parent, executionId: second }, 'editor').execution!;
  assert.equal(recovery().queueWaitMs, 1000);
  await manager.resume(first);
  await tick(100);
  await tick(100);
  assert.equal(recovery().status, 'completed');
  assert.equal(recovery().queueWaitMs, 1100);
});
