# 交互节点

需要用户反馈才能继续时，参照 `table_display`。其纯展示、单选、多选路径由[执行测试](../../packages/server/test/workflow-controls.test.ts)覆盖。

1. 在 [workflow-ws.ts](../../packages/shared/src/types/workflow-ws.ts) 定义 `InteractionType` 和请求数据，按[内置节点指南](builtin-workflow-node-registration.md)注册。
2. [执行器](../../packages/server/src/services/execution-manager.ts)在需要确认时等待 `interactionManager.request`，将请求发给执行会话的拥有者。普通展示路径直接返回结果。
3. 在 [customView](../../apps/web/src/lib/workflow-nodes/definitions/display.ts) 同时匹配 [pendingInteraction](../../apps/web/src/stores/workflow-editor/interaction.ts) 的 `nodeId` 与 `interactionType`，避免同类节点响应彼此的确认请求。用户提交后调用 `resolveInteraction(result)`。插件视图入口见[插件指南](plugin-guide.md)。
