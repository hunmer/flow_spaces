'use client';

import { WorkflowPluginsPanel } from './workflow-plugins-dialog';

/**
 * /plugins 独立插件管理页（侧边栏入口）。
 * 无工作流上下文，等价于原列表页以 workflow={null} 打开的插件弹窗；
 * 编辑器内绑定 workflow 的场景仍走 WorkflowPluginsDialog 弹窗形态。
 */
export function WorkflowPluginsPage() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <WorkflowPluginsPanel
        active
        asPage
        workflow={null}
        onWorkflowChange={() => {}}
      />
    </div>
  );
}
