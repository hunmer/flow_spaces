# 新增内置节点

1. 在[对应分类](../../apps/web/src/lib/workflow-nodes/definitions/)加入 [NodeTypeDefinition](../../packages/shared/src/types/workflow.ts)。新增分类还要在 [registry.ts](../../apps/web/src/lib/workflow-nodes/registry.ts) 合并。已保存的工作流用 `type` 和属性 `key` 查找节点与参数，重命名需要迁移旧数据。
2. 参照 [flow-control.ts](../../apps/web/src/lib/workflow-nodes/definitions/flow-control.ts) 的 `switch` 动态出口和 `loop` 条件字段，或 [display.ts](../../apps/web/src/lib/workflow-nodes/definitions/display.ts) 的表格配置。按需使用[组合节点](compound-workflow-nodes.md)或[交互视图](interactive-nodes.md)。
3. 在 [ExecutionManager.dispatchNode](../../packages/server/src/services/execution-manager.ts) 接入执行逻辑，并验证返回值与[输出声明](workflow-output-field-types.md)一致。仅画布辅助节点可关闭输入字段和连接点。插件逻辑见[插件指南](plugin-guide.md)。

`node --test scripts/workflow-contracts.test.mjs` 校验真实注册表的命名、重复键、下拉选项与默认值、字段依赖和连接点。
