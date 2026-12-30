import type { Response } from 'express';
import { readAgentsConfig, type MiniAppProject } from '../storage/mini-app-store.js';
import { runMiniAppAgent, type MiniAppAgentRunInput } from '../services/mini-app-agent.js';

export function previewAgents(project: MiniAppProject) {
  const configs = readAgentsConfig(project.id) ?? [];
  // 预览聊天只展示 manifest.agents 声明的 agent；agents.json 可能包含
  // 运行期间或历史上额外注册的 agent，不能把它们暴露到 mini-app UI。
  const manifestAgentIds = new Set(
    (Array.isArray(project.agents) ? project.agents : [])
      .filter((agent): agent is Record<string, unknown> => !!agent && typeof agent === 'object' && !Array.isArray(agent))
      .map((agent) => typeof agent.id === 'string' ? agent.id : '')
      .filter(Boolean),
  );
  return configs
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .filter((c) => manifestAgentIds.has(String(c.id)))
    .map((c) => ({
      id: String(c.id),
      name: String(c.name ?? c.id),
      avatar: typeof c.avatar === 'string' ? c.avatar : undefined,
      introduction: typeof c.introduction === 'string' ? c.introduction : undefined,
      suggestions: Array.isArray(c.suggestions)
        ? c.suggestions.filter((s): s is string => typeof s === 'string')
        : [],
    }));
}

export function streamAgentChat(
  res: Response,
  input: Pick<MiniAppAgentRunInput, 'projectId' | 'agentId' | 'sessionId' | 'message' | 'route'>,
  openShared?: (write: (event: string, data: unknown) => void, signal: AbortSignal) => MiniAppAgentRunInput['shared'],
) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  let completed = false;
  let closed = false;

  res.on('close', () => {
    closed = true;
    if (!completed && !res.writableEnded) ac.abort();
  });

  const write = (event: string, data: unknown) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  runMiniAppAgent({
    user: res.locals.user,
    ...input,
    shared: openShared?.(write, ac.signal),
    stopSignal: ac.signal,
    onEvent: (event) => {
      if (event.type === 'reasoning') write('reasoning', { text: event.text, status: event.status });
      else if (event.type === 'tool_use') write('tool_use', { id: event.id, name: event.name, input: event.input });
      else if (event.type === 'tool_result') write('tool_result', { toolUseId: event.toolUseId, result: event.result });
      else if (event.type === 'output') write('text', { line: event.line });
    },
  })
    .then(({ userMessage, agentMessage }) => {
      completed = true;
      write('message_saved', { userMessage, agentMessage });
      if (!closed && !res.writableEnded) {
        res.write('event: done\ndata: {}\n\n');
        res.end();
      }
    })
    .catch((error: any) => {
      completed = true;
      write('error', { message: openShared ? '助手调用失败' : error?.message ?? String(error) });
      if (!closed && !res.writableEnded) res.end();
    });
  return () => {
    if (closed || completed) return;
    ac.abort();
    write('error', { message: '助手授权已失效' });
    res.end();
  };
}
