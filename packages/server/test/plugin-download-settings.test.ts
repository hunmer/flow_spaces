import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import AdmZip from 'adm-zip';
import express from 'express';
import router from '../src/routes/npm-settings.js';
import { installTemplatePlugin } from '../src/services/plugin.js';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return 'http://127.0.0.1:' + addr.port;
}

test('plugin downloads and npm use the saved proxy and registry', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'flow-npm-'));
  const original = process.env;
  process.env = { ...original, FLOW_SPACES_DATA_DIR: dir, FLOW_SPACES_PLUGINS_DIR: join(dir, 'plugins') };
  const api = createServer(express().use(express.json()).use(router));
  const proxy = createServer();
  t.after(() => {
    api.close();
    proxy.close();
    process.env = original;
    rmSync(dir, { recursive: true, force: true });
  });

  const endpoint = await listen(api);
  const put = (registry: string, proxy: string) => fetch(endpoint, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ registry, proxy }),
  });
  const get = async () => (await fetch(endpoint)).json();
  const mirror = 'https://registry.npmmirror.com';
  const official = 'https://registry.npmjs.org';
  assert.deepEqual(await get(), { registry: mirror, proxy: '' });
  const address = await listen(proxy);
  assert.equal((await put(official, ' ' + address + ' ')).status, 200);
  for (const value of ['file:///tmp', 'socks5://proxy', 'http://proxy/path', 'http://proxy:99999']) {
    assert.equal((await put(mirror, value)).status, 400);
  }
  assert.equal((await put('https://other.invalid', '')).status, 400);
  assert.deepEqual(await get(), { registry: official, proxy: address });

  const zip = new AdmZip();
  zip.addFile('package.json', Buffer.from(JSON.stringify({ id: 'example', name: 'example', dependencies: { fixture: '1' } })));
  const bytes = zip.toBuffer();
  let target = '';
  proxy.on('connect', (req, socket) => {
    target = req.url ?? '';
    socket.write('HTTP/1.1 200 OK\r\n\r\n');
    socket.once('data', () => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: ' + bytes.length + '\r\nConnection: close\r\n\r\n');
      socket.end(bytes);
    });
  });

  // Stand in for npm without downloading packages or running third-party scripts.
  const windows = process.platform === 'win32';
  writeFileSync(join(dir, windows ? 'npm.cmd' : 'npm'), windows
    ? '@echo off\r\nmkdir node_modules\\fixture\r\necho {} > node_modules\\fixture\\package.json\r\necho %NPM_CONFIG_REGISTRY% %NPM_CONFIG_PROXY% %NPM_CONFIG_HTTPS_PROXY% > env.txt\r\n'
    : '#!/bin/sh\nmkdir -p node_modules/fixture\necho {} > node_modules/fixture/package.json\necho "$NPM_CONFIG_REGISTRY $NPM_CONFIG_PROXY $NPM_CONFIG_HTTPS_PROXY" > env.txt\n',
    { mode: 0o755 });
  process.env.PATH = dir + (windows ? ';' : ':') + original.PATH;
  const plugin = await installTemplatePlugin('example', 'http://store.invalid/example');
  assert.equal(plugin.enabled, true);
  assert.equal(target, 'store.invalid:80');
  assert.equal(readFileSync(join(dir, 'plugins/example/env.txt'), 'utf8').trim(), [official, address, address].join(' '));
  assert.equal((await put(mirror, '')).status, 200);
  assert.deepEqual(await get(), { registry: mirror, proxy: '' });
});
