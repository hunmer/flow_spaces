import assert from "node:assert/strict";
import test from "node:test";
import type { ExecutionSummary } from "@/hooks/use-invocation-stats";
import { executionTable, mergeExecutions } from "./dashboard-executions";

const run = {
  id: "job", workflowId: "flow", startedAt: 1, status: "completed",
  invocation: {
    source: "mini-app", miniApp: { id: "paint", name: "画图", hasAvatar: false },
    caller: { name: "小李", username: "li" },
  },
} satisfies ExecutionSummary;

test("筛选先于历史记录截断，支持按应用、来源类型和同名账号组合筛选", () => {
  const other = { ...run, id: "other", invocation: { ...run.invocation, caller: { name: "小李", username: "lee" } } };
  const logs = [...Array.from({ length: 25 }, (_, i) => ({ ...run, id: String(i), invocation: undefined })), other, run];
  assert.equal(executionTable(logs, "all", "all").rows.length, 20);
  assert.deepEqual(executionTable(logs, "app:paint", "user:li").rows, [run]);
  assert.deepEqual(executionTable(logs, "mini-app", "all").rows, [other, run]);
  assert.deepEqual(executionTable(logs, "web", "user:li").rows, []);
  assert.equal(executionTable(logs, "unknown", "unknown").rows.length, 20);
});

test("活跃任务置顶去重，结束后恢复历史记录", () => {
  const active = { executionId: run.id, workflowId: run.workflowId, workflowName: "flow",
    status: "running" as const, startedAt: 1, lastUpdatedAt: 2, stepCount: 3, invocation: run.invocation };
  const logs = mergeExecutions([run], [active, { ...active, executionId: "paused", status: "paused" }]);
  const { rows } = executionTable(logs, "app:paint", "user:li");
  assert.deepEqual(rows.map(row => row.status), ["running", "paused"]);
  assert.equal(rows[0].stepCount, 3);
  assert.deepEqual(mergeExecutions([run], []), [run]);
});
