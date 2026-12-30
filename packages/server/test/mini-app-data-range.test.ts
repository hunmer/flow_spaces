import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

test('mini-app data videos support seeking, suffix ranges and full downloads', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mini-app-range-'));
  const previous = process.env.FLOW_SPACES_MINI_APPS_DIR;
  process.env.FLOW_SPACES_MINI_APPS_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_MINI_APPS_DIR;
    else process.env.FLOW_SPACES_MINI_APPS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  const folder = join(root, 'demo', 'data', 'video-output');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'clip.mp4'), '0123456789');
  const { default: router } = await import('../src/routes/mini-apps.js');
  const server = express().set('env', 'test').use(router).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/demo/data/file?path=video-output/clip.mp4`;
  for (const [range, expected, body] of [['2-5', '2-5', '2345'], ['6-', '6-9', '6789'], ['-2', '8-9', '89']]) {
    const part = await fetch(url, { headers: { Range: 'bytes=' + range } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('accept-ranges'), 'bytes');
    assert.equal(part.headers.get('content-range'), 'bytes ' + expected + '/10');
    assert.equal(part.headers.get('content-length'), String(body.length));
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal(await part.text(), body);
  }
  const invalid = await fetch(url, { headers: { Range: 'bytes=10-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */10');
  const full = await fetch(url + '&download=true');
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-disposition'), 'attachment; filename="clip.mp4"');
  assert.equal(await full.text(), '0123456789');
});
