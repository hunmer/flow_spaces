import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { plan } from './release-nas.mjs';

test('NAS release advances both patch versions and preserves the previous rollback tag', () => {
  const first = plan();
  const second = plan(file => first.files[file]);
  for (const { app, server, next, nextServer, files } of [first, second]) {
    for (const [old, updated] of [[app, next], [server, nextServer]]) {
      const [major, minor, patch] = old.split('.');
      assert.equal(updated, [major, minor, Number(patch) + 1].join('.'));
    }
    assert.equal(JSON.parse(files['package.json']).version, next);
    assert.equal(JSON.parse(files['packages/server/package.json']).version, nextServer);
    assert.ok(files['compose.yaml'].includes('image: flow-spaces:' + next));
    assert.ok(files['README.md'].includes('flow-spaces-' + next + '.tar'));
    const docs = files['docs/docker-deployment.md'];
    assert.ok(docs.includes('服务端版本 `' + nextServer + '`'));
    assert.ok(docs.includes('旧镜像（如 `flow-spaces:' + app + '`'));
    assert.ok(docs.includes('before-' + next + '.tar.gz'));
  }
});

test('NAS release rejects a mismatched compose version before writing files', () => {
  assert.throws(() => plan(file => file === 'compose.yaml' ? 'image: flow-spaces:stale' :
    readFileSync(file, 'utf8')), /镜像版本不一致/);
});
