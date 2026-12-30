"use client";

/**
 * 首页「调用量」统计 hook：拉取已落盘的工作流执行日志，
 * 聚合成三个维度的调用次数序列：
 * - hourly  滚动 24 小时，每小时一个点；
 * - weekly  本周（周一起）每天一个点；
 * - monthly 本年每月一个点。
 *
 * 数据来源：首页图表和最近执行记录共用一次摘要查询
 * （GET /api/workflows/execution-logs/all，按 startedAt 聚合）。
 * 桶结构固定（24 / 7 / 12 个点，计数可为 0）；加载完成前返回 null。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ActiveWorkflowExecution, ExecutionLog } from "@flow-spaces/shared";
import { sdk } from "@/lib/sdk";
import { mergeExecutions } from "@/lib/dashboard-executions";

/** 历史记录先筛选，再由卡片限制展示条数。 */
const LIST_LIMIT = 2000;

export type UsagePoint = {
  /** X 轴短标签（如 "14:00" / "Wed" / "Mar"）。 */
  label: string;
  /** 该时段的调用次数。 */
  value: number;
};

export type InvocationStats = {
  /** 滚动 24 小时，每小时一个点。 */
  hourly: UsagePoint[];
  /** 本周（周一起）每天一个点。 */
  weekly: UsagePoint[];
  /** 本年每月一个点。 */
  monthly: UsagePoint[];
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatHourLabel(hourStart: number) {
  const d = new Date(hourStart);
  return `${String(d.getHours()).padStart(2, "0")}:00`;
}

/** 把执行日志按 startedAt 分桶到固定的三个序列。 */
function aggregate(logs: { startedAt: number }[], now = Date.now()): InvocationStats {
  // 滚动 24 小时桶：从当前整点往回数 23 个小时。
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hourStarts: number[] = [];
  for (let i = 23; i >= 0; i--) hourStarts.push(currentHour - i * HOUR_MS);
  const hourly = hourStarts.map((start) => ({ label: formatHourLabel(start), value: 0 }));
  const hourIndex = new Map<number, number>();
  hourStarts.forEach((start, i) => hourIndex.set(start, i));

  // 本周桶：周一 00:00 起 7 天。
  const nowDate = new Date(now);
  const dow = (nowDate.getDay() + 6) % 7; // 周一 = 0
  const weekStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - dow).getTime();
  const weekly = DAY_NAMES.map((label) => ({ label, value: 0 }));

  // 本年桶：1-12 月。
  const monthly = MONTH_NAMES.map((label) => ({ label, value: 0 }));

  for (const log of logs) {
    if (typeof log?.startedAt !== "number") continue;
    const t = log.startedAt;

    const hi = hourIndex.get(Math.floor(t / HOUR_MS) * HOUR_MS);
    if (hi !== undefined) hourly[hi].value += 1;

    const dayOffset = Math.floor((t - weekStart) / DAY_MS);
    if (dayOffset >= 0 && dayOffset < 7) weekly[dayOffset].value += 1;

    const logDate = new Date(t);
    if (logDate.getFullYear() === nowDate.getFullYear()) monthly[logDate.getMonth()].value += 1;
  }

  return { hourly, weekly, monthly };
}

export type ExecutionSummary = Pick<ExecutionLog, "id" | "workflowId" | "startedAt" | "finishedAt" | "status" | "invocation"> & {
  workflowName?: string;
  stepCount?: number;
  steps?: ExecutionLog["steps"]; // 兼容忽略 view 参数的旧服务器
};

export function useInvocationStats() {
  const [history, setHistory] = useState<ExecutionSummary[] | null>(null);
  const [active, setActive] = useState<ActiveWorkflowExecution[]>([]);
  const polling = useRef(false);
  const lastHistory = useRef(0);
  const previousIds = useRef<string[]>([]);

  const poll = useCallback(async (force = false) => {
    if (polling.current) return;
    polling.current = true;
    try {
      const live = await sdk.workflow.listActiveExecutions().catch(() => null);
      if (live) {
        const ids = new Set(live.map(row => row.executionId));
        if (previousIds.current.some(id => !ids.has(id))) lastHistory.current = 0;
        if (live.length || previousIds.current.length) setActive(live);
        previousIds.current = [...ids];
      }
      // 活跃会话只读内存。执行结束时立即补拉历史，定期补齐轮询间隔内结束的短任务。
      if (force || Date.now() - lastHistory.current >= 60_000) {
        const logs = await sdk.http.get<ExecutionSummary[]>(`/api/workflows/execution-logs/all?limit=${LIST_LIMIT}&view=summary`);
        setHistory(logs);
        lastHistory.current = Date.now();
      }
    } catch {
      setHistory(prev => prev ?? []);
    } finally {
      polling.current = false;
    }
  }, []);

  const refresh = useCallback(() => { void poll(true); }, [poll]);
  useEffect(() => {
    refresh();
    const tick = () => { if (!document.hidden) void poll(); };
    const timer = window.setInterval(tick, 3000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [poll, refresh]);
  const recent = useMemo(() => history || active.length ? mergeExecutions(history ?? [], active) : null, [history, active]);
  const usage = useMemo(() => recent ? aggregate(recent) : undefined, [recent]);
  return { usage, recent, refresh };
}
