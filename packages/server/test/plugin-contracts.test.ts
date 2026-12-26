import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('text example runs through the server plugin loader', async t => {
  const root = mkdtempSync(join(tmpdir(), 'flow-spaces-plugin-'));
  const previous = process.env;
  const plugins = join(root, 'plugins');
  process.env = { ...previous, FLOW_SPACES_DATA_DIR: root, FLOW_SPACES_PLUGINS_DIR: plugins };
  t.after(() => {
    process.env = previous;
    rmSync(root, { recursive: true, force: true });
  });

  const id = 'workflow.text-example';
  cpSync(new URL('./fixtures/text-plugin/', import.meta.url), join(plugins, id), { recursive: true });
  const service = await import('../src/services/plugin.js');
  service.setPluginEnabled(id, true);

  await t.test('action factory localizes per request, then falls back to the other language, default or key', () => {
    const [zh] = service.getWorkflowNodes(id, 'zh-CN');
    const [en] = service.getWorkflowNodes(id, 'en-US');
    assert.equal(zh.label, '合并文本');
    assert.equal(en.label, 'Join lines');
    assert.equal(zh.description, 'Join lines using a separator.');
    assert.equal(zh.category, 'Text');
    assert.equal(zh.properties[1].label, 'Separator');
    assert.equal(service.getWorkflowNodes(id, 'zh')[0].label, '合并文本');
  });

  await t.test('one definition produces editor fields and tool JSON schema', () => {
    const nodes = service.getWorkflowNodes(id, 'en');
    const tools = service.getPluginTools(id, 'en');
    assert.deepEqual(nodes.map(node => node.type), ['join_lines', 'count_lines']);
    assert.deepEqual(tools.map(tool => tool.name), ['join_lines']);
    assert.equal(nodes[0].properties[1].required, true);
    assert.deepEqual(nodes[0].customViewMinSize, { width: 260, height: 190 });
    assert.ok(nodes[0].customView);
    assert.ok(!('customView' in tools[0]));
    assert.deepEqual(tools[0].outputs, nodes[0].outputs);
    assert.deepEqual(tools[0].input_schema, {
      type: 'object',
      required: ['lines'],
      properties: {
        lines: { type: 'array', title: 'Lines', description: 'Lines', items: { type: 'string' } },
        separator: { type: 'string', title: 'Separator', description: 'Separator', default: ', ' },
      },
    });
  });

  await t.test('workflow and agent share the handler, per-run configuration stays local', async () => {
    const args = { lines: ['a', 'b'] };
    const hooks = { logger: { info() {}, warning() {}, error() {} } };
    assert.deepEqual(await service.executeWorkflowNode('count_lines', args, hooks), { count: 2 });
    assert.deepEqual(await service.executeWorkflowNode('join_lines', args, hooks), { text: '• a, b' });
    assert.deepEqual(await service.executePluginTool(id, 'join_lines', args), { text: '• a, b' });
    assert.deepEqual(await service.executeWorkflowNode('join_lines', { ...args, separator: '-' }, {
      ...hooks, pluginConfigs: { [id]: { prefix: '> ' } },
    }), { text: '> a-b' });
    assert.deepEqual(service.getPluginConfig(id), { prefix: '• ' });
    assert.equal((await service.executePluginTool(id, 'unknown', args)).success, false);
  });
});
