import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataType, WorkflowNode, TableConfirmInteractionSchema } from '@flow-spaces/shared';
import { ExecutionManager } from '../src/services/execution-manager.js';
import type { InteractionManager } from '../src/services/interaction-manager.js';
import { coerceByDataType } from '../src/services/plugin.js';

test('plugin argument conversion follows the declared data type', () => {
  const cases = [
    ['string', '01', '01'],
    ['number', '01', 1],
    ['boolean', 'false', false],
    ['object', '{"x":1}', { x: 1 }],
    ['string[]', '["x","y"]', ['x', 'y']],
    ['string[]', 'x,y', ['x,y']],
    ['number[]', '[1,2]', [1, 2]],
    ['object[]', '[{"x":1}]', [{ x: 1 }]],
    ['any', '01', '01'],
  ] satisfies [DataType, string, unknown][];
  for (const [type, input, expected] of cases) {
    assert.deepEqual(coerceByDataType(input, type), expected, type);
  }
});

// Use an in-memory workflow to exercise scheduling without an installed workflow or log store.
async function run(
  control: Partial<Pick<WorkflowNode, 'type' | 'data' | 'nodeState' | 'breakpoint'>>,
  request?: InteractionManager['request'],
  pauseAtAction = false,
) {
  const nodes: WorkflowNode[] = ['start', 'action', 'end'].map(id => ({
    type: id, id, label: id, position: { x: 0, y: 0 }, data: {},
    ...(id === 'action' && {
      type: 'run_code', data: { code: 'async function main() { return { ok: true }; }' }, ...control,
    }),
  }));
  const edges = [
    { id: 'a', source: 'start', target: 'action' },
    { id: 'b', source: 'action', target: 'end' },
  ];
  const workflow = { id: 'flow', name: 'flow', folderId: null, createdAt: 0, updatedAt: 0, nodes, edges };
  let done!: () => void;
  const finished = new Promise<void>(resolve => { done = resolve; });
  const manager = new ExecutionManager({
    emit: (channel, payload) => {
      if (pauseAtAction && channel === 'node:start' && (payload as { nodeId: string }).nodeId === 'action') {
        manager.pause('execution');
      }
      if (channel === 'workflow:completed' || channel === 'workflow:error') done();
    },
    interactionManager: { request } as InteractionManager,
    clientNodeManager: {} as never,
  });
  const session = manager['createSession']('execution', workflow, 'owner', {});
  session.persisted = true;
  manager['sessions'].set(session.id, session);
  await manager['run'](session);
  return { manager, session, finished };
}

test('disabled aborts the workflow, skipped allows downstream execution', async () => {
  for (const nodeState of ['disabled', 'skipped'] as const) {
    const { session } = await run({ nodeState });
    assert.equal(session.status, nodeState === 'disabled' ? 'error' : 'completed');
    assert.equal(session.steps.find(step => step.nodeId === 'action')?.status, 'skipped');
    assert.equal(session.steps.some(step => step.nodeId === 'end' && step.status === 'completed'),
      nodeState === 'skipped');
  }
});

test('manual pause drains the active node, then resumes without skipping or repeating work', { timeout: 3000 }, async () => {
  const { manager, session, finished } = await run({}, undefined, true);
  assert.equal(session.status, 'paused');
  assert.equal(session.pauseReason, 'manual');
  assert.equal(session.pauseNodeId, 'end');
  assert.deepEqual(session.steps.map(s => s.nodeId), ['start', 'action']);
  await manager.resume(session.id);
  await finished;
  assert.equal(session.status, 'completed');
  assert.deepEqual(session.steps.map(s => s.nodeId), ['start', 'action', 'end']);
  assert.ok(session.steps.every(s => s.status === 'completed'));
});

for (const breakpoint of ['start', 'end'] as const) {
  test(`breakpoint-${breakpoint} reports the paused node and resumes without repeating it`, { timeout: 3000 }, async () => {
    const { manager, session, finished } = await run({ breakpoint });
    assert.equal(session.status, 'paused');
    const pause = session.recentEvents.find(event => event.channel === 'workflow:paused');
    assert.ok(pause && 'currentNodeId' in pause.payload && 'reason' in pause.payload);
    assert.equal(pause.payload.currentNodeId, 'action');
    assert.equal(pause.payload.reason, `breakpoint-${breakpoint}`);
    assert.deepEqual(session.steps.map(step => step.nodeId),
      breakpoint === 'start' ? ['start'] : ['start', 'action']);
    await manager.resume(session.id);
    await finished;
    assert.equal(session.status, 'completed');
    assert.deepEqual(session.steps.map(step => step.nodeId), ['start', 'action', 'end']);
    assert.deepEqual(session.steps[1].output, { ok: true });
  });
}

test('table display asks the owning client for a selection only in interactive modes', async () => {
  const cells = [{ id: 'a', data: {} }, { id: 'b', data: {} }];
  const choice = { selectedRows: cells.slice(1), selectedCount: 1 };
  for (const selectionMode of ['none', 'single', 'multi'] as const) {
    const data = { selectionMode, headers: [], cells } satisfies TableConfirmInteractionSchema;
    const requests: unknown[] = [];
    const { session } = await run({ type: 'table_display', data }, async payload => {
      requests.push(payload);
      return choice;
    });
    assert.deepEqual(requests, selectionMode === 'none' ? [] : [{
      clientId: 'owner', executionId: 'execution', workflowId: 'flow', nodeId: 'action',
      interactionType: 'table_confirm', schema: data,
    }]);
    assert.deepEqual(session.steps[1].output, selectionMode === 'none'
      ? { selectedRows: cells, selectedCount: 2 } : { ...choice, headers: [], cells });
  }
});
