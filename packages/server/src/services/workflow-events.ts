import type { ExecutionEventMap, WorkflowRunEvent } from '@flow-spaces/shared';
import type { ExecutionManager } from './execution-manager.js';

type Execute = Parameters<ExecutionManager['execute']>;
export type WorkflowListener = (event: WorkflowRunEvent) => void;

// execute 返回受理凭据。未排队时引擎也可能在返回前同步发出开始甚至失败事件。
export async function executeWithEvents(
  manager: ExecutionManager, request: Execute[0], owner: string, details?: Execute[4], listener?: WorkflowListener,
) {
  if (!listener) return manager.execute(request, owner, undefined, undefined, details);
  const { workflowId } = request;
  let accepted = false;
  const send = (event: WorkflowRunEvent) => {
    try {
      Promise.resolve(listener(event)).catch(error => console.error('[workflow] listener failed', error));
    } catch (error) {
      console.error('[workflow] listener failed', error);
    }
  };
  function accept(executionId: string) {
    if (accepted) return;
    accepted = true;
    send({ type: 'workflow:accepted', workflowId, executionId, status: 'running', timestamp: Date.now() });
  }
  const result = await manager.execute(request, owner, (channel, payload) => {
    // 子工作流日志和完整上下文只留在引擎内。
    if (channel === 'execution:log' || channel === 'execution:context') return;
    const { executionId, timestamp } = payload as ExecutionEventMap['workflow:started'];
    accept(executionId);
    const base = { workflowId, executionId, timestamp };
    switch (channel) {
      case 'workflow:started':
      case 'workflow:resumed':
        return send({ ...base, type: channel, status: 'running' });
      case 'workflow:paused':
        return send({ ...base, type: channel, status: 'paused' });
      case 'workflow:completed': {
        const { log } = payload as ExecutionEventMap['workflow:completed'];
        const ends = new Set(log.snapshot?.nodes.filter(n => n.type === 'end').map(n => n.id));
        let output: unknown;
        for (const step of log.steps) {
          if (ends.has(step.nodeId) && step.status === 'completed') output = step.output;
        }
        return send({ ...base, type: channel, status: 'completed', output });
      }
      case 'workflow:error':
        return send({ ...base, type: channel, status: 'error', error: (payload as ExecutionEventMap['workflow:error']).error.message });
      case 'node:start': {
        const { nodeId, nodeLabel } = payload as ExecutionEventMap['node:start'];
        return send({ ...base, type: channel, nodeId, nodeLabel });
      }
      case 'node:progress': {
        const { nodeId, message, progress } = payload as ExecutionEventMap['node:progress'];
        return send({ ...base, type: channel, nodeId, message, progress });
      }
      case 'node:complete':
      case 'node:error': {
        const { nodeId, step } = payload as ExecutionEventMap['node:complete'];
        return send({ ...base, type: channel, nodeId, nodeLabel: step.nodeLabel });
      }
    }
  }, undefined, details);
  accept(result.executionId);
  return result;
}
