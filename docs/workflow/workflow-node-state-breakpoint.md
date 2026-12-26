# 节点状态与断点

从节点右键菜单设置。跳过会继续执行，禁用会中止工作流。开始断点在该节点执行前暂停，结束断点在执行后暂停。可在暂停节点继续或中断。

编辑器将 `nodeState`、`breakpoint` 保存到 [WorkflowNode](../../packages/shared/src/types/workflow.ts) 顶层，避免和节点业务参数冲突。清除断点时将菜单传入的 `null` 转成 `undefined`。运行或预览时锁定编辑，流程边界节点不提供普通菜单。

[执行测试](../../packages/server/test/workflow-controls.test.ts)验证跳过与禁用、暂停事件、恢复后每个节点只执行一次。
