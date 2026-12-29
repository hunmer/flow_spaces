import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { getToken } from './auth';
import { loadMiniAppBackground } from './mini-app-background';
import { sdk } from './sdk';

const project = { id: 'masonry', backgroundUrl: 'cover.png' };

test('背景图通过鉴权请求加载，保留扫描目录并在卸载时释放地址', async t => {
  sdk.updateConfig({ getToken: () => 'test-session' });
  t.after(() => sdk.updateConfig({ getToken }));
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('image'));
  let src: string | undefined;
  const dispose = loadMiniAppBackground({ ...project, dirName: 'a & b' }, url => { src = url; });
  await setImmediate();

  const [input, init] = request.mock.calls[0].arguments;
  assert.ok(typeof input === 'string');
  const url = new URL(input);
  assert.equal(url.pathname, '/api/mini-apps/masonry/background');
  assert.deepEqual([...url.searchParams], [['dir', 'a & b']]);
  assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-session');
  assert.ok(src);
  assert.equal(await resolveObjectURL(src)?.text(), 'image');
  dispose?.();
  assert.equal(resolveObjectURL(src), undefined);
});

test('没有背景时跳过请求，已取消或失败的请求不能覆盖默认背景', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response('image'));
  const sources: (string | undefined)[] = [];
  const setUrl = (url?: string) => sources.push(url);
  loadMiniAppBackground({ id: 'empty' }, setUrl);
  assert.equal(request.mock.callCount(), 0);
  const cancel = loadMiniAppBackground(project, setUrl);
  cancel?.();
  assert.equal(request.mock.calls[0].arguments[1]?.signal?.aborted, true);
  request.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  const dispose = loadMiniAppBackground(project, setUrl);
  await setImmediate();
  dispose?.();
  assert.deepEqual(sources, [undefined, undefined, undefined]);
});
