import type { MiniAppProject } from '@flow-spaces/sdk';

type ToolSpec = {
  name: string;
  description?: string;
  inputSchema: { required?: string[]; [key: string]: unknown };
};

function json(value: unknown) {
  return ['```json', JSON.stringify(value, null, 2), '```'].join('\n');
}

function serverBase(server: string) {
  const url = new URL(server);
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function miniAppAgentPrompt(projectId: string, server: string) {
  const base = serverBase(server);
  return [
    '请通过 HTTP 调用 Flow Spaces MiniApp。服务基址为 ' + base + '。',
    '先 GET ' + base + '/api/mini-apps/' + encodeURIComponent(projectId) + '/api',
    '请求头使用 Authorization: Bearer <TOKEN>，从运行环境 FLOW_SPACES_TOKEN 读取令牌，不要输出令牌。',
    '从 tools 中按用户需求选择工具。若列表为空或没有匹配项，请说明并停止。',
    '以 execute.body 为 JSON 模板，保留 miniapp_id，将 args.toolName 设为工具的 name，按 inputSchema 填写 args.params。缺少必填信息时先询问。',
    '按 execute.method 向服务基址拼接 execute.path 的地址发送请求，保留路径编码，添加 Content-Type: application/json。',
    '检查 HTTP 状态和 success，成功时读取 result，失败时报告 error。仅执行用户明确要求的操作。',
  ].join('\n');
}

export function miniAppAgentDoc(project: Pick<MiniAppProject, 'id' | 'name' | 'version'>, tools: ToolSpec[], server: string) {
  const base = serverBase(server);
  const catalog = base + '/api/mini-apps/' + encodeURIComponent(project.id) + '/tools';
  const endpoint = base + '/api/plugins/%40flow-spaces%2Fbuiltin/tools/execute';
  const name = 'execute_miniapp_tool';
  const example = tools.find(t => /^(get_|list_)/.test(t.name) && !t.inputSchema.required?.length);
  const args = { miniapp_id: project.id, toolName: example?.name ?? '<工具名>', params: {} };
  const lines = [
    '# ' + project.name + ' · Agent API 接入指南',
    '应用 ID `' + project.id + '`，版本 ' + project.version + '。以下两种接入方式任选一种，调用同一个应用工具。',
    '使用 Flow Spaces 服务端访问令牌。将 `<TOKEN>` 替换为运行环境注入的令牌，不要写进对话、日志或共享文件。远程调用时请确认服务地址可达。依赖客户端状态的工具需要保持对应应用页面打开。',
    '先根据末尾的 JSON Schema 填写 params。仅执行用户要求的操作，超时后先核对状态，避免重复生成或写入。',
    example ? '示例调用 `' + example.name + '`。切换工具时保留 miniapp_id，替换 toolName 和 params。' :
      '示例是请求模板。请将 <工具名> 替换为下方的 name，并在 params 中填写所有必填参数。',
    '## 方式一 · 官方 MCP',
    '在支持 Streamable HTTP 的 MCP 客户端添加以下服务。默认使用第一个工作区。若需要指定工作区，将 /mcp 改为 /mcp/<workspaceId>，保留查询参数。工作区 ID 与应用 ID 分开填写。',
    json({ mcpServers: { 'flow-spaces': { type: 'http', url: base + '/mcp?tools=' + name, headers: { Authorization: 'Bearer <TOKEN>' } } } }),
    '连接后通过 tools/list 确认存在 execute_miniapp_tool。应用工具名放在 arguments.toolName 中。以下是 tools/call 的 params。',
    json({ name, arguments: args }),
    '检查 isError，再读取 content 中的 text。若内容为 JSON，解析后使用。',
    '## 方式二 · HTTP API',
    '请求头使用 `Authorization: Bearer <TOKEN>`。POST 请求另加 `Content-Type: application/json`。',
    '获取实时工具列表与入参定义，响应字段为 tools。',
    '`GET ' + catalog + '`',
    '执行工具时保留插件 ID 中的 %2F 编码。',
    '`POST ' + endpoint + '`',
    json({ name, args }),
    '成功响应为 `{"success":true,"result":...}`，读取 result。失败时检查 HTTP 状态码与 error。401 检查令牌，404 检查应用、工作区和工具名。应用升级后重新获取工具列表。',
  ];
  if (['get_storyboard', 'export_video', 'get_export_status'].every(key => tools.some(t => t.name === key))) {
    lines.push('## 分镜导出流程',
      '1. 调用 get_storyboard，params 为 {}。保存返回的 editor。切换项目后重新读取。',
      '2. 调用 export_video，params 为 `{"editor":"<editor>"}`。默认使用选区，无选区时导出全片。要忽略选区，增加 `"scope":"all"`。记录 jobId。',
      '3. 每隔 2 秒调用 get_export_status，params 为 `{"editor":"<editor>","jobId":"<jobId>"}`。读取 jobs[0].progress 和 status。遇到 completed、failed 或 cancelled 停止轮询。失败时查看 error。',
      '4. 成功后向 ' + base + ' 加上 jobs[0].downloadPath 返回的相对路径发送带同一 Bearer 请求头的 GET 请求，按二进制保存成片。浏览器录制期间保持页面在前台。');
  }
  lines.push('## 当前应用工具清单', ...tools.map(t => '### ' + t.name + '\n\n' + (t.description || '') + '\n\n' + json(t.inputSchema)));
  return lines.join('\n\n') + '\n';
}
