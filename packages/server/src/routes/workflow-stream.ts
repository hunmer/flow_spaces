import type { Response } from 'express';
import type { WorkflowExecuteRequest } from '@flow-spaces/shared';
import { executionCaller } from '../services/accounts.js';
import type { ExecutionManager } from '../services/execution-manager.js';
import { executeWithEvents } from '../services/workflow-events.js';

export function streamWorkflows(
  res: Response, manager: ExecutionManager, owner: string, requests: WorkflowExecuteRequest[],
) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  let remaining = requests.length;
  // 排队和长耗时节点可能长时间无消息。断开只停止推送，不取消已提交的执行。
  let connection: Response | undefined = res;
  const heartbeat = setInterval(() => connection?.write(': keep-alive\n\n'), 15_000);
  const close = () => {
    clearInterval(heartbeat);
    connection = undefined;
  };
  res.once('close', close);
  const caller = executionCaller(res.locals.user);
  for (const request of requests) {
    const emit = (type: string, data: unknown) => {
      if (!connection) return;
      connection.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      if ((type === 'workflow:completed' || type === 'workflow:error') && --remaining === 0) {
        connection.end('event: done\ndata: {}\n\n');
        close();
      }
    };
    void executeWithEvents(manager, request, owner, { caller }, ({ type, ...data }) => emit(type, data))
      .catch(error => emit('workflow:error', {
        workflowId: request.workflowId, status: 'error', error: error?.message || String(error),
      }));
  }
}
