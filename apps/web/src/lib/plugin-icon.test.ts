import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { getToken } from './auth';
import { loadAuthenticatedImage } from './authenticated-image';
import { pluginIconSource } from './plugin-icon';
import { sdk } from './sdk';

test('同一插件的卡片和节点共享鉴权请求，最后一次卸载时释放图标', async t => {
  sdk.updateConfig({ getToken: () => 'test-session' });
  t.after(() => sdk.updateConfig({ getToken }));
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('icon'));
  const source = pluginIconSource({ id: 'workflow.suno', iconPath: 'icon.png' });
  assert.equal(source.type, 'plugin');
  const urls: string[] = [];
  const releaseCard = loadAuthenticatedImage(source.path, url => urls.push(url));
  const releaseNode = loadAuthenticatedImage(source.path, url => urls.push(url));
  await setImmediate();
  assert.equal(request.mock.callCount(), 1);
  const [input, init] = request.mock.calls[0].arguments;
  assert.equal(input, sdk.http.baseUrl + '/api/plugins/workflow.suno/icon');
  assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-session');
  assert.equal(urls.length, 2);
  assert.equal(urls[0], urls[1]);
  releaseCard();
  assert.equal(await resolveObjectURL(urls[1])?.text(), 'icon');
  releaseNode();
  assert.equal(resolveObjectURL(urls[1]), undefined);
});

test('插件 ID 编码，外部图标和默认图标不走鉴权请求', () => {
  assert.deepEqual(pluginIconSource({ id: '@scope/name', iconPath: 'icon.png' }), {
    type: 'plugin', path: '/api/plugins/%40scope%2Fname/icon',
  });
  const url = 'https://example.org/api/plugins/workflow.suno/icon';
  assert.deepEqual(pluginIconSource({ id: 'demo', iconPath: url }), { type: 'url', url });
  assert.throws(() => loadAuthenticatedImage(url, () => {}));
  assert.deepEqual(pluginIconSource({ id: 'demo' }), { type: 'builtin', variant: 'local' });
});
