import type { WorkflowTemplate } from '@flow-spaces/shared';

// 商店模板 ID 如 text-to-image，对应本地工作流名称 text_to_image。
export function normalizeWorkflowKey(key: string): string {
  return key.trim().toLowerCase().replace(/-/g, '_');
}

/** 清单绑定的工作流在首次配置前也应出现在“当前工作流”中。 */
export function currentWorkflowIds(
  workflows: Pick<WorkflowTemplate, 'id' | 'name'>[],
  enabledWorkflows: string[] = [],
  configs: { workflowId: string }[] = [],
): Set<string> {
  const ids = new Set(configs.map(config => config.workflowId));
  const declared = new Set(enabledWorkflows.map(normalizeWorkflowKey));
  for (const workflow of workflows) {
    if (declared.has(normalizeWorkflowKey(workflow.id)) || declared.has(normalizeWorkflowKey(workflow.name))) {
      ids.add(workflow.id);
    }
  }
  return ids;
}
