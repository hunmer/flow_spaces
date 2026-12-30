import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import express from 'express';
import type { WorkflowRunEvent } from '@flow-spaces/shared';
import { HttpClient } from '../../sdk/src/client.js';
import { createWorkflowApi } from '../../sdk/src/modules/workflow.js';
import router, { setWorkflowExecutionManager } from '../src/routes/workflow.js';
import { createWorkflowHookRouter } from '../src/routes/workflow-hook.js';
import { ExecutionManager } from '../src/services/execution-manager.js';
import { createWorkflow, getExecutionLog } from '../src/services/workflow.js';

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-stream-'));
  const previous = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  process.env.FLOW_SPACES_WORKFLOWS_DIR = root;
  const manager = new ExecutionManager({
    emit() {}, interactionManager: { cancelExecution() {} } as never, clientNodeManager: { cancelExecution() {} } as never,
  });
  setWorkflowExecutionManager(manager);
  const create = (pause: boolean) => createWorkflow({
    name: '测试', nodes: ['start', 'run_code', 'end'].map(id => ({
      id, type: id, label: '节点' + id, position: { x: 0, y: 0 }, data: {},
      ...(id === 'run_code' && { data: { code: 'function main() { console.info("素材已就绪"); return {}; }' } }),
      ...(pause && id === 'end' && { breakpoint: 'start' as const }),
    })), edges: [{ id: 'a', source: 'start', target: 'run_code' }, { id: 'b', source: 'run_code', target: 'end' }],
  }).id;
  const workflowId = create(true);
  const hooks = { getHookBindings: () => [{ workflowId: create(false) }, { workflowId: 'missing' }] };
  const server = express().use(express.json()).use('/api/workflows', router, createWorkflowHookRouter(hooks as never, manager))
    .listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    server.closeAllConnections();
    if (previous === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const http = new HttpClient({ baseUrl: 'http://127.0.0.1:' + address.port, getToken: () => '' });
  return { manager, workflowId, api: createWorkflowApi(http), http };
}

test('SDK 通过 SSE 先收到受理和暂停，继续后只收到一次真实终态，不发送上下文', { timeout: 5000 }, async t => {
  const { manager, workflowId, api } = await fixture(t);
  const events: WorkflowRunEvent[] = [];
  const result = await api.execute(workflowId, { context: { test: 'private-context' } }, event => {
    events.push(event);
    if (event.type === 'workflow:paused') void manager.resume(event.executionId);
  });
  assert.equal(result.status, 'completed');
  assert.equal(events[0].type, 'workflow:accepted');
  assert.ok(events.every(event => event.executionId === result.executionId && event.workflowId === workflowId));
  assert.deepEqual(events.filter(e => e.type.startsWith('workflow:')).map(e => e.type),
    ['workflow:accepted', 'workflow:started', 'workflow:paused', 'workflow:resumed', 'workflow:completed']);
  assert.ok(events.some(e => e.type === 'node:start' && e.nodeLabel === '节点end'));
  assert.ok(events.some(e => e.type === 'node:progress' && e.message === '素材已就绪'));
  assert.ok(!JSON.stringify(events).includes('private-context'));
});

test('停止执行发出一次错误终态，受理前失败不返回虚假 ID', async t => {
  const { manager, workflowId, api } = await fixture(t);
  const result = await api.execute(workflowId, {}, event => {
    if (event.type === 'workflow:paused') manager.stop(event.executionId);
  });
  assert.equal(result.type, 'workflow:error');
  assert.match(result.error, /stopped/);
  await assert.rejects(api.execute('missing'), /not found/i);
});

test('关闭 SSE 不取消执行，仍可继续并读取完成记录', { timeout: 5000 }, async t => {
  const { manager, workflowId, api } = await fixture(t);
  const controller = new AbortController();
  let id = '';
  await assert.rejects(api.execute(workflowId, {}, event => {
    if (event.type === 'workflow:paused') {
      id = event.executionId;
      controller.abort();
    }
  }, { signal: controller.signal }), { name: 'AbortError' });
  assert.ok(id);
  await manager.resume(id);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(getExecutionLog(workflowId, id)?.status, 'completed');
});

test('多工作流 Hook 部分提交失败时等待其余执行，只结束一次', async t => {
  const { http } = await fixture(t);
  const raw = await (await http.sse('/api/workflows/hook/test', {})).text();
  assert.equal(raw.match(/event: done/g)?.length, 1);
  assert.ok(raw.includes('event: workflow:error'));
  assert.ok(raw.includes('event: workflow:completed'));
  assert.ok(raw.endsWith('event: done\ndata: {}\n\n'));
});
