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
 * - targetWorkflowId 传入时视为「更新」分支（覆盖同名工作流），否则新建工作流。
 */
async function installWorkflowTemplate(
  templateData: WorkflowTemplatePreset['data'],
  targetWorkflowId?: string,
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

  // 已安装（更新）：覆盖同名工作流的节点/边/描述；未安装（导入）：新建工作流
  if (targetWorkflowId) {
    return workflowApi.update(targetWorkflowId, {
      name,
      description,
      nodes: remappedNodes as unknown as WorkflowNode[],
      edges,
    });
  }
  return sdk.workflow.create({ name, description, nodes: remappedNodes as unknown as WorkflowNode[], edges });
}

type StoreWorkflow = Pick<WorkflowIndexItem, 'id' | 'name' | 'filename'>;

export async function installWorkflowTemplateFromStore(
  item: StoreWorkflow,
  storeIndex: readonly StoreWorkflow[],
  targetWorkflowId?: string,
): Promise<void> {
  const localWorkflows = new Map<string, Workflow>();
  const installedDependencies = new Map<string, Workflow>();
  const installing = new Set<string>();
  let loadedLocalWorkflows = false;

  async function install(entry: StoreWorkflow, targetId?: string): Promise<Workflow> {
    const url = resolveStoreUrl(`workflows/${entry.filename}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`);
    const template: WorkflowTemplatePreset = await res.json();
    const nodes: WorkflowTemplatePreset['data']['nodes'] = [];

    installing.add(entry.id);
    try {
      for (const node of template.data.nodes) {
        const { workflowId, workflowName } = node.data;
        if (node.type !== 'sub_workflow' || typeof workflowId !== 'string' || !workflowId) {
          nodes.push(node);
          continue;
        }

        if (!loadedLocalWorkflows) {
          for (const workflow of await workflowApi.list()) localWorkflows.set(workflow.id, workflow);
          loadedLocalWorkflows = true;
        }
        const exactMatch = localWorkflows.get(workflowId);
        if (exactMatch && exactMatch.id !== targetId) {
          nodes.push(node);
          continue;
        }

        // 旧模板中的 workflowId 属于发布环境，workflowName 可用于定位商店中的依赖。
        const storeMatches = storeIndex.filter(candidate => candidate.name === workflowName);
        const dependency = storeIndex.find(candidate => candidate.id === workflowId)
          ?? (storeMatches.length === 1 ? storeMatches[0] : undefined);
        const name = dependency?.name ?? workflowName;
        const localMatches = Array.from(localWorkflows.values()).filter(workflow =>
          workflow.id !== targetId && workflow.name === name,
        );
        let resolved = localMatches.length === 1 ? localMatches[0] : undefined;
        if (!resolved && localMatches.length === 0 && dependency && !installing.has(dependency.id)) {
          resolved = installedDependencies.get(dependency.id) ?? await install(dependency);
          installedDependencies.set(dependency.id, resolved);
        }
        nodes.push(resolved ? {
          ...node,
          data: { ...node.data, workflowId: resolved.id, workflowName: resolved.name },
        } : node);
      }
      const saved = await installWorkflowTemplate({ ...template.data, nodes }, targetId);
      localWorkflows.set(saved.id, saved);
      return saved;
    } finally {
      installing.delete(entry.id);
    }
  }

  await install(item, targetWorkflowId);
}
