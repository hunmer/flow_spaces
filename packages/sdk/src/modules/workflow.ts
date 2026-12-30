import type { HttpClient } from '../client';
import type { RequestOptions } from '../types';
import type { WorkflowExecuteRequest, WorkflowRunEvent } from '@flow-spaces/shared';
import type { WorkflowTemplate, WorkflowNode, WorkflowFolder, WorkflowVersion, ExecutionLog, OperationEntry, StagedNode, WorkflowEdge, ActiveWorkflowExecution } from '@flow-spaces/shared';

// Re-export from shared for convenience
export type { OperationEntry, StagedNode };

type WorkflowResult = Extract<WorkflowRunEvent, { type: 'workflow:completed' | 'workflow:error' }>;

async function readExecution(response: Response, onEvent?: (event: WorkflowRunEvent) => void): Promise<WorkflowResult> {
  if (!response.ok || !response.body) throw new Error(`Workflow request failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', type = '', executionId = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop()!;
      for (const line of lines) {
        if (line.startsWith('event:')) type = line.slice(6).trim();
        if (!line.startsWith('data:') || !type || type === 'done') continue;
        const event = { type, ...JSON.parse(line.slice(5)) } as WorkflowRunEvent;
        if (!event.executionId) throw new Error(event.type === 'workflow:error' ? event.error : 'Missing execution ID');
        executionId = event.executionId;
        onEvent?.(event);
        if (event.type === 'workflow:error' || (event.type === 'workflow:completed' && event.status === 'completed')) return event;
      }
    }
    throw new Error(`Workflow stream disconnected before completion (${executionId})`);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createWorkflowApi(http: HttpClient) {
  return {
    /** 订阅本次执行。取消监听不会停止工作流，断线后用已受理的 executionId 查记录。 */
    execute: async (id: string, body: Omit<WorkflowExecuteRequest, 'workflowId' | 'dryRun'> = {},
      onEvent?: (event: WorkflowRunEvent) => void, options?: RequestOptions) =>
      readExecution(await http.sse(`/api/workflows/${encodeURIComponent(id)}/execute`, body, options), onEvent),

    // ---- Workflow CRUD ----
    list: (folderId?: string | null): Promise<WorkflowTemplate[]> =>
      http.get(`/api/workflows${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`),

    get: (id: string): Promise<WorkflowTemplate> =>
      http.get(`/api/workflows/${id}`),

    create: (data: Partial<WorkflowTemplate>): Promise<WorkflowTemplate> =>
      http.post('/api/workflows', data),

    update: (id: string, data: Partial<WorkflowTemplate>): Promise<WorkflowTemplate> =>
      http.put(`/api/workflows/${id}`, data),

    delete_: (id: string): Promise<void> =>
      http.delete(`/api/workflows/${id}`),

    duplicate: (id: string): Promise<WorkflowTemplate> =>
      http.post(`/api/workflows/${id}/duplicate`),

    recordOpen: (id: string): Promise<WorkflowTemplate> =>
      http.post(`/api/workflows/${id}/open`),

    // ---- Folders ----
    listFolders: (): Promise<WorkflowFolder[]> =>
      http.get('/api/workflows/folders'),

    createFolder: (data: Partial<WorkflowFolder>): Promise<WorkflowFolder> =>
      http.post('/api/workflows/folders', data),

    updateFolder: (id: string, data: Partial<WorkflowFolder>): Promise<WorkflowFolder> =>
      http.put(`/api/workflows/folders/${id}`, data),

    deleteFolder: (id: string): Promise<void> =>
      http.delete(`/api/workflows/folders/${id}`),

    // ---- Versions ----
    listVersions: (workflowId: string): Promise<WorkflowVersion[]> =>
      http.get(`/api/workflows/${workflowId}/versions`),

    addVersion: (workflowId: string, data: { name: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] }): Promise<WorkflowVersion> =>
      http.post(`/api/workflows/${workflowId}/versions`, data),

    getVersion: (workflowId: string, versionId: string): Promise<WorkflowVersion> =>
      http.get(`/api/workflows/${workflowId}/versions/${versionId}`),

    deleteVersion: (workflowId: string, versionId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/versions/${versionId}`),

    clearVersions: (workflowId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/versions`),

    // ---- Execution Logs ----
    listAllExecutionLogs: (limit = 50): Promise<(ExecutionLog & { workflowName?: string })[]> =>
      http.get(`/api/workflows/execution-logs/all?limit=${limit}`),

    listActiveExecutions: (): Promise<ActiveWorkflowExecution[]> =>
      http.get('/api/workflows/active-executions'),

    listExecutionLogs: (workflowId: string): Promise<ExecutionLog[]> =>
      http.get(`/api/workflows/${workflowId}/execution-logs`),

    getExecutionLog: (workflowId: string, logId: string): Promise<ExecutionLog> =>
      http.get(`/api/workflows/${workflowId}/execution-logs/${logId}`),

    getExecutionLogPath: (workflowId: string, logId: string): Promise<{ path: string }> =>
      http.get(`/api/workflows/${workflowId}/execution-logs/${logId}/path`),

    deleteExecutionLog: (workflowId: string, logId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/execution-logs/${logId}`),

    clearExecutionLogs: (workflowId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/execution-logs`),

    // ---- Operation History ----
    loadOperationHistory: (workflowId: string): Promise<OperationEntry[]> =>
      http.get(`/api/workflows/${workflowId}/operation-history`),

    saveOperationHistory: (workflowId: string, entries: OperationEntry[]): Promise<void> =>
      http.putVoid(`/api/workflows/${workflowId}/operation-history`, { entries }),

    clearOperationHistory: (workflowId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/operation-history`),

    // ---- Staging ----
    loadStaging: (workflowId: string): Promise<StagedNode[]> =>
      http.get(`/api/workflows/${workflowId}/staging`),

    saveStaging: (workflowId: string, nodes: StagedNode[]): Promise<void> =>
      http.putVoid(`/api/workflows/${workflowId}/staging`, { nodes }),

    clearStaging: (workflowId: string): Promise<void> =>
      http.delete(`/api/workflows/${workflowId}/staging`),

    // ---- Workflow Agent Chat ----
  };
}
