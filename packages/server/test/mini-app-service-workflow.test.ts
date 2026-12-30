import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExecutionManager } from '../src/services/execution-manager.js';
import { executeMiniAppBuiltinTool } from '../src/services/builtin-tools/mini-app-tools.js';
import { avatarKey, setAvatarFromBuffer } from '../src/services/user-profile-store.js';

test('执行摘要通过 MiniApp 服务和内置工具记录应用，仅要求登录时记录真实调用人', async t => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-invocation-'));
  const original = process.env;
  process.env = { ...original, FLOW_SPACES_DATA_DIR: root, FLOW_SPACES_MINI_APPS_DIR: join(root, 'apps'),
    FLOW_SPACES_WORKFLOWS_DIR: join(root, 'workflows') };
  t.after(() => {
    process.env = original;
    rmSync(root, { recursive: true, force: true });
  });
  const store = await import('../src/storage/mini-app-store.js');
  const { invokeService } = await import('../src/services/mini-app-services.js');
  const { setWorkflowExecutionManager } = await import('../src/services/builtin-tools/workflow-exec-tools.js');
  const { createWorkflow, listAllExecutionLogs } = await import('../src/services/workflow.js');
  const manager = new ExecutionManager({
    emit() {}, interactionManager: { cancelExecution() {} } as never, clientNodeManager: { cancelExecution() {} } as never,
  });
  setWorkflowExecutionManager(manager);
  const { id: workflowId } = createWorkflow({
    name: '测试', nodes: [
      { id: 'a', type: 'start', label: '开始', data: {
        inputFields: [{ key: 'model', type: 'select', options: ['a', 'b'] }],
      }, position: { x: 0, y: 0 } },
      { id: 'b', type: 'end', label: '结束', data: {}, position: { x: 1, y: 0 } },
    ], edges: [{ id: 'edge', source: 'a', target: 'b' }],
  });
  const { id } = store.createProject({ name: '测试应用', type: 'react', mainFile: 'index.jsx', requireLogin: true,
    files: { 'services/test.js': `export default {
      options: (id, ctx) => ctx.getWorkflowParameterOptions(id, 'model'),
      run: (workflowId, ctx) => ctx.runWorkflow('job', workflowId, { caller: { name: '伪造' } })
    }` } });
  const project = store.updateProject(id, {
    icon: '🎨', avatarUrl: 'avatar.png', enabledPlugins: ['@flow-spaces/builtin'], enabledWorkflows: [workflowId],
  });
  const user = { id: 'alice', username: 'alice', displayName: '小艾', role: 'user' as const };
  const avatarUrl = setAvatarFromBuffer(Buffer.from('avatar'), 'png', avatarKey(user.username));
  const miniApp = { id, name: project.name, icon: project.icon, hasAvatar: true };
  assert.deepEqual(await invokeService(id, 'options', workflowId, user), ['a', 'b']);
  assert.deepEqual(await invokeService(id, 'options', 'unlisted', user), []);
  await invokeService(id, 'run', workflowId, user);
  assert.deepEqual(listAllExecutionLogs(1, true)[0].invocation, {
    source: 'mini-app', miniApp, caller: { name: '小艾', username: 'alice', avatarUrl },
  });

  const runTool = async (requireLogin: boolean) => {
    const { executionId } = await executeMiniAppBuiltinTool('execute_workflow_sync',
      { workflowId, user: { displayName: '伪造' } }, id, undefined,
      { project: { ...project, requireLogin }, user: { ...user, displayName: null } });
    return listAllExecutionLogs(10, true).find(row => row.id === executionId).invocation;
  };
  assert.deepEqual(await runTool(true), { source: 'mini-app', miniApp, caller: { name: 'alice', username: 'alice', avatarUrl } });
  assert.deepEqual(await runTool(false), { source: 'mini-app', miniApp });
});

test('mini-app service workflows enforce dependencies, track execution and use saved plugin configs', async t => {
  const root = mkdtempSync(join(tmpdir(), 'service-workflow-'));
  const old = process.env.FLOW_SPACES_MINI_APPS_DIR;
  const oldWorkflows = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  process.env.FLOW_SPACES_MINI_APPS_DIR = root;
  process.env.FLOW_SPACES_WORKFLOWS_DIR = join(root, 'workflows');
  t.after(() => {
    if (old === undefined) delete process.env.FLOW_SPACES_MINI_APPS_DIR;
    else process.env.FLOW_SPACES_MINI_APPS_DIR = old;
    if (oldWorkflows === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = oldWorkflows;
    rmSync(root, { recursive: true, force: true });
  });
  const store = await import('../src/storage/mini-app-store.js');
  const { invokeService } = await import('../src/services/mini-app-services.js');
  const { setWorkflowExecutionManager } = await import('../src/services/builtin-tools/workflow-exec-tools.js');
  const { listTasks } = await import('../src/services/mini-app-tasks.js');
  const { createWorkflow } = await import('../src/services/workflow.js');
  const { id: workflowId } = createWorkflow({
    name: 'progress', nodes: [
      { id: 'a', type: 'start', label: '开始', data: {}, position: { x: 0, y: 0 } },
      { id: 'b', type: 'end', label: '结束', data: {}, position: { x: 1, y: 0 } },
    ], edges: [{ id: 'edge', source: 'a', target: 'b' }],
  });
  const { id } = store.createProject({ name: 'service-test', type: 'react', mainFile: 'index.jsx',
    files: { 'services/test.js': `export default {
      execute: (id, ctx) => ctx.runWorkflow('job', id, { test: true }, () => ctx.writeConfig('paused.json', true),
        progress => ctx.writeConfig('progress.json', progress)),
      control: (action, ctx) => ctx.controlWorkflow('job', action)
    }` } });
  await assert.rejects(invokeService(id, 'execute', workflowId), /not enabled/);
  store.updateProject(id, { enabledPlugins: ['@flow-spaces/builtin'], enabledWorkflows: [workflowId] });
  await assert.rejects(invokeService(id, 'execute', 'unknown'), /not enabled/);
  const pluginConfigs = { 'workflow.example': 'test' };
  store.writeDataFile(id, 'workflow-configs/' + workflowId + '.json', JSON.stringify({ pluginConfigs }));
  let calls = 0;
  setWorkflowExecutionManager({
    async execute(args: Record<string, unknown>) {
      calls++;
      assert.deepEqual(args.input, { test: true });
      assert.deepEqual(args.pluginConfigs, pluginConfigs);
      assert.equal(listTasks(id)[0].status, 'running');
      return { executionId: 'abc', status: 'completed' };
    },
    getExecutionRecovery() {
      return { execution: { status: 'completed', log: { steps: [] } } };
    },
  } as unknown as Parameters<typeof setWorkflowExecutionManager>[0]);
  const run = invokeService(id, 'execute', workflowId);
  await assert.rejects(invokeService(id, 'execute', workflowId), /already running/);
  assert.equal((await run as { status: string }).status, 'completed');
  assert.equal(calls, 1);
  assert.equal(listTasks(id)[0].status, 'completed');

  let status = 'running';
  const actions: string[] = [];
  setWorkflowExecutionManager({
    async execute() {
      actions.push('start');
      return { executionId: 'active', status };
    },
    pause(key: string) { actions.push('pause ' + key); status = 'paused'; },
    async resume(key: string) { actions.push('resume ' + key); status = 'completed'; },
    stop(key: string) { actions.push('stop ' + key); status = 'error'; },
    getExecutionRecovery() { return { execution: { status, log: { status, steps: [
      { nodeId: 'a', status: 'completed' }, { nodeId: 'a', status: 'skipped' },
      { nodeId: 'outside', status: 'completed' }, { nodeId: 'b', nodeLabel: '结束', status: 'running' },
    ] } } }; },
  } as unknown as Parameters<typeof setWorkflowExecutionManager>[0]);
  const pending = invokeService(id, 'execute', workflowId);
  const other = store.createProject({ name: 'other', type: 'react', mainFile: 'index.jsx',
    files: { 'services/test.js': "export default { cancel: (_, ctx) => ctx.controlWorkflow('job', 'cancel') }" } });
  assert.equal(await invokeService(other.id, 'cancel', null), false);
  assert.equal(await invokeService(id, 'control', 'pause'), true);
  for (let i = 0; i < 60 && !store.readConfig(id, 'paused.json'); i++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.ok(store.readConfig(id, 'paused.json'));
  assert.deepEqual(store.readConfig(id, 'progress.json'), { done: 1, total: 2, label: '结束' });
  assert.equal(await invokeService(id, 'control', 'resume'), true);
  await pending;
  assert.deepEqual(actions, ['start', 'pause active', 'resume active']);
  assert.equal(await invokeService(id, 'control', 'cancel'), false);

  status = 'running';
  const cancelled = invokeService(id, 'execute', workflowId);
  while (actions.length < 4) await new Promise(resolve => setImmediate(resolve));
  assert.equal(await invokeService(id, 'control', 'cancel'), true);
  await assert.rejects(cancelled, /Execution stopped/);
  assert.equal(actions.at(-1), 'stop active');
  assert.equal(listTasks(id)[0].status, 'failed');
});
