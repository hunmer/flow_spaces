import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  const workflowId = 'c6730a9e-4ca1-43c7-a46d-121c7b55df7d';
  const { id } = store.createProject({ name: 'service-test', type: 'react', mainFile: 'index.jsx',
    files: { 'services/test.js': "export default { execute: (id, ctx) => ctx.runWorkflow('job', id, { test: true }) }" } });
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
});
