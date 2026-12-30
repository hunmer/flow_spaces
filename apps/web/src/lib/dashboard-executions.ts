import type { ActiveWorkflowExecution } from "@flow-spaces/shared";
import type { ExecutionSummary } from "@/hooks/use-invocation-stats";

export function mergeExecutions(history: ExecutionSummary[], active: ActiveWorkflowExecution[]) {
  const ids = new Set(active.map(row => row.executionId));
  return [
    ...active.map(({ executionId, ...row }) => ({ ...row, id: executionId })),
    ...history.filter(row => !ids.has(row.id)),
  ];
}

export function executionTable(logs: ExecutionSummary[], source: string, caller: string) {
  const apps = new Map<string, string>();
  const sources = new Set<string>();
  const callers = new Map<string, string>();
  const live: ExecutionSummary[] = [];
  const history: ExecutionSummary[] = [];
  for (const log of logs) {
    const info = log.invocation;
    const app = info?.miniApp;
    const appKey = app && `app:${app.id}`;
    const kind = info?.source ?? "unknown";
    const { name, username } = info?.caller ?? {};
    const callerKey = username ? `user:${username}` : name ? `name:${name}` : "unknown";
    sources.add(kind);
    if (app && appKey && !apps.has(appKey)) apps.set(appKey, app.name);
    if (name && !callers.has(callerKey)) {
      callers.set(callerKey, username && username !== name ? `${name} (@${username})` : name);
    }
    if (source !== "all" && source !== kind && source !== appKey) continue;
    if (caller !== "all" && caller !== callerKey) continue;
    if (log.status === "running" || log.status === "paused") live.push(log);
    else if (history.length < 20) history.push(log);
  }
  return { apps, sources, callers, rows: [...live, ...history] };
}
