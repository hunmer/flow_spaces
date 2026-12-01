'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { pluginApi, type WorkflowPlugin } from '@/lib/workflow-plugin-api';
import { sdk } from '@/lib/sdk';
import { fetchWithAuth } from '@/lib/auth';
import type { PluginConfigField } from '@flow-spaces/shared';

export interface PluginWithTools extends WorkflowPlugin {
  tools: { name: string; description: string; input_schema?: Record<string, unknown> }[];
}

/**
 * 加载插件列表 + 插件工具 + 开关管理
 */
export function usePluginList({
  projectId,
  enabledPlugins,
  onEnabledPluginsChange,
  active = true,
  loadTools = false,
  persistEnabledPlugins = true,
}: {
  projectId: string;
  enabledPlugins: string[];
  onEnabledPluginsChange: (plugins: string[]) => void;
  active?: boolean;
  loadTools?: boolean;
  /** 切换开关时是否调用 sdk.miniApp.update 持久化（mini-app 场景 true，workflow 场景 false） */
  persistEnabledPlugins?: boolean;
}) {
  const [catalog, setCatalog] = useState<{ plugins: WorkflowPlugin[]; ids: string[] } | null>(null);
  const [toolsByPlugin, setToolsByPlugin] = useState<Record<string, PluginWithTools['tools']> | null>(null);
  const [revision, setRevision] = useState(0);
  const plugins = catalog?.plugins;
  const pluginIds = catalog?.ids;

  const enabledSet = useMemo(() => new Set(enabledPlugins), [enabledPlugins]);

  const reload = useCallback(() => {
    setCatalog(null);
    setToolsByPlugin(null);
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    if (!active) {
      setCatalog(null);
      setToolsByPlugin(null);
      return;
    }
    let cancelled = false;
    pluginApi.list().then(items => {
      if (!cancelled) setCatalog({ plugins: items, ids: items.map(item => item.id) });
    }).catch(error => {
      if (cancelled) return;
      console.error('[usePluginList] Failed to load plugins', error);
      setCatalog({ plugins: [], ids: [] });
    });
    return () => { cancelled = true; };
  }, [active, revision]);

  useEffect(() => {
    if (!active || !loadTools || !pluginIds?.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const map: Record<string, PluginWithTools['tools']> = {};
    void Promise.all(pluginIds.map(async (id) => {
      try {
        const resp = await fetchWithAuth(`/api/plugins/${encodeURIComponent(id)}/tools`, { signal });
        if (!resp.ok) return;
        const tools = await resp.json();
        if (Array.isArray(tools) && tools.length > 0) map[id] = tools;
      } catch { /* ignore */ }
    })).then(() => {
      if (!signal.aborted) setToolsByPlugin(map);
    });
    return () => controller.abort();
  }, [active, loadTools, pluginIds]);

  const togglePlugin = useCallback(async (pluginId: string) => {
    const next = new Set(enabledPlugins);
    const enabling = !next.has(pluginId);
    if (enabling) {
      next.add(pluginId);
      const plugin = plugins?.find(p => p.id === pluginId);
      if (plugin && !plugin.enabled) {
        await pluginApi.enable(pluginId);
        setCatalog(current => current && {
          ...current,
          plugins: current.plugins.map(item => item.id === pluginId ? { ...item, enabled: true } : item),
        });
      }
    } else {
      next.delete(pluginId);
    }
    const arr = Array.from(next);
    onEnabledPluginsChange(arr);
    if (persistEnabledPlugins) {
      await sdk.miniApp.update(projectId, { enabledPlugins: arr });
    }
  }, [enabledPlugins, plugins, projectId, onEnabledPluginsChange, persistEnabledPlugins]);

  /** 拿到某个插件的 config 字段 */
  const getPluginConfig = useCallback((pluginId: string): PluginConfigField[] => {
    return plugins?.find(p => p.id === pluginId)?.config || [];
  }, [plugins]);

  return {
    plugins: plugins ?? [],
    toolsByPlugin: toolsByPlugin ?? {},
    loading: active && catalog === null,
    toolsLoading: active && loadTools && Boolean(pluginIds?.length) && toolsByPlugin === null,
    enabledSet,
    togglePlugin,
    getPluginConfig,
    reload,
  };
}
