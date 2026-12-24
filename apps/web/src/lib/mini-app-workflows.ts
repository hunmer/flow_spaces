import type { WorkflowNode, WorkflowTemplate } from '@flow-spaces/shared';

export function createWorkflowParameterOptionsReader(
  getWorkflow: (id: string) => Promise<{ nodes: Pick<WorkflowNode, 'type' | 'data'>[] }>,
) {
  return async function getWorkflowParameterOptions(workflowId: string, parameterName: string): Promise<string[]> {
    const id = workflowId.trim();
    const key = parameterName.trim();
    if (!id || !key || id === '.' || id === '..' || /[\\/?#]/.test(id)) {
      throw new TypeError('请提供有效的工作流 ID 和参数名');
    }
    const workflow = await getWorkflow(id);
    const fields = workflow.nodes.find(node => node.type === 'start')?.data.inputFields;
    if (!Array.isArray(fields)) return [];
    const field = fields.find(item => item?.key === key && item.type === 'select');
    if (!Array.isArray(field?.options)) return [];
    const values = field.options.filter((value: unknown): value is string =>
      typeof value === 'string' && value.trim().length > 0);
    return [...new Set<string>(values)];
  };
}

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
