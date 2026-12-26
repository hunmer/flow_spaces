# 外部代理接入 Flow Spaces

向 `POST /mcp/<workspaceId>` 发送 MCP Streamable HTTP 请求。省略工作区 ID 时取第一个工作区。使用实际监听端口，凭据通过请求头提供。

```json
{
  "mcpServers": {
    "flow-spaces": {
      "type": "http",
      "url": "http://127.0.0.1:3100/mcp",
      "headers": { "Authorization": "Bearer <accessToken>" }
    }
  }
}
```

用 `tools/list` 查询当前工具、参数和操作提示。可加 `?tools=list_workflows,load_workflow` 收窄可见范围。[内存传输测试](../packages/server/test/agent-contracts.test.ts) 验证工具清单和调用限制。

编辑已有工作流时先 `load_workflow`，新建用 `create_workflow`。通过 `list_node_types` 查看节点定义，编辑后用 `saveworkflow` 校验并保存。每次请求重建连接，草稿在服务进程内按工作区共享，同一工作区的并发编辑会相互影响。
