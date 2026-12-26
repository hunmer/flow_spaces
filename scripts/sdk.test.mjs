import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import * as sdk from '../packages/sdk/dist/index.js';

// Exercise the actual public ESM entry after build:packages, including its .js specifiers.
test('each module factory is exported and reachable through createSDK', async () => {
  const instance = sdk.createSDK({ baseUrl: '', getToken: () => null });
  const modules = new URL('../packages/sdk/src/modules/', import.meta.url);
  for (const file of readdirSync(modules).filter(f => f.endsWith('.ts'))) {
    const exports = await import('../packages/sdk/dist/modules/' + file.replace(/\.ts$/, '.js'));
    for (const [name, factory] of Object.entries(exports)) {
      if (!/^create[A-Z].*Api$/.test(name)) continue;
      assert.equal(sdk[name], factory, file + ': missing public factory ' + name);
      const key = name[6].toLowerCase() + name.slice(7, -3);
      assert.deepEqual(Object.keys(instance[key] ?? {}), Object.keys(factory(instance.http)), key);
    }
  }
});

test('query values round trip as a single parameter, including +, # and &', async t => {
  const instance = sdk.createSDK({ baseUrl: 'https://test.invalid', getToken: () => null });
  const value = '文 件+1&extra=true#frag';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  await instance.workflow.list(value);
  await instance.chat.listMessages('agent', 3, value);
  const urls = fetch.mock.calls.map(call => new URL(call.arguments[0]));
  assert.deepEqual(urls.map(url => Object.fromEntries(url.searchParams)), [
    { folderId: value }, { limit: '3', before: value },
  ]);
});

test('tokens are read per request, login skips auth, only 401 expires the session', async t => {
  let token = 'first';
  const expired = t.mock.fn();
  const instance = sdk.createSDK({ baseUrl: 'https://one.invalid/', getToken: () => token, onUnauthorized: expired });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  await instance.auth.login('example');
  await instance.workflow.list();
  token = 'next';
  instance.updateConfig({ baseUrl: 'https://two.invalid' });
  await instance.workflow.list();
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url, init] }) =>
    [url, new Headers(init.headers).get('authorization')]), [
    ['https://one.invalid/api/auth/login', null],
    ['https://one.invalid/api/workflows', 'Bearer first'],
    ['https://two.invalid/api/workflows', 'Bearer next'],
  ]);
  for (const status of [403, 401]) {
    fetch.mock.mockImplementation(async () => new Response('denied', { status }));
    await assert.rejects(instance.workflow.list(), { name: 'ApiError', status, body: 'denied' });
    assert.equal(expired.mock.callCount(), status === 401 ? 1 : 0);
  }
  assert.equal(fetch.mock.callCount(), 5, 'caching and retries belong to the caller');
});
