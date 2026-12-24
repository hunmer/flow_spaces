# Mini App 工作流参数选项

在小应用前端调用 `window.AgentSpaces.getWorkflowParameterOptions(workflowId, parameterName)`，返回 `Promise<string[]>`。第一个参数是已保存工作流的 ID，第二个是开始节点输入字段的 `key`。

```js
const workflowId = 'd88dcb7c-7f5f-47c8-962c-89217a2c0ad6';
const models = await window.AgentSpaces.getWorkflowParameterOptions(workflowId, 'model');
const sizes = await window.AgentSpaces.getWorkflowParameterOptions(workflowId, 'size');
```

- 读取第一个开始节点的 `select` 选项，按原顺序去重，跳过空白和非字符串值。
- 缺少开始节点、字段或选项，或字段类型不是 `select` 时返回 `[]`。
- 参数无效、工作流不存在或请求失败时，Promise 会拒绝。调用方应显示错误并允许重试。
- 同一工作流的并发读取共用请求。再次打开设置或切换工作流时可重新读取最新选项。

生图工作流的 `model` 值已包含插件名，例如 `imgapi+gpt-image-2.6`。把用户选择的完整值作为 `input.model` 传入，无需另传 `plugin`。
