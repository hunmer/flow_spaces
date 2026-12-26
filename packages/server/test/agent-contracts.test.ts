import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { getEncoding } from 'js-tiktoken';
import { getDataDir, getPluginsDir } from '../src/storage/json-store.js';
import { saveAgent, findAgent } from '../src/storage/chat-store.js';

const root = mkdtempSync(join(tmpdir(), 'agent-contracts-'));
const env = { ...process.env };
process.env.FLOW_SPACES_DATA_DIR = root;
process.env.FLOW_SPACES_PLUGINS_DIR = join(root, 'plugins');
process.env.FLOW_SPACES_WORKFLOWS_DIR = join(root, 'workflows');
process.env.FLOW_SPACES_MINI_APPS_DIR = join(root, 'mini-apps');
test.after(() => {
  process.env = env;
  rmSync(root, { recursive: true, force: true });
});

test('relative data roots resolve for createRequire and retain legacy fallback', () => {
  process.env.AGENT_SPACES_DATA_DIR = './legacy';
  delete process.env.FLOW_SPACES_DATA_DIR;
  try {
    assert.equal(getDataDir(), resolve('legacy'));
    process.env.FLOW_SPACES_DATA_DIR = './current';
    assert.equal(getDataDir(), resolve('current'));
    assert.equal(getPluginsDir(), join(root, 'plugins'));
  } finally {
    process.env.FLOW_SPACES_DATA_DIR = root;
  }
});

test('chat presets persist provider references without runtime credentials', () => {
  const preset = { id: 'demo', name: 'Demo', model: 'test', providerId: 'id', createdAt: '', updatedAt: '' };
  saveAgent({ ...preset, apiKey: 'secret', apiBase: 'a', baseURL: 'b', provider: 'p' });
  assert.deepEqual(findAgent(preset.id), preset);
});

test('workflow prompt uses registered tool names and leaves schemas and descriptions to the adapter', async t => {
  const { buildWorkflowEditorSystemPrompt, createWorkflowEditorFunctionTools } =
    await import('../src/services/builtin-tools/workflow-editor-tools.js');
  const { buildAgentPrompt } = await import('../src/ws/agent-prompt.js');
  const { toLangChainToolDefinitions } = await import('../src/adapters/langchain-chat.js');
  const workflow = {
    id: 'flow', name: 'demo', folderId: null, createdAt: 0, updatedAt: 0, edges: [],
    nodes: [{ id: 'n', type: 'start', label: 'Start', position: { x: 0, y: 0 }, data: { note: 'private value' } }],
  };
  const tools = createWorkflowEditorFunctionTools({ workflow, nodeDefinitions: [] });
  const bound = toLangChainToolDefinitions(tools) as Array<{ name: string; description: string }>;
  const system = buildWorkflowEditorSystemPrompt(workflow);
  const prompt = buildAgentPrompt('test-workspace', system, 'edit', [], {
    skills: [], mcpServers: [], builtInTools: tools,
  });
  t.diagnostic(`${tools.length} tools, ${getEncoding('o200k_base').encode(prompt).length} prompt tokens excluding bound schemas`);
  assert.deepEqual(bound.map(tool => tool.description), tools.map(tool => tool.description));
  assert.ok(prompt.includes('- Tools: ' + bound.map(tool => tool.name).join(', ')));
  assert.ok(!prompt.includes('mcp__flow-spaces__'), 'runtime uses unprefixed function names');
  for (const tool of bound) assert.ok(!prompt.includes(tool.description), tool.name);
  assert.equal(prompt.split('test-workspace').length, 2);
  const summary = JSON.parse(system.split('```json\n')[1].split('\n```')[0]);
  assert.equal(summary.id, workflow.id);
  assert.deepEqual(summary.nodes[0].dataKeys, ['note']);
  assert.ok(!prompt.includes('private value'));
});

test('MCP publishes only workflow and mini-app tools, filters calls and preserves workspace drafts', async t => {
  const { createAgentToolsMcpServer, listExposedAgentTools } = await import('../src/services/agent-tools-mcp.js');
  const exposed = listExposedAgentTools('one');
  const names = exposed.map(tool => tool.name);
  const expected = [
    'list_workflows', 'search_workflow', 'execute_workflow_sync', 'execute_workflow_async',
    'get_workflow_result', 'get_workflow_latest_result', 'get_bound_workflow_plugin_tool',
    'execute_bound_workflow_plugin_tool', 'list_available_agent_capabilities', 'list_agent_capabilities',
    'load_workflow', 'create_workflow', 'create_node', 'update_node', 'set_node_io_fields',
    'delete_node', 'create_edge', 'delete_edge', 'insert_node', 'auto_layout', 'create_workflow_version',
    'restore_workflow_version', 'update_workflow_info', 'set_workflow_takeover', 'saveworkflow',
    'dry_run', 'batch_update', 'get_workflow', 'get_current_workflow', 'search_nodes', 'list_node_types',
    'search_node_usage', 'check_workflow_chain', 'get_node_property_type_definition', 'execute_miniapp_tool',
  ];
  assert.deepEqual(names.sort(), expected.sort());
  await exposed.find(tool => tool.name === 'update_workflow_info')!.execute({ name: 'unsaved draft' });
  async function draftName(id: string) {
    const editor = listExposedAgentTools(id).find(tool => tool.name === 'get_current_workflow')!;
    const result = await editor.execute({ summarize: false }) as { workflow: { name: string } };
    return result.workflow.name;
  }
  assert.equal(await draftName('one'), 'unsaved draft');
  assert.notEqual(await draftName('two'), 'unsaved draft');

  const server = createAgentToolsMcpServer('one', { allowedTools: ['load_workflow', 'ReadTerminalOutput'] });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(a);
  await client.connect(b);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['load_workflow']);
  assert.deepEqual(tools[0].inputSchema, exposed.find(tool => tool.name === 'load_workflow')!.inputSchema);
  assert.equal(tools[0].annotations?.destructiveHint, false);
  await assert.rejects(client.callTool({ name: 'list_workflows', arguments: {} }), /Unknown tool/);
});
