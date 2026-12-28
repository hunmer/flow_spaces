import assert from 'node:assert/strict';
import test from 'node:test';
import { miniAppAgentDoc } from './mini-app-agent-doc';

const project = { id: 'app demo', name: '分镜', version: '1.0' };

test('Agent 接入指南按当前应用生成 MCP 和 HTTP 示例，去除服务器凭据', () => {
  const tools = ['get_storyboard', 'export_video', 'get_export_status'].map((name, i) => ({
    name, description: '测试工具', inputSchema: { type: 'object', required: i ? ['editor'] : [] },
  }));
  const doc = miniAppAgentDoc(project, tools, 'https://user:secret@host.test/prefix/?token=private#fragment');
  assert.doesNotMatch(doc, /secret|private|user:|fragment/);
  assert.ok(doc.includes('https://host.test/prefix/api/mini-apps/app%20demo/tools'));
  assert.ok(doc.includes('/api/plugins/%40flow-spaces%2Fbuiltin/tools/execute'));
  const [config, mcp, http] = [...doc.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  assert.equal(config.mcpServers['flow-spaces'].url, 'https://host.test/prefix/mcp?tools=execute_miniapp_tool');
  assert.equal(mcp.name, 'execute_miniapp_tool');
  assert.deepEqual(mcp.arguments, { miniapp_id: project.id, toolName: 'get_storyboard', params: {} });
  assert.deepEqual(http, { name: mcp.name, args: mcp.arguments });
  assert.match(doc, /downloadPath/);
});

test('其他应用只列出其自身工具，不用写操作作为试运行示例', () => {
  const doc = miniAppAgentDoc(project, [{ name: 'submit', inputSchema: { required: ['prompt'] } }], 'http://localhost:3110');
  assert.match(doc, /### submit/);
  assert.match(doc, /"prompt"/);
  assert.doesNotMatch(doc, /export_video|"toolName": "submit"/);
});
