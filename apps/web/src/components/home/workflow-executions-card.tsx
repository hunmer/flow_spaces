"use client";

/**
 * 首页「工作流执行记录」面板（从 marketing-home.tsx 的需求拆出）。
 *
 * 与首页图表共享执行摘要。
 * 文案：locales/{en,zh}/home.json 的 workflowExecutions 命名空间。
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslations } from "next-intl";
import { RiFlowChart, RiRefreshLine } from "@remixicon/react";

import { AgentIcon } from "@/components/common/agent-icon";
import { Select, SelectItem } from "@/components/base/select/select";
import { executionTable } from "@/lib/dashboard-executions";
import { formatDurationHms } from "@/lib/format";
import { sdk } from "@/lib/sdk";
import type { ExecutionSummary } from "@/hooks/use-invocation-stats";

function formatExecDuration(ms?: number) {
  if (!ms || ms < 0) return null;
  return formatDurationHms(ms);
}

const STATUS_STYLES: Record<string, string> = {
  running: "bg-accent-100 text-accent-700",
  completed: "bg-background-secondary-default text-text-secondary",
  paused: "bg-background-secondary-default text-text-secondary",
  error: "bg-background-secondary-default text-text-error-primary",
};

function InvocationCells({ invocation }: Pick<ExecutionSummary, "invocation">) {
  const t = useTranslations("home.workflowExecutions");
  const { miniApp, caller, source } = invocation ?? {};
  return (
    <>
      <td className="whitespace-nowrap px-3 py-2.5 text-text-secondary">
        {miniApp ? (
          <div className="flex items-center gap-2">
            <AgentIcon
              name={miniApp.name}
              icon={miniApp.icon}
              avatarUrl={miniApp.hasAvatar ? sdk.miniApp.getAvatarUrl(miniApp.id) : undefined}
              className="size-6"
              textSize="text-body-regular"
            />
            <bdi className="max-w-36 truncate" title={miniApp.name}>{miniApp.name}</bdi>
          </div>
        ) : source ? t(`sources.${source}`) : "—"}
      </td>
      <td className="px-3 py-2.5 text-text-secondary">
        {caller ? (
          <div className="flex items-center gap-2">
            <AgentIcon name={caller.name} avatarUrl={caller.avatarUrl} rounded="rounded-full" className="size-6" />
            <bdi className="max-w-32 truncate" title={caller.name}>{caller.name}</bdi>
          </div>
        ) : "—"}
      </td>
    </>
  );
}

export function WorkflowExecutionsCard({ logs, refresh }: {
  logs: ExecutionSummary[] | null;
  refresh: () => void;
}) {
  const t = useTranslations("home.workflowExecutions");
  const [source, setSource] = useState("all");
  const [caller, setCaller] = useState("all");
  const { apps, sources, callers, rows } = executionTable(logs ?? [], source, caller);
  const runningCount = rows.filter((l) => l.status === "running").length;
  const completedCount = rows.filter((l) => l.status === "completed").length;
  const failedCount = rows.filter((l) => l.status === "error").length;
  const doneCount = completedCount + failedCount;

  const stats = [
    { label: t("stats.totalRuns"), value: String(rows.length) },
    { label: t("stats.running"), value: String(runningCount) },
    {
      label: t("stats.successRate"),
      value: doneCount > 0 ? `${Math.round((completedCount / doneCount) * 100)}%` : "—",
    },
    { label: t("stats.failed"), value: String(failedCount) },
  ];

  return (
    <section className="flex w-full flex-col rounded-3xl border border-border-button-default bg-background-primary-default">
      <header className="flex flex-wrap items-center gap-3 border-b border-separator-border px-5 py-4">
        <h2 className="me-auto text-headline-medium text-text-primary">{t("title")}</h2>
        <Select size="sm" aria-label={t("table.source")} className="max-w-48"
          selectedKey={source} onSelectionChange={key => setSource(String(key))}>
          <SelectItem id="all">{t("allSources")}</SelectItem>
          {[...sources].map(kind => <SelectItem key={kind} id={kind}>{t(`sources.${kind}`)}</SelectItem>)}
          {[...apps].map(([id, name]) => <SelectItem key={id} id={id} textValue={name}><bdi className="truncate">{name}</bdi></SelectItem>)}
        </Select>
        <Select size="sm" aria-label={t("table.caller")} className="max-w-48"
          selectedKey={caller} onSelectionChange={key => setCaller(String(key))}>
          <SelectItem id="all">{t("allCallers")}</SelectItem>
          <SelectItem id="unknown">{t("unknownCaller")}</SelectItem>
          {[...callers].map(([id, name]) => <SelectItem key={id} id={id} textValue={name}><bdi className="truncate">{name}</bdi></SelectItem>)}
        </Select>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-body-regular text-text-secondary outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <RiRefreshLine className="size-4" aria-hidden="true" />
          {t("refresh")}
        </button>
      </header>

      {/* 统计行 */}
      <div className="grid grid-cols-2 gap-2 border-b border-separator-border px-5 py-3 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex flex-col gap-0.5">
            <span className="text-caption-1-semibold text-text-tertiary">{s.label}</span>
            <span className="text-title-3-semibold text-text-primary">{s.value}</span>
          </div>
        ))}
      </div>

      {/* 记录表 */}
      {logs === null ? (
        <div className="px-5 py-8 text-center text-body-regular text-text-tertiary">…</div>
      ) : rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-body-regular text-text-tertiary">
          {t(logs.length ? "noMatches" : "empty")}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-body-regular">
            <thead>
              <tr className="whitespace-nowrap border-b border-border-table text-caption-1-semibold text-text-tertiary">
                <th className="px-5 py-2 text-start font-semibold">{t("table.workflow")}</th>
                <th className="px-3 py-2 text-start font-semibold">{t("table.source")}</th>
                <th className="px-3 py-2 text-start font-semibold">{t("table.caller")}</th>
                <th className="px-3 py-2 text-start font-semibold">{t("table.status")}</th>
                <th className="px-3 py-2 text-start font-semibold">{t("table.started")}</th>
                <th className="px-3 py-2 text-start font-semibold">{t("table.duration")}</th>
                <th className="px-5 py-2 text-end font-semibold">{t("table.steps")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((log) => (
                <tr key={`${log.workflowId}/${log.id}`} className="border-b border-border-table last:border-b-0">
                  <td className="max-w-64 px-5 py-2.5">
                    <Link
                      to={`/workflows/${log.workflowId}${log.status === "running" || log.status === "paused" ? "" : `?logId=${log.id}`}`}
                      className="inline-flex min-w-0 max-w-full items-center gap-2 hover:text-text-primary hover:underline"
                    >
                      <RiFlowChart className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden="true" />
                      <span className="truncate text-text-primary">
                        {log.workflowName || log.workflowId}
                      </span>
                    </Link>
                  </td>
                  <InvocationCells invocation={log.invocation} />
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-caption-1-semibold ${STATUS_STYLES[log.status] ?? STATUS_STYLES.completed}`}
                    >
                      {t(`status.${log.status}` as never)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-text-secondary">
                    {log.startedAt
                      ? new Date(log.startedAt).toLocaleString()
                      : t("timePlaceholder")}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-text-tertiary">
                    {formatExecDuration(
                      log.status === "running" ? Date.now() - log.startedAt
                        : log.finishedAt ? log.finishedAt - log.startedAt : undefined,
                    ) ?? t("timePlaceholder")}
                  </td>
                  <td className="px-5 py-2.5 text-end text-text-tertiary">
                    {log.stepCount ?? log.steps?.length ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
