import type { BuiltInAgentToolName, WorkflowAgentTimelineItem, WorkflowAgentToolCall } from '@flow-spaces/shared';
import type { HttpClient } from '../client';

export interface ChatAgent {
  id: string;
  name: string;
  role?: 'agent';
  runtimeKind?: 'langchain';
  avatar?: string;
  avatarUrl?: string;
  icon?: string;
  backgroundUrl?: string;
  description?: string;
  systemPrompt?: string;
  modelProvider?: string;
  modelId?: string;
  providerId?: string;
  provider?: string;
  model: string;
  apiKey?: string;
  baseURL?: string;
  apiBase?: string;
  workingDir?: string;
  mcps?: Record<string, unknown>;
  skills?: Array<string | { name: string; content?: string }>;
  tools?: BuiltInAgentToolName[];
  boundWorkflowIds?: string[];
  boundWorkflowPluginTools?: Array<{ pluginId: string; toolName: string }>;
  outputStyle?: string;
  suggestions?: string[];
  openingMessage?: string;
  temperature?: number;
  maxTokens?: number;
  enabled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  agentId: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: string;
  thinking?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  toolCalls?: WorkflowAgentToolCall[];
  timeline?: WorkflowAgentTimelineItem[];
  metadata?: {
    systemPrompt?: string;
    fullPrompt?: string;
  };
}

export interface ChatWorkspace {
  id: string;
  name: string;
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatSession {
  id: string;
  workspaceId: string;
  agentId: string;
  title?: string;
  archived?: boolean;
  editorDirectoryTabs?: Array<{ id: string; path: string }>;
  activeEditorDirectoryTabId?: string;
  contextLength?: number;
  createdAt: string;
  updatedAt: string;
}

export function createChatApi(http: Pick<HttpClient, 'get' | 'post' | 'put' | 'patch' | 'delete'>) {
  return {
    listAgents: (): Promise<ChatAgent[]> =>
      http.get('/api/chat/agents'),

    createAgent: (data: Omit<ChatAgent, 'id' | 'createdAt' | 'updatedAt'>): Promise<ChatAgent> =>
      http.post('/api/chat/agents', data),

    updateAgent: (id: string, data: Partial<ChatAgent>): Promise<ChatAgent> =>
      http.put(`/api/chat/agents/${id}`, data),

    deleteAgent: (id: string): Promise<void> =>
      http.delete(`/api/chat/agents/${id}`),

    listMessages: (agentId: string, limit?: number, before?: string): Promise<ChatMessage[]> => {
      const params: string[] = [];
      if (limit) params.push(`limit=${limit}`);
      if (before) params.push(`before=${encodeURIComponent(before)}`);
      const qs = params.length ? `?${params.join('&')}` : '';
      return http.get(`/api/chat/agents/${agentId}/messages${qs}`);
    },

    saveMessage: (
      agentId: string,
      data: Omit<ChatMessage, 'id' | 'timestamp' | 'agentId'>,
    ): Promise<ChatMessage> =>
      http.post(`/api/chat/agents/${agentId}/messages`, data),

    clearMessages: (agentId: string): Promise<void> =>
      http.delete(`/api/chat/agents/${agentId}/messages`),





    workspaceFileContent: (agentId: string, path: string): Promise<{ content: string; encoding: string }> =>
      http.get(`/api/chat/agents/${agentId}/workspace/content?path=${encodeURIComponent(path)}`),

    // Workspace CRUD
    listWorkspaces: (): Promise<ChatWorkspace[]> =>
      http.get('/api/chat/workspaces'),

    createWorkspace: (data: { name: string; agentIds?: string[] }): Promise<ChatWorkspace> =>
      http.post('/api/chat/workspaces', data),

    updateWorkspace: (id: string, data: { name?: string; agentIds?: string[] }): Promise<ChatWorkspace> =>
      http.put(`/api/chat/workspaces/${id}`, data),

    deleteWorkspace: (id: string): Promise<void> =>
      http.delete(`/api/chat/workspaces/${id}`),

    // Session CRUD
    listSessions: (workspaceId: string): Promise<ChatSession[]> =>
      http.get(`/api/chat/workspaces/${workspaceId}/sessions`),

    createSession: (workspaceId: string, agentId: string): Promise<ChatSession> =>
      http.post(`/api/chat/workspaces/${workspaceId}/sessions`, { agentId }),


    updateSession: (workspaceId: string, sessionId: string, data: Partial<Pick<ChatSession, 'title' | 'archived' | 'editorDirectoryTabs' | 'activeEditorDirectoryTabId' | 'contextLength'>>): Promise<ChatSession> =>
      http.patch(`/api/chat/workspaces/${workspaceId}/sessions/${sessionId}`, data),

    deleteSession: (workspaceId: string, sessionId: string): Promise<void> =>
      http.delete(`/api/chat/workspaces/${workspaceId}/sessions/${sessionId}`),

    // Session Messages
    listSessionMessages: (workspaceId: string, sessionId: string): Promise<ChatMessage[]> =>
      http.get(`/api/chat/sessions/${sessionId}/messages?workspaceId=${encodeURIComponent(workspaceId)}`),

    saveSessionMessage: (
      workspaceId: string,
      sessionId: string,
      data: Omit<ChatMessage, 'id' | 'timestamp' | 'agentId'>,
    ): Promise<ChatMessage> =>
      http.post(`/api/chat/sessions/${sessionId}/messages?workspaceId=${encodeURIComponent(workspaceId)}`, data),

    clearSessionMessages: (workspaceId: string, sessionId: string): Promise<void> =>
      http.delete(`/api/chat/sessions/${sessionId}/messages?workspaceId=${encodeURIComponent(workspaceId)}`),

    // Workspace State (tab persistence)
    getWorkspaceState: (workspaceId: string): Promise<{ openSessionTabIds: string[]; openFileTabs: Array<{ path: string; agentId: string }>; activeTab: { type: string; id: string } | null }> =>
      http.get(`/api/chat/workspaces/${workspaceId}/state`),

    saveWorkspaceState: (workspaceId: string, state: Record<string, unknown>): Promise<void> =>
      http.put(`/api/chat/workspaces/${workspaceId}/state`, state),
  };
}