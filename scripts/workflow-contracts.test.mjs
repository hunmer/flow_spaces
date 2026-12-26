import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Exercise the source registry, node factory and canvas helpers without mounting React.
const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(new URL('../apps/web', import.meta.url)),
  tsconfig: 'tsconfig.web.json',
  stdin: {
    resolveDir: fileURLToPath(new URL('../apps/web/src', import.meta.url)),
    contents: `
      export * from './lib/workflow-nodes/registry';
      export * as categories from './lib/workflow-nodes/definitions';
      export { getNodesForExecutionScope, resolvePluginEntryFiles, LOCAL_BRIDGE_WORKFLOW_NODES }
        from '@flow-spaces/shared';
      export { createNodesForDefinition, getInsertScopeNode, getOutgoingSourceHandle,
        getWorkflowNodeDeleteIds, syncScopeBoundaryLayout, ensureLoopBodyBoundaryNodes }
        from './components/workflow/workflow-canvas-utils';
      export { FIELD_TYPES, parseArrayOutputFieldValue } from './components/workflow/workflow-properties-utils';
    `,
  },
  bundle: true, write: false, format: 'esm',
  plugins: [{
    name: 'headless',
    setup(builder) {
      builder.onResolve({ filter: /^(@\/components\/workflow\/|next-intl$)/ }, ({ path }) =>
        ({ path, namespace: 'view' }));
      builder.onLoad({ filter: /.*/, namespace: 'view' }, () =>
        ({ contents: 'module.exports = { getTranslator: () => key => key }' }));
    },
  }],
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const definitions = api.allNodeDefinitions;

test('plugin tools default to tools.js and preserve the declared entry order', () => {
  assert.deepEqual(api.resolvePluginEntryFiles({}, 'tools'), ['tools.js']);
  assert.deepEqual(api.resolvePluginEntryFiles({ entries: { tools: ' custom.js ' } }, 'tools'), ['custom.js']);
  const entries = { tools: ['image.js', ' ', ' video.js '] };
  assert.deepEqual(api.resolvePluginEntryFiles({ entries }, 'tools'), ['image.js', 'video.js']);
});

function unique(values, where) {
  const seen = new Set();
  for (const key of values) {
    assert.ok(key && !seen.has(key), `${where}: missing or duplicate key ${key}`);
    seen.add(key);
  }
  return seen;
}

test('built-in node IDs, options, property references and handles are consistent', () => {
  unique(definitions.map(d => d.type), 'registry');
  for (const category of [...Object.values(api.categories), api.LOCAL_BRIDGE_WORKFLOW_NODES]) {
    for (const node of category) assert.equal(api.getNodeDefinition(node.type), node, node.type);
  }
  for (const { type, properties, handles, outputs = [] } of definitions) {
    assert.match(type, /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
    const keys = unique(properties.map(p => p.key), type);
    unique(outputs.map(o => o.key), `${type}.outputs`);
    unique((handles?.sourceHandles ?? []).map(h => h.id), `${type}.handles`);
    if (handles?.dynamicSource) assert.ok(keys.has(handles.dynamicSource.dataKey), type);
    for (const prop of properties) {
      const path = `${type}.${prop.key}`;
      if (prop.visibleWhen) assert.ok(keys.has(prop.visibleWhen.key), path);
      if (prop.type === 'select' && !prop.dynamicOptions) {
        assert.ok(prop.options?.length, `${path} needs options`);
        const options = unique(prop.options.map(o => o.value), path);
        if (prop.default !== undefined) assert.ok(options.has(prop.default), `${path} default`);
      }
      if (prop.type === 'array') {
        assert.ok(prop.itemTemplate && Array.isArray(prop.fields), path);
        unique(prop.fields.map(f => f.key), path);
      }
    }
  }
});

test('all output array types parse JSON lists and preserve expressions', () => {
  for (const type of unique(api.FIELD_TYPES, 'output types')) {
    const list = '["a","b"]';
    const array = type === 'array' || type.endsWith('[]');
    assert.deepEqual(api.parseArrayOutputFieldValue(type, list), array ? ['a', 'b'] : list, type);
    assert.deepEqual(api.parseArrayOutputFieldValue(type, ''), array ? [] : '', type);
    assert.equal(api.parseArrayOutputFieldValue(type, '{{ files }}'), '{{ files }}', type);
  }
});

test('loop body protects generated boundaries and retains user paths on reopen', () => {
  const position = { x: 0, y: 0 };
  const { rootNode, nodes, edges } = api.createNodesForDefinition('loop', position);
  const [body, start, end] = ['loop_body', 'start', 'end'].map(type => nodes.find(n => n.type === type));
  assert.deepEqual(api.getNodeDefinition('loop').handles.sourceHandles.map(h => h.id), ['loop-body', 'loop-next']);
  assert.equal(api.getNodeDefinition('loop_body').manualCreate, false);
  assert.equal(body.composite.parentId, rootNode.id);
  assert.equal(body.composite.scopeBoundary, true);
  assert.ok(edges.some(e => e.source === rootNode.id && e.target === body.id
    && e.sourceHandle === 'loop-body' && e.composite?.locked));
  assert.ok(edges.some(e => e.source === body.id && e.target === start.id
    && e.composite?.hidden && e.composite.locked));
  for (const node of [body, start, end]) {
    assert.equal(node.composite.generated, true);
    assert.equal(api.getWorkflowNodeDeleteIds(nodes, node.id), null);
  }
  assert.equal(api.getOutgoingSourceHandle('loop'), 'loop-next');
  assert.equal(api.getInsertScopeNode(nodes, rootNode.id, 'loop-body'), body);
  assert.equal(api.getInsertScopeNode(nodes, rootNode.id, 'loop-next'), null);
  assert.equal(api.getInsertScopeNode(nodes, start.id), body);
  const { rootNode: inserted } = api.createNodesForDefinition('toast', position, {}, body);
  nodes.push(inserted);
  const direct = e => e.source === start.id && e.target === end.id;
  const index = edges.findIndex(direct);
  assert.notEqual(index, -1);
  edges.splice(index, 1, { source: start.id, target: inserted.id }, { source: inserted.id, target: end.id });
  api.ensureLoopBodyBoundaryNodes(nodes, edges);
  assert.equal(edges.some(direct), false);
  assert.equal(api.ensureLoopBodyBoundaryNodes(nodes, edges), false);
  assert.deepEqual(api.getNodesForExecutionScope(nodes, null), [rootNode]);
  assert.deepEqual(api.getNodesForExecutionScope(nodes, body.id), [body, start, end, inserted]);
  assert.deepEqual(api.getWorkflowNodeDeleteIds(nodes, inserted.id).ids, new Set([inserted.id]));
  assert.deepEqual(api.getWorkflowNodeDeleteIds(nodes, rootNode.id).ids, new Set(nodes.map(n => n.id)));
  inserted.position.x = 2000;
  api.syncScopeBoundaryLayout(nodes, body.id);
  assert.ok(body.position.x + body.data.nodeWidth > inserted.position.x);
  assert.equal(api.syncScopeBoundaryLayout(nodes, body.id), false);
});
