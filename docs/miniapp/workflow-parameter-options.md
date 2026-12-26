# 工作流参数选项

用已保存工作流 ID 和开始节点的字段名读取 `select` 选项。保留用户选择的完整值，如 `imgapi+gpt-image-2.6`，直接传入 `input.model`。

```js
const [models, sizes] = await Promise.all(
  ['model', 'size'].map(key => window.AgentSpaces.getWorkflowParameterOptions(workflowId, key))
)
```

[客户端](../../apps/web/src/lib/workflow-api.ts)合并同一工作流的并发请求。空列表表示无可用选项，请求失败时显示错误并允许重试。边界示例见[参数测试](../../apps/web/src/lib/mini-app-workflows.test.ts)。
