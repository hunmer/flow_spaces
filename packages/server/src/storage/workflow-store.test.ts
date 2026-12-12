import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listAllExecutionLogs } from './workflow-store.js';

test('dashboard summary preserves ordering and limits without returning execution payloads', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'flow-logs-'));
  const previous = process.env.FLOW_SPACES_WORKFLOWS_DIR;
  process.env.FLOW_SPACES_WORKFLOWS_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_WORKFLOWS_DIR;
    else process.env.FLOW_SPACES_WORKFLOWS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });

  const history = join(root, 'wf', 'execution_history');
  mkdirSync(history, { recursive: true });
  writeFileSync(join(root, 'wf', 'workflow.json'), JSON.stringify({ name: 'Example' }));
  const log = {
    id: 'b', workflowId: 'wf', startedAt: 20, finishedAt: 30, status: 'completed',
    steps: [{ output: 'result' }], snapshot: { nodes: [], edges: [] },
  };
  writeFileSync(join(history, 'a.json'), JSON.stringify({ ...log, id: 'a', startedAt: 10 }));
  writeFileSync(join(history, 'b.json'), JSON.stringify(log));
  assert.deepEqual(listAllExecutionLogs(1, true), [{
    id: 'b', workflowId: 'wf', workflowName: 'Example', startedAt: 20, finishedAt: 30,
    status: 'completed', stepCount: 1,
  }]);
  assert.deepEqual(listAllExecutionLogs(1), [{ ...log, workflowName: 'Example' }]);
});
