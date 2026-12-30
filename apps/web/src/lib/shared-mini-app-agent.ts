import type { sdk } from './sdk';
import { fetchWithAuth } from './auth';

type ChatApi = Pick<typeof sdk.miniApp, 'listAgents' | 'listAgentSessions' | 'agentHistory' | 'agentChat'
  | 'clearAgentHistory' | 'renameAgentSession' | 'branchAgentSession' | 'deleteAgentMessage' | 'answerAgentQuestion'>;

export type SharedAgent = ReturnType<typeof createSharedAgent>;

export function createSharedAgent(key: string) {
  const listeners = new Set<(event: string, data: unknown) => void>();
  async function request(action: string, params: object, signal?: AbortSignal) {
    const res = await fetchWithAuth('/api/shares/' + encodeURIComponent(key) + '/assistant', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, action }), signal,
    });
    if (!res.ok) throw Error('助手不可用，请刷新页面并检查分享权限');
    return res;
  }
  async function call(action: string, params: object) {
    return (await request(action, params)).json();
  }
  function respondClientRequest(requestId: string, result: unknown, ok = true, error?: string) {
    void call('respond', { requestId, result, ok, error }).catch(e => console.warn('助手操作结果提交失败', e));
  }
  return {
    host: {
      respondClientRequest,
      onTaskEvent(listener: (event: string, data: unknown) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    dispatch(data: Record<string, unknown>) {
      if (!listeners.size) return respondClientRequest(String(data.requestId), null, false, '请先打开项目');
      for (const listener of listeners) listener('miniApp.clientRequest', data);
    },
    forAgent(agentId: string): ChatApi {
      return {
        listAgents: () => call('list', {}),
        listAgentSessions: (_, id) => call('sessions', { agentId: id }),
        agentHistory: (_, sessionId, id) => call('history', { sessionId, agentId: id }),
        agentChat: (_, id, { sessionId, message }, opts) => request('chat', { agentId: id, sessionId, message }, opts?.signal ?? undefined),
        clearAgentHistory: (_, sessionId, id) => call('clear', { sessionId, agentId: id }),
        renameAgentSession: (_, sessionId, title) => call('rename', { agentId, sessionId, title }),
        branchAgentSession: (_, sessionId, messageId) => call('branch', { agentId, sessionId, messageId }),
        deleteAgentMessage: (_, sessionId, messageId) => call('delete', { agentId, sessionId, messageId }),
        answerAgentQuestion: (_, id, questionId, answer) => call('answer', { agentId: id, questionId, answer }),
      };
    },
  };
}
