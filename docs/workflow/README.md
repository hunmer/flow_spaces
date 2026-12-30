# 工作流开发

- [调用工作流：SSE 事件、断线回查与防止重复提交](calling-workflows.md)
- 新增[内置节点](builtin-workflow-node-registration.md)、[输出字段](workflow-output-field-types.md)或[交互视图](interactive-nodes.md)
- 设计[组合节点](compound-workflow-nodes.md)，维护[循环画布](loop-loop-body-implementation.md)和[断点](workflow-node-state-breakpoint.md)
- 编写[插件](plugin-guide.md)并[本地测试](plugin-local-testing.md)
- 在 [Mini App](../miniapp/workflow-parameter-options.md) 中读取工作流参数

## 订阅一次执行

`POST /api/workflows/:workflowId/execute` 和 `POST /api/workflows/hook/:hookName` 返回 SSE。SDK 在执行过程中逐条调用监听器，Promise 返回本次执行的完成或错误事件。

```ts
const result = await sdk.workflow.execute(workflowId, { input }, event => {
  if (event.type === 'workflow:accepted') saveExecutionId(event.executionId)
  if (event.type === 'node:progress') showProgress(event.message)
})
if (result.type === 'workflow:error') throw new Error(result.error)
render(result.output)
```

- 排队时就发送 `workflow:accepted`，实际启动时发送 `workflow:started`。每条执行事件带有 `workflowId`、`executionId` 和毫秒时间戳。提交被拒绝时没有执行 ID，SDK 抛出错误。
- JavaScript 代码节点可通过 `console.info('素材上传完成')` 主动发送 `node:progress`。消息会写入日志并推送给调用方，请勿包含凭据。节点还会发送 `node:start`、`node:complete` 或 `node:error`。
- 暂停和继续对应 `workflow:paused` 和 `workflow:resumed`。以 `workflow:completed` 或 `workflow:error` 为执行终态。完成事件的 `output` 取最后一个成功的结束节点输出。Hook 绑定多条工作流时，全部结束后才发送 `done`。
- Mini App 服务使用 `ctx.runWorkflow(taskId, workflowId, input, onPaused, onProgress, onEvent)`。可选的第六个参数接收同样的事件，原有返回值保持不变。
- 关闭连接只停止监听。连接中断时 SDK 抛出错误，调用方可凭已保存的执行 ID 通过 `sdk.workflow.getExecutionLog(workflowId, executionId)` 查询已落盘的执行记录。服务重启不会自动续跑，外部生成任务应先向原服务回查，避免重复计费。

在仓库根目录运行对应测试。

```sh
node --test scripts/workflow-contracts.test.mjs
pnpm --filter @flow-spaces/server exec tsx --tsconfig tsconfig.dev.json --test test/workflow-controls.test.ts
```
