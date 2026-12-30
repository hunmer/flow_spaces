# 调用工作流：SSE 事件、断线回查与防止重复提交

以生成视频为例，远端可能已经受理并计费，本地服务却在等待成片时重启。要让用户找回这次生成，**收到 `workflow:accepted` 就保存执行 ID，断线先回查，确认原任务状态后再决定是否重新提交。**

## 选择调用入口

| 场景 | 入口 | 结果 |
| --- | --- | --- |
| Web 或 Node.js 调用单个工作流 | `sdk.workflow.execute(workflowId, body, onEvent, options)` | 通过 SSE 接收事件，Promise 返回该次执行的终态事件 |
| 自行实现 HTTP 客户端 | `POST /api/workflows/:workflowId/execute` | 一次请求创建一次执行，响应为 SSE 流 |
| 一个 Hook 触发多个工作流 | `POST /api/workflows/hook/:hookName` | 各执行的事件交错到达，可在请求体中传 `workflowId` 限定目标 |
| Mini App 后台服务 | `ctx.runWorkflow(taskId, workflowId, input, onPaused, onProgress, onEvent)` | 进程内回调接收事件，原 Promise 仍返回执行记录和步骤 |

同一次业务操作只选一个提交入口。**再次 POST 会创建新执行。** 当前接口没有通过 `Last-Event-ID` 恢复原流的机制。请关闭代理和请求库对这两个 POST 的自动重试。

## 用 SDK 订阅一次执行

下面的浏览器示例假设已通过 `createSDK` 配置服务地址和登录凭据。`jobId` 由业务方在提交前创建，每次新生成使用独立的 ID。示例只在浏览器保存查询标识，多端共享或后台运行的任务应把标识保存在服务端任务记录中。

```ts
import type { SDK } from '@flow-spaces/sdk'

async function runOnce(
  sdk: SDK, jobId: string, workflowId: string, input: Record<string, unknown>,
  show: (text: string) => void, signal?: AbortSignal,
) {
  const key = 'workflow-run:' + jobId
  let executionId: string | undefined
  try {
    const result = await sdk.workflow.execute(workflowId, { input }, event => {
      if (event.type === 'workflow:accepted') {
        executionId = event.executionId
        localStorage.setItem(key, JSON.stringify({ workflowId, executionId }))
        show('已受理，等待启动')
      }
      if (event.type === 'workflow:started') show('正在执行')
      if (event.type === 'node:start') show(event.nodeLabel)
      if (event.type === 'node:progress' && event.message) show(event.message)
      if (event.type === 'workflow:paused') show('已暂停')
      if (event.type === 'workflow:resumed') show('继续执行')
    }, { signal })
    if (result.type === 'workflow:error') {
      return { state: 'error', executionId: result.executionId, error: result.error }
    }
    return { state: 'completed', executionId: result.executionId, output: result.output }
  } catch (error) {
    // 请求失败、监听中断或回调抛错。交给调用方核对，避免重复提交。
    return { state: 'unconfirmed', workflowId, executionId, error }
  }
}
```

调用前锁定当前任务的提交按钮。回调应尽快返回，SDK 不会等待异步回调完成。需要异步写库时，按任务串行保存，防止旧进度覆盖终态。调用方应分别处理三种结果。

| 结果 | 下一步 |
| --- | --- |
| `completed` | 检查业务输出，例如视频地址和生成节点的成功标志。保存成片后再将任务标为完成 |
| `error` | 执行已报错。若已调用外部生成服务，仍需核对远端任务 |
| `unconfirmed` | 保留已有标识并回查。若未收到执行 ID，先检查鉴权、请求错误和提交记录 |

SDK 收到带执行 ID 的 `workflow:error` 会正常返回错误事件。HTTP 请求失败、受理前被拒绝、流在终态前结束或主动中止监听，会进入异常分支。仅写 `catch` 会漏掉执行错误。

## 读懂 SSE

原始请求使用 JSON 请求体，传入 `{"input":{...}}`，设置 `Accept: text/event-stream` 和 `Content-Type: application/json`，按宿主要求携带鉴权。浏览器原生 `EventSource` 不能直接发起此 POST，可使用 SDK 或 `fetch` 读取 `response.body`。

以下是一次执行中的两个事件片段。线上事件名在 `event:` 行，SDK 将它放进回调对象的 `type` 字段。

```text
event: workflow:accepted
data: {"workflowId":"wf-1","executionId":"run-1","timestamp":1700000000000,"status":"running"}

event: node:progress
data: {"workflowId":"wf-1","executionId":"run-1","timestamp":1700000016000,"nodeId":"upload","message":"参考素材已上传"}

```

| 事件 | 含义与处理 |
| --- | --- |
| `workflow:accepted` | 已分配执行 ID。即使 `status` 为 `running`，仍可能在排队 |
| `workflow:started` | 工作流实际启动。排队耗时可用它与受理事件的时间差估算 |
| `node:start`、`node:progress` | 显示节点名称或消息。`message`、`progress` 均可缺省，节点完成比例不能代表远端视频生成百分比 |
| `node:complete`、`node:error` | 单个节点结束。在容错模式 `ignore` 下，节点出错后工作流仍可能继续 |
| `workflow:paused`、`workflow:resumed` | 保留同一执行 ID，继续监听 |
| `workflow:completed` | 执行完成。`output` 取最后一个成功结束节点的输出，可能为空 |
| `workflow:error` | 本次执行失败或被停止。受理前拒绝的请求可能没有执行 ID |
| `done` | 当前 HTTP 流结束。多目标 Hook 会等全部目标结束，单个目标失败时仍要继续读其他目标 |

自写客户端要用流式 UTF-8 解码，保留跨网络分块的半行，以空行分隔事件。服务端每 15 秒发送一次 `: keep-alive` 注释，忽略它即可。反向代理应关闭响应缓冲，空闲超时须给心跳留出余量。日志中间件不要等待 `response.clone().text()` 读完整条流，否则调用方可能一直收不到进度。

JavaScript 代码节点可在运行中调用 `console.info('参考素材已上传')` 发送 `node:progress`。消息同时进入执行日志，请勿写入令牌、带签名的地址或完整用户输入。业务标识应通过结构化字段保存，避免从提示文案解析。

## Mini App 后台任务

应用先启用内置工作流插件和目标工作流。服务端直接使用第六个回调参数即可，无需再发 HTTP 请求。下面假定任务已写入 `jobs.json` 的 `jobs` 数组，且 `job.id` 唯一。

```js
const result = await ctx.runWorkflow(
  job.id, workflowId, input, undefined, undefined,
  event => {
    if (event.type !== 'workflow:accepted') return
    ctx.updateConfig('jobs.json', state => {
      const current = state.jobs.find(item => item.id === job.id)
      if (current) current.executionId = event.executionId
      return state
    })
  },
)
```

第五个参数 `onProgress` 接收 `{ done, total, label }`，统计时包括跳过的节点。第六个参数 `onEvent` 接收实时执行事件。检查返回的 `status`、`timedOut` 和 `steps`。当前服务端同步等待上限为一小时，工作流排队时间另计。超时后原执行仍可能继续。

工作流的 `executionLimits.maxConcurrentRuns` 控制同时运行数，`startIntervalSeconds` 控制相邻启动间隔。只设置 `{ "startIntervalSeconds": 15 }` 可以让多条长任务重叠运行，同时错开上传。这个间隔与 SSE 心跳独立。

## 断线或重启后如何回查

1. **先查本地执行。** 使用 `sdk.workflow.listActiveExecutions()`，按 `workflowId` 和 `executionId` 精确匹配。仍活跃时继续等待。关闭 SSE 或调用 `AbortController.abort()` 只关闭监听。
2. **再查执行记录。** 使用 `sdk.workflow.getExecutionLog(workflowId, executionId)`。若返回 404，可能尚未落盘或在写入前发生了重启。服务重启后内存中的执行不会自动续跑。
3. **核对外部任务。** 本地无记录时，按外部服务的查询协议取回原结果。保留原生成执行 ID，单独记录回查执行 ID。没有足够标识时显示「待确认」，让用户补填信息。
4. **只重试失败的环节。** 已获取成片地址但保存失败时，重试下载。只有确认需要重新生成并得到用户授权后，才创建新的付费任务。

例如，Storyboard 的 LibTV 视频工作流支持 `queryTask`。该字段属于这个工作流的输入协议。用原工作流执行 ID 或 `v-` 开头的视频节点 ID 查询，保留原 `projectUuid` 和适用的 `videoNodePrefix`。LibTV 数字任务号另存用于核对。取回结果前校验画布、节点和已知任务号，避免把其他版本填回时间线。回查期间禁用生成按钮，展示「正在回查」或远端返回的进度。

## 验证实现

对照[事件类型](../../packages/shared/src/types/workflow-execution.ts)、[服务端事件转换](../../packages/server/src/services/workflow-events.ts)、[SSE 响应](../../packages/server/src/routes/workflow-stream.ts)和 [SDK 读取逻辑](../../packages/sdk/src/modules/workflow.ts)。在仓库根目录运行以下测试，覆盖排队受理、节点消息、暂停恢复、断开监听、错误终态和多目标 Hook。

```sh
pnpm --filter @flow-spaces/server exec tsx --tsconfig tsconfig.dev.json --test test/workflow-stream.test.ts test/workflow-run-queue.test.ts
```
