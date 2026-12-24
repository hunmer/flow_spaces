'use client';

import type { Workflow, WorkflowNode } from '@flow-spaces/shared';
import type { WorkflowIndexItem } from '@/components/workflows/workflow-template-card';
import type { WorkflowTemplatePreset } from '@/components/workflows/workflow-templates';
import { resolveStoreUrl } from './agent-store';
import { sdk } from './sdk';
import { workflowApi } from './workflow-api';

/**
 * 保存工作流模板：
 * - 模板携带的 agents 按 templateId 去重——已存在的 preset 复用，缺的按 createPreset 创建；
 * - 节点上的 agentConfigId 按新旧 id 映射重写；
 * - 只有明确更新同一 ID 时才允许覆盖。
 */
async function installWorkflowTemplate(
  templateData: WorkflowTemplatePreset['data'],
  id: string,
  update: boolean,
): Promise<Workflow> {
  const { name, description, nodes, edges, agents } = templateData;
  const idMap: Record<string, string> = {};

  // 获取已有 agent，按 templateId 去重
  const existingAgents = await sdk.agent.listPresets();
  const byTemplateId = new Map<string, string>();
  for (const agent of existingAgents) {
    if (agent.templateId) {
      byTemplateId.set(agent.templateId, agent.id);
    }
  }

  if (agents) {
    for (const [oldId, agentConfig] of Object.entries(agents)) {
      // 已有同 templateId 的 agent 则复用，不重复创建
      if (agentConfig.templateId && byTemplateId.has(agentConfig.templateId)) {
        idMap[oldId] = byTemplateId.get(agentConfig.templateId)!;
        continue;
      }
      const { id: _oldId, enabled: _en, ...createBody } = agentConfig;
      try {
        const created = await sdk.agent.createPreset(createBody);
        idMap[oldId] = created.id;
      } catch { /* ignore */ }
    }
  }

  const remappedNodes = nodes.map((n) => ({
    ...n,
    data: {
      ...n.data,
      agentConfigId: idMap[n.data.agentConfigId as string] ?? n.data.agentConfigId,
    },
  }));

  const data = { name, description, nodes: remappedNodes as unknown as WorkflowNode[], edges };
  return update ? workflowApi.update(id, data) : sdk.workflow.create({ id, ...data });
}

type StoreWorkflow = Pick<WorkflowIndexItem, 'id' | 'workflowId' | 'name' | 'filename'>;

export async function installWorkflowTemplateFromStore(
  item: StoreWorkflow,
  storeIndex: readonly StoreWorkflow[],
  targetWorkflowId?: string,
): Promise<void> {
  const installed = new Set((await workflowApi.list()).map(workflow => workflow.id));
  const installing = new Set<string>();

  async function install(entry: StoreWorkflow, updateId?: string): Promise<void> {
    const url = resolveStoreUrl(`workflows/${entry.filename}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`);
    const template: WorkflowTemplatePreset = await res.json();
    // 商店条目 ID 可以是别名。模板声明的原始工作流 ID 优先，旧模板沿用条目 ID。
    const id = template.data.id ?? entry.workflowId ?? template.id;
    if (typeof id !== 'string' || !id || template.id !== entry.id ||
        (entry.workflowId !== undefined && entry.workflowId !== id) ||
        (updateId !== undefined && updateId !== id)) {
      throw new Error('Workflow ID mismatch');
    }
    if (installing.has(id) || (!updateId && installed.has(id))) return;

    installing.add(id);
    try {
      for (const node of template.data.nodes) {
        const childId = node.data.workflowId;
        if (node.type !== 'sub_workflow' || typeof childId !== 'string' || !childId ||
            installed.has(childId) || installing.has(childId)) continue;
        const child = storeIndex.find(candidate => (candidate.workflowId ?? candidate.id) === childId);
        if (child) await install(child);
      }
      const saved = await installWorkflowTemplate(template.data, id, updateId !== undefined);
      if (saved.id !== id) throw new Error('Server changed the workflow ID');
      installed.add(id);
    } finally {
      installing.delete(id);
    }
  }

  await install(item, targetWorkflowId);
}
