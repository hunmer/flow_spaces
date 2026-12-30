import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import * as apps from '../storage/mini-app-store.js';
import { answerMiniAppAgentQuestion } from '../services/mini-app-agent.js';
import { previewAgents, streamAgentChat } from './mini-app-chat.js';

// Client tools travel on the requesting page's SSE stream, never the workspace broadcast channel.
const pending = new Map<string, {
  scope: string;
  token: string;
  finish: (result: unknown, error?: string) => void;
}>();

export function sharedAssistant(
  app: apps.MiniAppProject, key: string, body: Record<string, unknown> | undefined,
  res: Response, authorized: () => boolean,
) {
  const { id } = app;
  const { action, agentId, sessionId, messageId, message, title, questionId, answer, requestId } = body ?? {};
  const scope = createHash('sha256').update(JSON.stringify([key, res.locals.user.id])).digest('hex');
  const agents = previewAgents(app);
  if (action === 'list') return void res.json({ enableAgents: true, agents });
  if (action === 'respond') {
    const entry = typeof requestId === 'string' && pending.get(requestId);
    if (!entry || entry.scope !== scope || entry.token !== res.locals.token) return void res.sendStatus(404);
    entry.finish(body?.result, body?.ok === true ? undefined : String(body?.error || '分镜操作失败'));
    return void res.json({ ok: true });
  }
  if (!agents.some(agent => agent.id === agentId) || typeof agentId !== 'string') return void res.sendStatus(403);
  return apps.withSharedChat(scope, () => {
    if (action === 'sessions') {
      return void res.json({ sessions: apps.listChatSessions(id).filter(s => s.agentId === agentId) });
    }
    if (action === 'answer' && typeof questionId === 'string' && typeof answer === 'string' && answer.trim()) {
      if (!answerMiniAppAgentQuestion(scope, questionId, answer.trim())) return void res.sendStatus(404);
      return void res.json({ ok: true });
    }
    if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) return void res.sendStatus(400);
    const existing = apps.readChatSession(id, sessionId);
    if (existing && existing.agentId !== agentId) return void res.sendStatus(404);
    if (action === 'history') return void res.json({ messages: existing?.messages ?? [] });
    if (action === 'clear') {
      apps.clearAgentChats(id, sessionId, agentId);
      return void res.json({ ok: true });
    }
    if (action === 'rename' && typeof title === 'string' && title.trim()) {
      const session = apps.renameChatSession(id, sessionId, title.trim());
      return void (session ? res.json({ session }) : res.sendStatus(404));
    }
    if ((action === 'branch' || action === 'delete') && typeof messageId === 'string') {
      const session = action === 'branch' ? apps.branchChatSession(id, sessionId, randomUUID(), messageId)
        : apps.deleteChatMessage(id, sessionId, messageId);
      return void (session ? res.json({ session }) : res.sendStatus(404));
    }
    if (action !== 'chat' || typeof message !== 'string' || !message.trim()) return void res.sendStatus(400);
    return streamAgentChat(res, { projectId: id, agentId, sessionId, message, route: '/' }, (write, signal) => ({
      scope,
      requestClient(type, payload, timeoutMs = 30000) {
        if (signal.aborted || !authorized()) return Promise.reject(Error('分享授权已失效'));
        const requestId = randomUUID();
        return new Promise((resolve, reject) => {
          const finish = (result: unknown, error?: string) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            pending.delete(requestId);
            if (error) reject(Error(error));
            else resolve(result);
          };
          const abort = () => finish(null, '助手已停止');
          const timer = setTimeout(() => finish(null, 'Client request timed out'), timeoutMs);
          signal.addEventListener('abort', abort, { once: true });
          pending.set(requestId, { scope, token: res.locals.token, finish });
          write('client_request', { requestId, type, payload });
        });
      },
    }));
  });
}
