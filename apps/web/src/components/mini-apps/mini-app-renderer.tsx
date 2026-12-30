/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as FlowSpacesUI from '@/lib/ui-exports';
import { sdk } from '@/lib/sdk';
import { fetchWithAuth } from '@/lib/auth';
import { resolveServerAssetUrl } from '@/lib/server';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/layout/theme-provider';
import { useMiniAppReactRenderer } from './react-renderer';
import { getTaskEventsSince } from './mini-app-task-events';
import { annotateMiniAppHtml } from '@/lib/mini-app-html-inspector';

export type MiniAppRenderType = 'react' | 'html';

interface MiniAppRendererProps {
  themeOverride?: 'light' | 'dark';
  type: MiniAppRenderType;
  sourceCode: string;
  onError: (error: string | null) => void;
  sharedApi?: Record<string, unknown>;
  componentProps?: Record<string, unknown>;
  className?: string;
  taskEvents?: MiniAppTaskEvent[];
  /** filename -> content map for local import resolution */
  files?: Record<string, string>;
  /** entry point filename (used to resolve relative imports from sourceCode) */
  mainFile?: string;
  compiled?: boolean;
  compiledCss?: string;
  allowScroll?: boolean;
  /** 显式传入 miniapp projectId（同进程渲染时 URL 不含 ?id=，无法从 location 解析） */
  projectId?: string;
  ticket?: string;
}

export interface MiniAppTaskEvent {
  event: string;
  data: unknown;
  timestamp?: string;
}

let flowSpacesUiMountCount = 0;
let initialFlowSpacesUi: unknown;

// ---- 沙箱 iframe 支持：用于需要原生 ESM / import map 的 HTML 项目（如 Excalidraw）----

/** 从当前预览页 URL 解析 miniapp projectId（兼容 ?id= 与 /mini-apps-preview/<id>）。 */
function getMiniAppProjectIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const { search, pathname } = window.location;
  const queryId = new URLSearchParams(search).get('id');
  if (queryId) return queryId;
  const m = pathname.match(/\/mini-apps-preview\/([^/?#]+)/);
  if (m) return decodeURIComponent(m[1]);
  return null;
}

/**
 * 将沙箱 HTML 中所有相对路径（./xxx、../xxx、xxx）重写为指向本地 src/file 路由的绝对 URL。
 * 命中：href="..."、src="..."、import ... from "..."、new URL("...",...)、URL 形如 ./xxx / 非 http 的裸路径。
 * 不改：已经是 http(s)、data:、blob:、//、#、绝对路径 /xxx 的 URL。
 */
function rewriteRelativePathsToSrcFile(html: string, srcFileBase: string): string {
  // 只重写真正的相对路径（以 ./ 或 ../ 开头）。
  // 裸模块名（react、react-dom/client、@scope/pkg）和绝对/协议 URL 不动，
  // 否则会破坏 import map 的裸模块映射。
  const rewritable = (val: string): boolean => /^\.\.?\//.test(val);
  const convert = (val: string) => {
    if (!rewritable(val)) return val;
    // 归一化 ./ 与 ../（假设无复杂 ../ 跨层，单项目 src 内平坦）
    const cleaned = val.replace(/^\.\//, '').replace(/(?:^|\/)\.\.\//g, '');
    return `${srcFileBase}${cleaned}`;
  };
  // href="..."、src="..."
  let out = html.replace(/(href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi, (_m, attr, _q, dq, sq) => {
    if (dq !== undefined) return `${attr}="${convert(dq)}"`;
    return `${attr}='${convert(sq)}'`;
  });
  // import x from "..." / import("...")
  out = out.replace(/(import\b[^;]*?from\s*|import\s*)\(\s*("([^"]*)"|'([^']*)')\s*\)/gi, (_m, kw, _q, dq, sq) => {
    const v = dq !== undefined ? dq : sq;
    return `${kw}("${convert(v)}")`;
  });
  out = out.replace(/(from|import)\s*("([^"]*)"|'([^']*)')/gi, (_m, kw, _q, dq, sq) => {
    if (dq !== undefined) return `${kw} "${convert(dq)}"`;
    return `${kw} '${convert(sq)}'`;
  });
  return out;
}

/**
 * 用沙箱 iframe（srcdoc）加载完整 HTML，让浏览器原生解析 import map、module script、<link>。
 * 用于 Excalidraw 这类需要原生 ESM 的项目；普通 HTML 项目仍走旧 innerHTML 路径。
 */
const MINI_APP_CONSOLE_BRIDGE_SOURCE = 'flow-spaces:mini-app-console';

function renderHtmlInSandboxIframe(container: HTMLDivElement, html: string, srcFileBase: string): () => void {
  container.innerHTML = '';
  let finalHtml = html;
  if (srcFileBase) {
    finalHtml = rewriteRelativePathsToSrcFile(html, srcFileBase);
    // Excalidraw 资源前缀占位符：index.html 里 window.EXCALIDRAW_ASSET_PATH = "__MINIAPP_SRC_FILE_BASE__"
    // 指向 src/file/ path 段 base，Excalidraw 运行时用 new URL("./fonts/x.woff2", base) 加载字体。
    finalHtml = finalHtml.replace(/__MINIAPP_SRC_FILE_BASE__/g, srcFileBase);
  }

  // srcdoc runs in a separate Window, so the host logger cannot observe its console.
  // Forward a formatted copy to the parent while retaining the iframe's native output.
  const consoleBridge = `<script>(function(){
    var mode = window.frameElement?.parentElement?.dataset.miniAppTheme;
    if (mode) {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(mode);
      document.documentElement.style.colorScheme = mode;
    }
    window.AgentSpaces = window.AgentSpacesAPI = {getCurrentUser: () => parent.AgentSpacesAPI.getCurrentUser()};
    var levels = ['debug','info','log','warn','error'];
    function format(value) {
      if (value instanceof Error) return value.stack || value.message;
      if (typeof value === 'string') return value;
      try { return JSON.stringify(value); } catch (_) { return String(value); }
    }
    levels.forEach(function(level) {
      var original = console[level];
      if (typeof original !== 'function') return;
      console[level] = function() {
        try {
          parent.postMessage({ source: '${MINI_APP_CONSOLE_BRIDGE_SOURCE}', level: level,
            args: Array.prototype.map.call(arguments, format) }, '*');
        } catch (_) {}
        return original.apply(console, arguments);
      };
    });
  })();</script>`;
  finalHtml = /<head\b[^>]*>/i.test(finalHtml)
    ? finalHtml.replace(/<head\b[^>]*>/i, (match) => `${match}${consoleBridge}`)
    : `${consoleBridge}${finalHtml}`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('srcdoc', finalHtml);
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms allow-modals allow-downloads');
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = '0';
  iframe.style.display = 'block';
  iframe.setAttribute('title', 'mini-app sandbox');
  container.appendChild(iframe);

  const handleMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow || event.data?.source !== MINI_APP_CONSOLE_BRIDGE_SOURCE) return;
    const level = event.data.level;
    if (!['debug', 'info', 'log', 'warn', 'error'].includes(level)) return;
    const args = Array.isArray(event.data.args) ? event.data.args : [];
    const target = console[level as 'debug' | 'info' | 'log' | 'warn' | 'error'];
    target?.apply(console, args);
  };
  window.addEventListener('message', handleMessage);
  return () => window.removeEventListener('message', handleMessage);
}

function installFlowSpacesUiGlobals() {
  if (flowSpacesUiMountCount === 0) {
    initialFlowSpacesUi = (window as any).FlowSpacesUI;
  }
  flowSpacesUiMountCount++;

  const previous = (window as any).FlowSpacesUI;
  (window as any).FlowSpacesUI = {
    ...FlowSpacesUI,
    ...(previous && typeof previous === 'object' ? previous : {}),
  };
  // 兼容存量 mini-app：window.AgentSpacesUI 与新名指向同一对象
  (window as any).AgentSpacesUI = (window as any).FlowSpacesUI;

  return () => {
    flowSpacesUiMountCount = Math.max(0, flowSpacesUiMountCount - 1);
    if (flowSpacesUiMountCount > 0) return;
    if (initialFlowSpacesUi === undefined) {
      delete (window as any).FlowSpacesUI;
      delete (window as any).AgentSpacesUI;
    } else {
      (window as any).FlowSpacesUI = initialFlowSpacesUi;
      (window as any).AgentSpacesUI = initialFlowSpacesUi;
    }
    initialFlowSpacesUi = undefined;
  };
}

export function MiniAppRenderer({
  themeOverride,
  type,
  sourceCode,
  onError,
  componentProps,
  sharedApi,
  className,
  taskEvents,
  files,
  mainFile,
  compiled = false,
  compiledCss,
  allowScroll = false,
  projectId,
  ticket,
}: MiniAppRendererProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sandboxCleanupRef = useRef<(() => void) | null>(null);
  const taskEventListenersRef = useRef(new Set<(event: string, data: unknown) => void>());
  const lastDispatchedTaskEventRef = useRef<MiniAppTaskEvent | null>(taskEvents?.at(-1) ?? null);
  const { resolvedTheme: globalTheme } = useTheme();
  const resolvedTheme = themeOverride ?? globalTheme;
  const resolvedComponentProps = useMemo(() => {
    const hostConfig = componentProps?.hostConfig;
    return {
      ...componentProps,
      hostConfig: {
        ...(hostConfig && typeof hostConfig === 'object' ? hostConfig : {}),
        colorMode: resolvedTheme,
      },
    };
  }, [componentProps, resolvedTheme]);
  const { clearReactRenderer } = useMiniAppReactRenderer({
    projectId,
    enabled: type === 'react',
    containerRef,
    sourceCode,
    onError,
    componentProps: resolvedComponentProps,
    files,
    mainFile,
    compiled,
  });

  useEffect(() => installFlowSpacesUiGlobals(), []);

  useEffect(() => {
    if (!compiledCss) return;
    const style = document.createElement('style');
    style.textContent = compiledCss;
    document.head.appendChild(style);
    return () => style.remove();
  }, [compiledCss]);

  useEffect(() => {
    const previousAgentSpaces = (window as any).AgentSpaces;
    const previousAgentSpacesApi = (window as any).AgentSpacesAPI;
    const taskEventListeners = taskEventListenersRef.current;
    const api = {
      ...(previousAgentSpaces && typeof previousAgentSpaces === 'object' ? previousAgentSpaces : {}),
      getCurrentUser: sdk.auth.me,
      onTaskEvent: (listener: (event: string, data: unknown) => void) => {
        taskEventListeners.add(listener);
        return () => taskEventListeners.delete(listener);
      },
      ...sharedApi,
    };
    (window as any).AgentSpaces = api;
    (window as any).AgentSpacesAPI = {
      ...(previousAgentSpacesApi && typeof previousAgentSpacesApi === 'object' ? previousAgentSpacesApi : {}),
      ...api,
    };

    return () => {
      taskEventListeners.clear();
      if (previousAgentSpaces === undefined) delete (window as any).AgentSpaces;
      else (window as any).AgentSpaces = previousAgentSpaces;
      if (previousAgentSpacesApi === undefined) delete (window as any).AgentSpacesAPI;
      else (window as any).AgentSpacesAPI = previousAgentSpacesApi;
    };
  }, [sharedApi]);

  useEffect(() => {
    const pendingEvents = getTaskEventsSince(taskEvents, lastDispatchedTaskEventRef.current);
    for (const taskEvent of pendingEvents) {
      for (const listener of taskEventListenersRef.current) listener(taskEvent.event, taskEvent.data);
    }
    if (taskEvents?.length) lastDispatchedTaskEventRef.current = taskEvents.at(-1) ?? null;
  }, [taskEvents]);

  const renderHtml = useCallback((html: string) => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    sandboxCleanupRef.current?.();
    sandboxCleanupRef.current = null;
    clearReactRenderer();

    const sourceProjectId = projectId || getMiniAppProjectIdFromLocation();
    if (import.meta.env.DEV && sourceProjectId) {
      html = annotateMiniAppHtml(html, sourceProjectId, mainFile || 'index.html');
    }

    // 沙箱分支：检测到 module script 或 importmap 时，用 iframe srcdoc 让浏览器原生解析 ESM/import map。
    // Excalidraw 等需要原生 ESM 的 HTML 项目走此路径；普通 HTML 项目走下方旧逻辑。
    const needsSandbox = /<script[^>]*\btype\s*=\s*["'](?:module|importmap)["'][^>]*>/i.test(html);
    if (needsSandbox) {
      let cancelled = false;
      sandboxCleanupRef.current = () => { cancelled = true; };
      async function mount() {
        let assetKey = ticket;
        if (!assetKey && sourceProjectId) {
          const response = await fetchWithAuth('/api/shares/preview/' + encodeURIComponent(sourceProjectId), { method: 'POST' });
          if (!response.ok) throw Error('资源授权失败');
          assetKey = (await response.json()).ticket;
        }
        if (cancelled) return;
        const base = assetKey ? resolveServerAssetUrl('/api/shares/assets/' + assetKey + '/') : '';
        sandboxCleanupRef.current = renderHtmlInSandboxIframe(container, html, base);
        onError(null);
      }
      void mount().catch(error => { if (!cancelled) onError(error.message); });
      return;
    }

    if (ticket) html = rewriteRelativePathsToSrcFile(html, resolveServerAssetUrl('/api/shares/assets/' + ticket + '/'));
    const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
    const scripts: string[] = [];
    const cleanHtml = html.replace(scriptRegex, (_match, content) => {
      scripts.push(content);
      return '';
    });

    container.innerHTML = cleanHtml;

    for (const script of scripts) {
      try {
        // 旧脚本按形参名访问：保留 AgentSpacesUI 形参兜底存量 mini-app
        const fn = new Function('container', 'props', 'FlowSpacesUI', 'AgentSpacesUI', 'AgentSpaces', 'AgentSpacesAPI', script);
        fn(
          container,
          resolvedComponentProps,
          (window as any).FlowSpacesUI,
          (window as any).AgentSpacesUI,
          (window as any).AgentSpaces,
          (window as any).AgentSpacesAPI,
        );
      } catch (err: any) {
        onError(`Script error: ${err.message}`);
        return;
      }
    }
    onError(null);
  }, [clearReactRenderer, onError, resolvedComponentProps, projectId, mainFile, ticket]);

  useEffect(() => () => {
    sandboxCleanupRef.current?.();
    sandboxCleanupRef.current = null;
  }, []);

  useEffect(() => {
    if (!sourceCode || type !== 'html') return;
    renderHtml(sourceCode);
  }, [sourceCode, type, renderHtml]);

  return (
    <div
      ref={containerRef}
      data-mini-app-theme={resolvedTheme}
      className={cn('h-full w-full', allowScroll ? 'overflow-auto' : 'overflow-hidden', resolvedTheme,
        themeOverride && themeOverride !== globalTheme && 'mini-app-theme-override bg-background text-foreground', className)}
      style={{ colorScheme: resolvedTheme }}
    />
  );
}
