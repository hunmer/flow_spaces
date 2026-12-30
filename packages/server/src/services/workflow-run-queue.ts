import type { Workflow } from '@flow-spaces/shared';
import type { ExecutionSession } from './execution-types.js';

interface Lane {
  limits: Workflow['executionLimits'];
  active: Set<string>;
  waiting: Map<string, () => void>;
  lastStart?: number;
  timer?: ReturnType<typeof setTimeout>;
}

// 同一工作流的直接执行和子工作流共用 FIFO。等候者只在获准时占用名额。
export class WorkflowRunQueue {
  private lanes = new Map<string, Lane>();

  update(workflow: Workflow) {
    const lane = this.lanes.get(workflow.id);
    if (!lane) return;
    lane.limits = workflow.executionLimits;
    this.drain(workflow.id, lane);
  }

  enter(workflow: Workflow, id: string, session: ExecutionSession): Promise<void> | undefined {
    const lane: Lane = this.lanes.get(workflow.id) ?? {
      limits: undefined, active: new Set(), waiting: new Map(),
    };
    this.lanes.set(workflow.id, lane);
    lane.limits = workflow.executionLimits;
    let wake: (() => void) | undefined;
    lane.waiting.set(id, () => wake?.());
    this.drain(workflow.id, lane);
    if (lane.active.has(id)) return;

    // 并行分支同时排队时只累计一次墙钟时间。由 await 恢复各自的异步执行上下文。
    const pending = session.pendingStarts ??= new Map();
    if (!pending.size) session.queuedAt = Date.now();
    return new Promise<void>(resolve => {
      pending.set(id, () => this.leave(workflow.id, id));
      wake = () => {
        pending.delete(id);
        if (!pending.size) {
          session.queueWaitMs = this.waited(session);
          session.queuedAt = undefined;
        }
        resolve();
      };
    });
  }

  waited(session: ExecutionSession) {
    return (session.queueWaitMs ?? 0) + (session.queuedAt === undefined ? 0 : Date.now() - session.queuedAt);
  }

  leave(workflowId: string, id: string) {
    const lane = this.lanes.get(workflowId);
    if (!lane) return;
    const wake = lane.waiting.get(id);
    if (!lane.active.delete(id) && !wake) return;
    lane.waiting.delete(id);
    wake?.();
    this.drain(workflowId, lane);
  }

  private drain(workflowId: string, lane: Lane) {
    clearTimeout(lane.timer);
    const max = lane.limits?.maxConcurrentRuns;
    const interval = lane.limits?.startIntervalSeconds;
    const intervalMs = interval && Number.isSafeInteger(interval) && interval > 0 ? interval * 1000 : 0;
    while (true) {
      if (max && max > 0 && lane.active.size >= max) return;
      const now = Date.now();
      const delay = lane.lastStart === undefined ? 0 : lane.lastStart + intervalMs - now;
      // 上次执行即使已结束，也要记住启动间隔，直到下一次可以立即启动。
      if (delay > 0 && (lane.waiting.size || !lane.active.size)) {
        lane.timer = setTimeout(() => this.drain(workflowId, lane), Math.min(delay, 2_147_483_647));
        lane.timer.unref();
        return;
      }
      const next = lane.waiting.entries().next().value;
      if (!next) {
        if (!lane.active.size) this.lanes.delete(workflowId);
        return;
      }
      const [id, wake] = next;
      lane.waiting.delete(id);
      lane.active.add(id);
      lane.lastStart = now;
      wake();
    }
  }
}
